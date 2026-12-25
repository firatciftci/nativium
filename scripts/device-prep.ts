import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { unitSerials } from "#cli/leases";
import { adb, adbPath, announceEmulator, avdSerial, devices } from "./adb.ts";
import { InfraError } from "./infra.ts";
import {
  cloneSimulator,
  discardSimulator,
  simctl,
  sweepClones,
} from "./simctl.ts";
import { differences, toolchain } from "./toolchain.ts";

export type Device = {
  platform: "android" | "ios";
  env: Record<string, string>;
};

export const SSH = [
  "-o",
  "ServerAliveInterval=15",
  "-o",
  "ServerAliveCountMax=4",
  "-o",
  "ConnectTimeout=10",
];
const BOOT_SECONDS = 300;
export const BUILD_SLOT: Record<string, { adbPort: string }> = {
  "sn-android-serok": { adbPort: "15037" },
};

export function output(file: string, list: Array<string>): string {
  try {
    return execFileSync(file, list, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return "";
  }
}

function listSimulators(): Array<{
  udid: string;
  name: string;
  state: string;
}> {
  if (process.platform !== "darwin") return [];
  const listed = output("xcrun", ["simctl", "list", "devices", "-j"]);
  if (listed === "") return [];
  const { devices } = JSON.parse(listed) as {
    devices: Record<
      string,
      Array<{ udid: string; name: string; state: string }>
    >;
  };
  return Object.values(devices).flat();
}

function simulators(name: string): Array<string> {
  return listSimulators()
    .filter((device) => device.name === name)
    .map(({ udid }) => udid);
}

function isSimulatorBooted(udid: string): boolean {
  return listSimulators().some(
    (device) => device.udid === udid && device.state === "Booted",
  );
}

export function bootSimulator(udid: string): void {
  if (isSimulatorBooted(udid)) return;
  try {
    simctl(["boot", udid], BOOT_SECONDS);
  } catch {}
  try {
    simctl(["bootstatus", udid, "-b"], BOOT_SECONDS);
  } catch {}
  if (!isSimulatorBooted(udid))
    throw new InfraError(
      `device: simulator ${udid} did not boot in ${BOOT_SECONDS} s`,
    );
}

export function readRemote(): {
  host: string;
  start: string;
  stop: string;
  wait?: string;
  ports: Record<string, number>;
} | null {
  try {
    return JSON.parse(
      readFileSync(
        path.join(os.homedir(), ".config", "nativium", "emulators.json"),
        "utf8",
      ),
    ) as {
      host: string;
      start: string;
      stop: string;
      wait?: string;
      ports: Record<string, number>;
    };
  } catch {
    return null;
  }
}

export function localEmulator(
  name: string,
  home = os.homedir(),
): { serial: string; start: Array<string>; stop: string } | null {
  const serial = unitSerials(home).get(name);
  if (serial == null) return null;
  if (BUILD_SLOT[name] != null) {
    const script = path.join(home, ".local/bin/sn-emu-run");
    return {
      serial,
      start: [script, "start", name],
      stop: `'${script}' stop ${name}`,
    };
  }
  const service = `nativium-emu@${name}`;
  return {
    serial,
    start: ["systemctl", "--user", "start", service],
    stop: `XDG_RUNTIME_DIR="\${XDG_RUNTIME_DIR:-/run/user/$(id -u)}" systemctl --user stop ${service}`,
  };
}

function emulatorSerial(name: string): string | null {
  const local = localEmulator(name);
  if (local != null) return local.serial;
  const remote = readRemote();
  if (remote != null) {
    const port = remote.ports[name];
    return port == null ? null : `emulator-${port}`;
  }
  const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
  const emulator =
    sdk == null ? "emulator" : path.join(sdk, "emulator", "emulator");
  if (!output(emulator, ["-list-avds"]).split(/\s+/).includes(name))
    return null;
  const running = avdSerial(name);
  if (running != null) return running;
  const serials = devices();
  for (let port = 5584; port <= 5682; port += 2)
    if (!serials.includes(`emulator-${port}`)) return `emulator-${port}`;
  throw new Error("device: every emulator port from 5584 to 5682 is taken");
}

export function resolveDevice(name: string): Device {
  const udids = simulators(name);
  if (udids.length > 1)
    throw new Error(
      `device: ${udids.length} simulators are named ${name} (${udids.join(", ")}); rename or delete all but one`,
    );
  const [udid] = udids;
  if (udid != null)
    return { platform: "ios", env: { SN_SIMULATOR_UDID: udid } };
  const serial = emulatorSerial(name);
  if (serial == null)
    throw new Error(
      `device: no simulator or Android Virtual Device is named ${name}`,
    );
  return {
    platform: "android",
    env: {
      ANDROID_SERIAL: serial,
      SN_EMULATOR_PORT: serial.slice("emulator-".length),
    },
  };
}

const STALE_APP = /^package:((?:dev\.nativium|com\.example)\.\S+)$/gm;

function isBooted(serial: string): boolean {
  return (
    output(adbPath(), [
      "-s",
      serial,
      "shell",
      "getprop",
      "sys.boot_completed",
    ]).trim() === "1"
  );
}

export function prepareAndroid(serial: string): void {
  const listed = adb(serial, ["shell", "pm", "list", "packages"]);
  for (const [, id = ""] of listed.matchAll(STALE_APP))
    adb(serial, ["shell", "am", "force-stop", id]);
  try {
    adb(serial, [
      "shell",
      "pm",
      "grant",
      "com.android.chrome",
      "android.permission.POST_NOTIFICATIONS",
    ]);
  } catch {}
}

function isBusy(command: string): boolean {
  try {
    execFileSync("sh", ["-c", command], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function tunnelHost(port: number): string | undefined {
  const pid = /^p(\d+)$/m.exec(
    output("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fp"]),
  )?.[1];
  if (pid == null) return undefined;
  const words = output("ps", ["-o", "command=", "-p", pid]).trim().split(/\s+/);
  return words[0]?.endsWith("/ssh") === true ? words.at(-1) : undefined;
}

function checkTunnel(
  name: string,
  host: string,
  port: number | undefined,
): void {
  if (port == null) return;
  const via = tunnelHost(port);
  if (via == null)
    throw new InfraError(
      `device: nothing forwards ${name}'s port ${port} from ${host}; the adb tunnel (launchd job dev.nativium.karger-tunnel) is down`,
    );
  if (via !== host)
    throw new Error(
      `device: ${name}'s port ${port} is forwarded to ${via}, but emulators.json names ${host}`,
    );
}

export async function bootLocal(
  name: string,
  serial: string,
  local: { start: Array<string>; stop: string },
): Promise<void> {
  if (isBooted(serial)) return;
  const [command = "", ...args] = local.start;
  const started = spawnSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 60_000,
    env: {
      ...process.env,
      XDG_RUNTIME_DIR:
        process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.() ?? 0}`,
    },
  });
  if (started.status !== 0)
    throw new InfraError(
      `${name}'s emulator didn't start: ${local.start.join(" ")} exited ${started.status ?? started.signal}: ${`${started.stderr}${started.stdout}`.trim() || "no output"}`,
    );
  const cleanup = process.env.NATIVIUM_JOB_CLEANUP;
  if (cleanup != null) appendFileSync(cleanup, `${local.stop}\n`);
  else process.on("exit", () => output("sh", ["-c", local.stop]));
  const deadline = Date.now() + BOOT_SECONDS * 1000;
  while (!isBooted(serial)) {
    if (Date.now() > deadline)
      throw new InfraError(
        `device: ${name} did not boot in ${BOOT_SECONDS} s after ${local.start.join(" ")}`,
      );
    await delay(2000);
  }
}

export async function bootRemote(name: string, serial: string): Promise<void> {
  const local = localEmulator(name);
  await (local == null
    ? bootOverSsh(name, serial)
    : bootLocal(name, serial, local));
}

async function bootOverSsh(name: string, serial: string): Promise<void> {
  const remote = readRemote();
  if (remote == null) return;
  const { host, start, stop, wait } = remote;
  const port = remote.ports[name];
  checkTunnel(name, host, port);
  if (wait != null) {
    const until = Date.now() + 1_800_000;
    if (isBusy(wait))
      console.warn(`device: ${host} is busy, waiting to boot ${name}`);
    while (isBusy(wait)) {
      if (Date.now() > until)
        throw new InfraError(
          `device: ${host} stayed busy for 30 minutes, so ${name} was not booted`,
        );
      await delay(10_000);
    }
  }
  if (isBooted(serial)) return;
  process.on("exit", () => {
    output("ssh", [...SSH, host, stop.split("{name}").join(name)]);
  });
  output("ssh", [...SSH, host, start.split("{name}").join(name)]);
  const deadline = Date.now() + 300_000;
  while (!isBooted(serial)) {
    if (port != null) await announceEmulator(port);
    if (Date.now() > deadline)
      throw new InfraError(`device: ${name} did not boot on ${remote.host}`);
    await delay(2000);
  }
}

export async function prepareAndroidOnBoot(
  serial: string,
  isRunning: () => boolean,
): Promise<void> {
  while (isRunning()) {
    if (isBooted(serial)) {
      prepareAndroid(serial);
      return;
    }
    await delay(500);
  }
}

export function simulatorName(
  udid: string,
  all: Array<{ udid: string; name: string }> = listSimulators(),
): string {
  const found = all.find((device) => device.udid === udid);
  if (found == null)
    throw new InfraError(`device: simulator ${udid} isn't listed by simctl`);
  return found.name;
}

export function freshSimulator(golden: string, name = golden): string {
  const all = listSimulators();
  sweepClones(all);
  if (
    all.some((device) => device.udid === golden && device.state !== "Shutdown")
  )
    throw new Error(
      `device: ${name} is a golden simulator and must stay shut down; each run gets its own clone`,
    );
  const udid = cloneSimulator(golden, `sn-run-${process.pid}`);
  process.on("exit", () => discardSimulator(udid));
  return udid;
}

export async function prepare(
  device: Device | undefined,
  name: string | undefined,
): Promise<{
  udid: string | undefined;
  serial: string | undefined;
  isBootedFirst: boolean;
}> {
  const golden = device?.env.SN_SIMULATOR_UDID;
  const udid = golden == null ? undefined : freshSimulator(golden, name);
  if (udid != null) bootSimulator(udid);
  const serial = device?.env.ANDROID_SERIAL;
  if (serial != null && name != null) await bootRemote(name, serial);
  const isBootedFirst = serial != null && isBooted(serial);
  if (serial != null && isBootedFirst) prepareAndroid(serial);
  return { udid, serial, isBootedFirst };
}

export async function checkToolchain(
  name: string | undefined,
  device: Device | undefined,
  udid: string | undefined,
): Promise<Record<string, string> | undefined> {
  if (name == null || device == null) return undefined;
  const found = await toolchain({
    ...process.env,
    ...device.env,
    ...(udid != null && { SN_SIMULATOR_UDID: udid }),
  });
  for (const line of differences(name, found))
    console.warn(`device: ${name}: ${line}`);
  return found;
}
