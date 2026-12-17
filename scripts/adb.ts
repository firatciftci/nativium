import type { ExecFileSyncOptionsWithStringEncoding } from "node:child_process";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import process from "node:process";

type Options = Omit<ExecFileSyncOptionsWithStringEncoding, "encoding">;

const emulators = new Set<string>();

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
      "no Android serial: run this under heavy.ts with --device so that ANDROID_SERIAL names an emulator",
    );
  if (emulators.has(serial) || isOwnerRun()) return serial;
  const qemu = run(["-s", serial, "shell", "getprop", "ro.kernel.qemu"], {
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 60_000,
  }).trim();
  if (qemu !== "1")
    throw new Error(
      `${serial} is a physical device (ro.kernel.qemu is ${JSON.stringify(qemu)}): repo scripts drive emulators only, and only the owner's pnpm push:check, pnpm store:check, pnpm verify:device, and pnpm dev:check may use a phone`,
    );
  emulators.add(serial);
  return serial;
}

export function adb(
  serial: string | undefined,
  args: Array<string>,
  options: Options = {},
): string {
  return run(["-s", emulator(serial), ...args], options);
}

export function devices(): Array<string> {
  const serials: Array<string> = [];
  for (const line of run(["devices"]).split(/\r?\n/).slice(1)) {
    const [serial = "", state] = line.trim().split(/\s+/, 2);
    if (state === "device") serials.push(serial);
  }
  return serials;
}

export function avdSerial(name: string): string | null {
  const matching = devices().filter(
    (serial) =>
      serial.startsWith("emulator-") &&
      run(["-s", serial, "emu", "avd", "name"]).split(/\r?\n/, 1)[0]?.trim() ===
        name,
  );
  if (matching.length > 1)
    throw new Error(
      `${matching.length} emulators run the AVD ${name} (${matching.join(", ")}); name one by its serial`,
    );
  return matching[0] ?? null;
}

export function leasedSerials(): Map<string, string> | null {
  try {
    const { ports } = JSON.parse(
      readFileSync(
        path.join(homedir(), ".config", "nativium", "emulators.json"),
        "utf8",
      ),
    ) as { ports: Record<string, number> };
    return new Map(
      Object.entries(ports).map(([name, port]) => [name, `emulator-${port}`]),
    );
  } catch {
    return null;
  }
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
