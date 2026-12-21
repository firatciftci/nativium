import type { ExecFileSyncOptionsWithStringEncoding } from "node:child_process";
import { execFile, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { connect } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { emulatorNames, requireLease } from "#cli/leases";
import { InfraError } from "./infra.ts";

type Options = Omit<ExecFileSyncOptionsWithStringEncoding, "encoding">;

const allowed = new Set<string>();

export function adbPath(): string {
  const sdk =
    process.env.ANDROID_HOME ??
    process.env.ANDROID_SDK_ROOT ??
    path.join(homedir(), "Library/Android/sdk");
  const file = path.join(sdk, "platform-tools", "adb");
  return existsSync(file) ? file : "adb";
}

function run(args: Array<string>, options: Options = {}): string {
  return execFileSync(adbPath(), args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  });
}

const OWNER_COMMANDS = new Set([
  "push:check",
  "store:check",
  "verify:device",
  "dev:check",
]);

function isOwnerRun(): boolean {
  return (
    OWNER_COMMANDS.has(process.env.npm_lifecycle_event ?? "") &&
    process.env.SN_DEVICE == null
  );
}

export function emulator(
  serial: string | undefined = process.env.ANDROID_SERIAL,
): string {
  if (serial == null || serial === "")
    throw new Error(
      "no Android serial: run this inside a device job, as node scripts/device-run.ts run --on <device> -- <command>, so that ANDROID_SERIAL names an emulator",
    );
  if (allowed.has(serial)) return serial;
  requireLease(
    serial,
    serial.startsWith("emulator-") ? () => avdName(serial) : undefined,
  );
  if (isOwnerRun() || serial === process.env.SN_PHONE) return serial;
  const qemu = run(["-s", serial, "shell", "getprop", "ro.kernel.qemu"], {
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 60_000,
  }).trim();
  if (qemu !== "1")
    throw new Error(
      `${serial} is a physical device (ro.kernel.qemu is ${JSON.stringify(qemu)}): repo scripts drive emulators only, unless a perf script names the phone with --serial, and only the owner's pnpm push:check, pnpm store:check, pnpm verify:device, and pnpm dev:check may use a phone otherwise`,
    );
  allowed.add(serial);
  return serial;
}

const DISCONNECTED =
  /device offline|device '[^']*' not found|no devices\/emulators found|error: closed|protocol fault/;

export function adb(
  serial: string | undefined,
  args: Array<string>,
  options: Options = {},
): string {
  const target = emulator(serial);
  try {
    return run(["-s", target, ...args], options);
  } catch (error) {
    const { stderr } = error as { stderr?: unknown };
    if (
      !DISCONNECTED.test(String(stderr ?? error)) &&
      state(target) === "device"
    )
      throw error;
    const started = Date.now();
    try {
      run(["-s", target, "wait-for-device"], { timeout: 120_000 });
      process.stderr.write(
        `recovered: ${target} dropped its adb connection during adb ${args[0] ?? ""} (${
          String(stderr ?? error)
            .trim()
            .split("\n", 1)[0]
        }) and came back in ${Math.round((Date.now() - started) / 1000)} s\n`,
      );
      return run(["-s", target, ...args], options);
    } catch {
      const message = `${process.env.SN_DEVICE ?? target} (${target}) went away during adb ${args[0] ?? ""} and did not come back in 120 s (adb get-state says ${state(target)})`;
      process.stderr.write(`InfraError: ${message}\n`);
      throw new InfraError(message);
    }
  }
}

function state(target: string): string {
  try {
    return run(["-s", target, "get-state"], {
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 20_000,
    }).trim();
  } catch (error) {
    const said = String((error as { stderr?: unknown }).stderr ?? "")
      .trim()
      .split("\n", 1)[0];
    return said == null || said === "" ? "nothing" : said;
  }
}

export function phone(serial: string): string {
  if (!devices().includes(serial))
    throw new Error(`no connected device has the serial ${serial}`);
  requireLease(serial);
  allowed.add(serial);
  return serial;
}

const PROTECT_PROMPT = "/data/local/tmp/nativium-prompt.xml";

function answerProtectPrompt(serial: string): void {
  if (
    !adb(serial, ["shell", "dumpsys", "window"]).includes(
      "PlayProtectDialogsActivity",
    )
  )
    return;
  adb(serial, ["shell", "uiautomator", "dump", PROTECT_PROMPT]);
  const screen = adb(serial, ["shell", "cat", PROTECT_PROMPT]);
  adb(serial, ["shell", "rm", "-f", PROTECT_PROMPT]);
  const bounds =
    /text="Don't send"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(
      screen,
    );
  if (bounds == null) return;
  const [left, top, right, bottom] = bounds.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
  ];
  adb(serial, [
    "shell",
    "input",
    "tap",
    String(Math.round((left + right) / 2)),
    String(Math.round((top + bottom) / 2)),
  ]);
}

export async function install(serial: string, apk: string): Promise<void> {
  const target = emulator(serial);
  const installing = (async (): Promise<boolean> => {
    await promisify(execFile)(adbPath(), ["-s", target, "install", "-r", apk], {
      timeout: 300_000,
    });
    return true;
  })();
  const isTicked = async (): Promise<boolean> => {
    await delay(1000);
    return false;
  };
  while (!(await Promise.race([installing, isTicked()])))
    answerProtectPrompt(target);
}

export function uninstall(serial: string, name: string): void {
  try {
    adb(serial, ["uninstall", name], { stdio: "ignore" });
  } catch {}
}

export function devices(): Array<string> {
  const serials: Array<string> = [];
  for (const line of run(["devices"]).split(/\r?\n/).slice(1)) {
    const [serial = "", state] = line.trim().split(/\s+/, 2);
    if (state === "device") serials.push(serial);
  }
  return serials;
}

function avdName(serial: string): string {
  return (
    run(["-s", serial, "emu", "avd", "name"]).split(/\r?\n/, 1)[0]?.trim() ?? ""
  );
}

export function avdSerial(name: string): string | null {
  const matching = devices().filter(
    (serial) => serial.startsWith("emulator-") && avdName(serial) === name,
  );
  if (matching.length > 1)
    throw new Error(
      `${matching.length} emulators run the AVD ${name} (${matching.join(", ")}); name one by its serial`,
    );
  return matching[0] ?? null;
}

export function leasedSerials(): Map<string, string> | null {
  const names = emulatorNames();
  return names.size === 0
    ? null
    : new Map([...names].map(([serial, name]) => [name, serial]));
}

const CHROME_FLAGS = "/data/local/tmp/chrome-command-line";

export function prepareChrome(
  serial: string | undefined,
  browser: string,
): void {
  adb(serial, [
    "shell",
    `echo '_ --disable-fre --no-default-browser-check --no-first-run' > ${CHROME_FLAGS}`,
  ]);
  adb(serial, ["shell", "am", "set-debug-app", "--persistent", browser]);
  adb(serial, [
    "shell",
    `pm grant ${browser} android.permission.POST_NOTIFICATIONS 2>/dev/null; true`,
  ]);
}

export function releaseChrome(serial: string | undefined): void {
  adb(serial, ["shell", "am", "clear-debug-app"]);
  adb(serial, ["shell", "rm", "-f", CHROME_FLAGS]);
}

export async function announceEmulator(port: number): Promise<void> {
  const request = `host:emulator:${port + 1}`;
  await new Promise<void>((resolve) => {
    const socket = connect(
      Number(process.env.ANDROID_ADB_SERVER_PORT ?? 5037),
      "127.0.0.1",
      () => {
        socket.end(`${request.length.toString(16).padStart(4, "0")}${request}`);
      },
    );
    socket.on("close", () => resolve());
    socket.on("error", () => resolve());
  });
}
