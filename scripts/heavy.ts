import type { ChildProcess, StdioOptions } from "node:child_process";
import { spawn } from "cross-spawn";
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { adb, adbPath, announceEmulator, avdSerial, devices } from "./adb.ts";
import { InfraError } from "./infra.ts";
import { heavyCapacity, isPlanted } from "./scheduler/shared.ts";
import {
  cloneName,
  cloneSimulator,
  discardSimulator,
  holdClone,
  simctl,
  sweepClones,
} from "./simctl.ts";
import { differences, toolchain } from "./toolchain.ts";

type Holder = {
  pid: number;
  budget: number;
  protocol: number;
  platform: string;
};
type Device = { platform: "android" | "ios"; env: Record<string, string> };

const argv = process.argv.slice(2);
const options = new Map<string, string>();
while (argv[0]?.startsWith("--") === true) {
  const [name = "", value = ""] = argv.shift()?.slice(2).split("=", 2) ?? [];
  options.set(name, value);
}
const [command, ...args] = argv;
const deviceName = options.get("device");
if (
  command == null ||
  deviceName === "" ||
  options.size !== ["mem", "device"].filter((name) => options.has(name)).length
) {
  throw new Error(
    "usage: node scripts/heavy.ts [--mem=<MB>] [--device=<simulator or AVD name>] <command> [args...]",
  );
}

const isRemote = process.env.SN_HEAVY_REMOTE === "1";
const PROTOCOL = 3;
const SSH = [
  "-o",
  "ServerAliveInterval=15",
  "-o",
  "ServerAliveCountMax=4",
  "-o",
  "ConnectTimeout=10",
];
const DEVICE_BUDGETS = { android: 4000, ios: 2500 };
const DEVICES_AT_ONCE = 2;
const MINIMUM_LEVEL = 40;
const STALE_MINUTES = 30;
const WAIT_SECONDS = Number(process.env.SN_HEAVY_WAIT_SECONDS ?? 1800);
const RUN_SECONDS = Number(process.env.SN_HEAVY_RUN_SECONDS ?? 7200);
const BOOT_SECONDS = 300;
const cache = path.join(os.homedir(), ".cache", "nativium");
const holders = path.join(cache, "heavy");
const leases = path.join(cache, "devices");
const admission = path.join(holders, ".admit");
const queue = path.join(holders, "queue");
const journalFile = path.join(holders, "journal");
const scheduled = process.env.NATIVIUM_SCHEDULER_CLASS ?? "";
const isScheduled =
  process.env.NATIVIUM_SCHEDULER_ADMITTED === "1" && !isPlanted("heavy-queue");
const JOURNAL_BYTES = 1024 * 1024;
const remote = readRemote();
const capacity = heavyCapacity();

const owned: Array<string> = [];
process.on("exit", () => {
  for (const file of owned) rmSync(file, { force: true });
});

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function output(file: string, list: Array<string>): string {
  try {
    return execFileSync(file, list, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return "";
  }
}

function memoryLevel(): number {
  if (process.platform !== "darwin") return 100;
  return Number(output("sysctl", ["-n", "kern.memorystatus_level"]));
}

function readText(file: string): string {
  try {
    return readFileSync(file, "utf8").trim();
  } catch {
    return "";
  }
}

function holderOf(name: string, isDirectory: boolean): Holder | null {
  const file = path.join(holders, name);
  if (isDirectory) {
    const pid = Number(readText(path.join(file, "pid")));
    if (isAlive(pid)) return { pid, budget: 0, protocol: 1, platform: "" };
    rmSync(file, { recursive: true, force: true });
    return null;
  }
  const [, id, extension] = /^(\d+)(\.protocol|\.device)?$/.exec(name) ?? [];
  const pid = Number(id);
  if (!isAlive(pid)) {
    rmSync(file, { force: true });
    return null;
  }
  if (extension != null) return null;
  const protocol = Number(readText(`${file}.protocol`) || 2);
  const platform = readText(`${file}.device`);
  const budget = Number(readText(file));
  return { pid, budget, protocol, platform };
}

function liveHolders(): Array<Holder> {
  const found: Array<Holder> = [];
  const entries = readdirSync(holders, { withFileTypes: true });
  for (const entry of entries) {
    if (!/^\d+(?:\.protocol|\.device)?$/.test(entry.name)) continue;
    const holder = holderOf(entry.name, entry.isDirectory());
    if (holder != null) found.push(holder);
  }
  return found;
}

function where(pid: number): string {
  const cwd = /^n(.+)$/m.exec(
    output("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"]),
  )?.[1];
  return cwd == null ? "" : ` in ${cwd}`;
}

function foreignError(foreign: Array<Holder>): Error {
  const lines = foreign.map(({ pid, protocol }) => {
    const slots = protocol === 1 ? " (fixed slots)" : "";
    return `  pid ${pid}${where(pid)} uses protocol ${protocol}${slots}`;
  });
  return new Error(
    [
      `heavy: refusing to run, because these jobs hold memory under another heavy.ts protocol and can't see the budgets of this one (protocol ${PROTOCOL}):`,
      ...lines,
      "Merge main into the worktrees that run them, or wait for them to finish.",
    ].join("\n"),
  );
}

function didLock(): boolean {
  try {
    mkdirSync(admission);
    writeFileSync(path.join(admission, "pid"), String(process.pid));
    return true;
  } catch {
    const owner = Number(readText(path.join(admission, "pid")));
    const stat = statSync(admission, { throwIfNoEntry: false });
    const isStale = stat != null && Date.now() - stat.mtimeMs > 10_000;
    if (isStale || (owner > 0 && !isAlive(owner)))
      rmSync(admission, { recursive: true, force: true });
    return false;
  }
}

function order(ticket: string): string {
  const [, since = ""] = /^0?(\d{15})-/.exec(ticket) ?? [];
  return `${since}${ticket}`;
}

function isFirst(ticket: string, full: Set<string>): boolean {
  const tickets = readdirSync(queue).toSorted((a, b) =>
    order(a).localeCompare(order(b)),
  );
  for (const name of tickets) {
    if (name === ticket) return true;
    if (!isAlive(Number(name.split("-", 2)[1])))
      rmSync(path.join(queue, name), { force: true });
    else if (!full.has(readText(path.join(queue, name)))) return false;
  }
  return true;
}

function didAdmit(budget: number, ticket: string, platform: string): boolean {
  if (memoryLevel() < MINIMUM_LEVEL || !didLock()) return false;
  try {
    const live = liveHolders();
    const foreign = live.filter(({ protocol }) => protocol !== PROTOCOL);
    if (foreign.length > 0) throw foreignError(foreign);
    const full = new Set(
      ["ios", "android"].filter(
        (kind) =>
          live.filter((holder) => holder.platform === kind).length >=
          DEVICES_AT_ONCE,
      ),
    );
    if (full.has(platform) || !(isScheduled || isFirst(ticket, full)))
      return false;
    let held = 0;
    for (const holder of live) held += holder.budget;
    if (!isScheduled && held > 0 && held + budget > capacity) return false;
    const file = path.join(holders, String(process.pid));
    writeFileSync(`${file}.protocol`, String(PROTOCOL));
    if (platform !== "") writeFileSync(`${file}.device`, platform);
    writeFileSync(file, String(budget));
    rmSync(path.join(queue, ticket), { force: true });
    return true;
  } finally {
    rmSync(admission, { recursive: true, force: true });
  }
}

function didRaise(holder: string, budget: number): boolean {
  if (memoryLevel() < MINIMUM_LEVEL || !didLock()) return false;
  try {
    let others = 0;
    for (const { pid, budget: held } of liveHolders())
      if (path.join(holders, String(pid)) !== holder) others += held;
    if (!isScheduled && others > 0 && others + budget > capacity) return false;
    writeFileSync(holder, String(budget));
    return true;
  } finally {
    rmSync(admission, { recursive: true, force: true });
  }
}

async function raise(holder: string, budget: number): Promise<void> {
  let isWaiting = false;
  const waiting = { started: Date.now() };
  const until = Date.now() + WAIT_SECONDS * 1000;
  while (Number(readText(holder)) < budget && !didRaise(holder, budget)) {
    if (Date.now() > until) throw waitedTooLong(`a budget of ${budget} MB`);
    if (!isWaiting) {
      journal("wait-raise", budget);
      console.warn(
        `heavy: waiting to raise this job's budget to ${budget} MB of the ${capacity} MB budget, held by ${heldBy(holder)}`,
      );
      isWaiting = true;
    }
    await delay(2000);
  }
  journal("raise", budget, waited(waiting));
  if (isWaiting)
    console.warn(
      `heavy: raised this job's budget to ${budget} MB after ${Math.round((Date.now() - waiting.started) / 1000)} s`,
    );
}

function heldBy(own: string): string {
  const held = liveHolders()
    .filter(({ pid }) => path.join(holders, String(pid)) !== own)
    .map(({ pid, budget }) => {
      const command = output("ps", ["-o", "command=", "-p", String(pid)])
        .trim()
        .slice(0, 160);
      return `${budget} MB by pid ${pid} in ${path.basename(where(pid)) || "?"}: ${command}`;
    });
  return held.length === 0 ? "no other job" : held.join("; ");
}

function journal(event: string, budget: number, detail = ""): void {
  mkdirSync(holders, { recursive: true });
  if (
    (statSync(journalFile, { throwIfNoEntry: false })?.size ?? 0) >
    JOURNAL_BYTES
  )
    try {
      renameSync(journalFile, `${journalFile}.1`);
    } catch {}
  appendFileSync(
    journalFile,
    `${new Date().toISOString()} ${event} pid=${process.pid} mb=${budget} class=${scheduled || "-"} device=${deviceName ?? "-"} name=${path.basename(process.cwd())}${detail === "" ? "" : ` ${detail}`}\n`,
  );
}

function waited({ started }: { started: number }): string {
  return `waited=${Math.round((Date.now() - started) / 1000)}`;
}

function describe(pid: number, since: number | undefined): string {
  const minutes =
    since == null ? "?" : String(Math.floor((Date.now() - since) / 60_000));
  const command = output("ps", ["-o", "command=", "-p", String(pid)]).trim();
  return `pid ${pid}${where(pid)}, ${minutes} min: ${command}`;
}

function holdersNow(): string {
  return liveHolders()
    .map(
      ({ pid, budget }) =>
        `${budget} MB by ${describe(pid, statSync(path.join(holders, String(pid)), { throwIfNoEntry: false })?.mtimeMs)}`,
    )
    .join("; ");
}

function waitedTooLong(what: string): InfraError {
  return new InfraError(
    `heavy: waited ${Math.round(WAIT_SECONDS / 60)} minutes for ${what}; held now: ${holdersNow()}. A device run stops itself after ${Math.round(RUN_SECONDS / 60)} minutes; stop a hung holder only if it is yours`,
  );
}

function reportStale(reported: Set<number>): void {
  for (const { pid, budget } of liveHolders()) {
    const since = statSync(path.join(holders, String(pid)), {
      throwIfNoEntry: false,
    })?.mtimeMs;
    const minutes =
      since == null ? 0 : Math.floor((Date.now() - since) / 60_000);
    if (minutes < STALE_MINUTES || reported.has(pid)) continue;
    reported.add(pid);
    const command = output("ps", ["-o", "command=", "-p", String(pid)]).trim();
    console.warn(
      `heavy: pid ${pid}${where(pid)} has held ${budget} MB for ${minutes} min: ${command}`,
    );
  }
}

async function acquire(budget: number, platform: string): Promise<string> {
  mkdirSync(queue, { recursive: true });
  const ticket = `${String(Date.now()).padStart(15, "0")}-${process.pid}`;
  writeFileSync(path.join(queue, ticket), platform);
  owned.push(path.join(queue, ticket));
  let isWaiting = false;
  const reported = new Set<number>();
  const waiting = { started: Date.now() };
  const until = Date.now() + WAIT_SECONDS * 1000;
  while (!didAdmit(budget, ticket, platform)) {
    if (Date.now() > until)
      throw waitedTooLong(
        `${budget} MB${platform === "" ? "" : ` and a ${platform} device slot`}`,
      );
    if (!isWaiting) {
      journal("wait", budget);
      const slot =
        platform === ""
          ? ""
          : `, one of the ${DEVICES_AT_ONCE} ${platform} device slots,`;
      console.warn(
        `heavy: waiting for ${budget} MB of the ${capacity} MB budget${slot} and a memory level of at least ${MINIMUM_LEVEL} (${holders})`,
      );
      isWaiting = true;
    }
    reportStale(reported);
    await delay(2000);
  }
  journal("grant", budget, waited(waiting));
  process.on("exit", () => {
    journal("release", budget);
  });
  return path.join(holders, String(process.pid));
}

function didLease(file: string): boolean {
  const lease = `${path.basename(process.cwd())} ${process.pid} ${new Date().toISOString()}\n`;
  try {
    writeFileSync(file, lease, { flag: "wx" });
    return true;
  } catch {
    const [, owner, , child] = readText(file).split(/\s+/, 4);
    if (isAlive(Number(owner)) || (child != null && isAlive(Number(child))))
      return false;
    rmSync(file, { force: true });
    return didLease(file);
  }
}

async function lease(name: string): Promise<string> {
  mkdirSync(leases, { recursive: true });
  const file = path.join(leases, name);
  let isWaiting = false;
  const until = Date.now() + WAIT_SECONDS * 1000;
  while (!didLease(file)) {
    if (Date.now() > until) {
      const [, owner = "0", at] = readText(file).split(/\s+/, 3);
      throw new InfraError(
        `heavy: ${name} is still leased after ${Math.round(WAIT_SECONDS / 60)} minutes by ${describe(Number(owner), at == null ? undefined : Date.parse(at))}. A device run stops itself after ${Math.round(RUN_SECONDS / 60)} minutes; stop it only if it is yours`,
      );
    }
    if (!isWaiting) {
      console.warn(
        `heavy: waiting for the lease on ${name}, which "${readText(file)}" holds (${file})`,
      );
      isWaiting = true;
    }
    await delay(5000);
  }
  return file;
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

function bootSimulator(udid: string): void {
  if (isSimulatorBooted(udid)) return;
  try {
    simctl(["boot", udid], BOOT_SECONDS);
  } catch {}
  try {
    simctl(["bootstatus", udid, "-b"], BOOT_SECONDS);
  } catch {}
  if (!isSimulatorBooted(udid))
    throw new InfraError(
      `heavy: simulator ${udid} did not boot in ${BOOT_SECONDS} s`,
    );
}

function readRemote(): {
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

function emulatorSerial(name: string): string | null {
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
  throw new Error("heavy: every emulator port from 5584 to 5682 is taken");
}

function resolveDevice(name: string): Device {
  const udids = simulators(name);
  if (udids.length > 1)
    throw new Error(
      `heavy: ${udids.length} simulators are named ${name} (${udids.join(", ")}); rename or delete all but one`,
    );
  const [udid] = udids;
  if (udid != null)
    return { platform: "ios", env: { SN_SIMULATOR_UDID: udid } };
  const serial = emulatorSerial(name);
  if (serial == null)
    throw new Error(
      `heavy: no simulator or Android Virtual Device is named ${name}`,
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

function prepareAndroid(serial: string): void {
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
      `heavy: nothing forwards ${name}'s port ${port} from ${host}; the adb tunnel (launchd job dev.nativium.karger-tunnel) is down`,
    );
  if (via !== host)
    throw new Error(
      `heavy: ${name}'s port ${port} is forwarded to ${via}, but emulators.json names ${host}`,
    );
}

async function bootRemote(name: string, serial: string): Promise<void> {
  if (remote == null) return;
  const { host, start, stop, wait } = remote;
  const port = remote.ports[name];
  checkTunnel(name, host, port);
  if (wait != null) {
    const until = Date.now() + 1_800_000;
    if (isBusy(wait))
      console.warn(`heavy: ${host} is busy, waiting to boot ${name}`);
    while (isBusy(wait)) {
      if (Date.now() > until)
        throw new InfraError(
          `heavy: ${host} stayed busy for 30 minutes, so ${name} was not booted`,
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
      throw new InfraError(`heavy: ${name} did not boot on ${remote.host}`);
    await delay(2000);
  }
}

async function prepareAndroidOnBoot(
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

function defaultBudget(device: Device | undefined): number {
  if (device == null) return 3000;
  if (remote != null && device.platform === "android") return 500;
  return DEVICE_BUDGETS[device.platform];
}

function hold(child: ChildProcess, leased: string | undefined): void {
  const { pid } = child;
  if (pid == null) return;
  if (leased != null)
    writeFileSync(leased, `${readText(leased).trim()} ${pid}\n`);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => {
      try {
        process.kill(-pid, signal);
      } catch {}
    });
  }
}

function freshSimulator(golden: string): string {
  const all = listSimulators();
  sweepClones(all);
  if (
    all.some((device) => device.udid === golden && device.state !== "Shutdown")
  )
    throw new Error(
      `heavy: ${deviceName ?? golden} is a golden simulator and must stay shut down; each run gets its own clone`,
    );
  const udid = cloneSimulator(golden, `sn-run-${process.pid}`);
  process.on("exit", () => discardSimulator(udid));
  return udid;
}

async function prepare(
  device: Device | undefined,
): Promise<{
  udid: string | undefined;
  serial: string | undefined;
  isBootedFirst: boolean;
}> {
  const golden = device?.env.SN_SIMULATOR_UDID;
  const udid = golden == null ? undefined : freshSimulator(golden);
  if (udid != null) bootSimulator(udid);
  const serial = device?.env.ANDROID_SERIAL;
  if (serial != null && deviceName != null)
    await bootRemote(deviceName, serial);
  const isBootedFirst = serial != null && isBooted(serial);
  if (serial != null && isBootedFirst) prepareAndroid(serial);
  return { udid, serial, isBootedFirst };
}

function readSimulatorHost(): {
  host: string;
  run: Array<string>;
  devices: Array<string>;
} | null {
  try {
    return JSON.parse(
      readFileSync(
        path.join(os.homedir(), ".config", "nativium", "simulators.json"),
        "utf8",
      ),
    ) as { host: string; run: Array<string>; devices: Array<string> };
  } catch {
    return null;
  }
}

async function runOn(simulatorHost: {
  host: string;
  run: Array<string>;
  devices: Array<string>;
}): Promise<void> {
  const results = path.join(
    cache,
    "remote",
    `${path.basename(process.cwd())}-${process.pid}`,
  );
  const run = [...simulatorHost.run];
  const separator = run.lastIndexOf("--");
  const limit = process.env.SN_DEVICE_LIMIT;
  if (limit != null && separator !== -1 && !isPlanted("device-default-limit"))
    run.splice(separator, 0, "--limit", limit);
  const [runner = "", ...runnerArgs] = run;
  const child = spawn(
    runner,
    [
      ...runnerArgs,
      "env",
      ...Object.entries(process.env)
        .filter(
          ([name]) =>
            /^(?:SN|NATIVIUM)_/.test(name) &&
            (!name.startsWith("SN_HEAVY_") ||
              name === "SN_HEAVY_RUN_SECONDS" ||
              name === "SN_HEAVY_WAIT_SECONDS") &&
            !name.startsWith("NATIVIUM_TEST_") &&
            name !== "NATIVIUM_IOS_HERE",
        )
        .map(([name, value]) => `${name}=${value}`),
      `TMPDIR=${results}`,
      "SN_HEAVY_REMOTE=1",
      "node",
      "scripts/heavy.ts",
      ...process.argv.slice(2),
    ],
    {
      stdio: ["ignore", "inherit", "inherit"],
      detached: true,
      env: {
        ...process.env,
        ...((deviceName !== simulatorHost.devices[0] ||
          (process.env.SN_SLOT ?? "0") !== "0") && {
          KARGER_NAME: `${path.basename(process.cwd())}-${deviceName}-${process.env.SN_SLOT ?? "0"}`,
        }),
      },
    },
  );
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => {
      try {
        process.kill(-(child.pid ?? 0), signal);
      } catch {}
    });
  }
  const code = await new Promise<number>((resolve) => {
    child.on("exit", (exitCode, signal) =>
      resolve(exitCode ?? (signal == null ? 1 : 128)),
    );
  });
  mkdirSync(results, { recursive: true });
  try {
    execFileSync(
      "rsync",
      [
        "-a",
        "-e",
        `ssh ${SSH.join(" ")}`,
        `${simulatorHost.host}:${results}/`,
        `${results}/`,
      ],
      { stdio: "ignore", timeout: 300_000 },
    );
    execFileSync("ssh", [...SSH, simulatorHost.host, "rm", "-rf", results], {
      stdio: "ignore",
      timeout: 60_000,
    });
    console.warn(
      `heavy: ran on ${simulatorHost.host}; files it wrote to its temporary folder are in ${results}`,
    );
  } catch {
    console.warn(
      `heavy: ran on ${simulatorHost.host}; nothing came back from ${results}`,
    );
  }
  if (code === 255)
    throw new InfraError(
      `heavy: the connection to ${simulatorHost.host} failed (ssh exited 255)`,
    );
  process.exitCode = code;
}

const childStdio: StdioOptions = isRemote
  ? ["ignore", "inherit", "inherit"]
  : "inherit";

function stopWhenOverdue(child: ChildProcess): () => boolean {
  let isOverdue = false;
  if (deviceName == null) return () => isOverdue;
  const kill = (signal: NodeJS.Signals): void => {
    try {
      process.kill(-(child.pid ?? 0), signal);
    } catch {}
  };
  const overdue = setTimeout(() => {
    isOverdue = true;
    console.warn(
      `InfraError: heavy: the run on ${deviceName} went over ${Math.round(RUN_SECONDS / 60)} minutes and was stopped`,
    );
    kill("SIGTERM");
    setTimeout(kill, 30_000, "SIGKILL").unref();
  }, RUN_SECONDS * 1000);
  child.on("exit", () => clearTimeout(overdue));
  return () => isOverdue;
}

async function admit(device: Device | undefined): Promise<string | undefined> {
  const budget = Number(options.get("mem") ?? defaultBudget(device));
  if (!Number.isSafeInteger(budget))
    throw new TypeError("heavy: --mem takes a whole number of megabytes");
  if (process.env.SN_HEAVY_LOCK !== "held") {
    const admitted = await acquire(budget, device?.platform ?? "");
    owned.push(admitted, `${admitted}.protocol`, `${admitted}.device`);
    return admitted;
  }
  const holder = process.env.SN_HEAVY_HOLDER;
  if (holder != null && options.has("mem")) await raise(holder, budget);
  return holder;
}

async function checkToolchain(
  device: Device | undefined,
  udid: string | undefined,
): Promise<Record<string, string> | undefined> {
  if (deviceName == null || device == null) return undefined;
  const found = await toolchain({
    ...process.env,
    ...device.env,
    ...(udid != null && { SN_SIMULATOR_UDID: udid }),
  });
  for (const line of differences(deviceName, found))
    console.warn(`heavy: ${deviceName}: ${line}`);
  return found;
}

async function run(): Promise<void> {
  const device = deviceName == null ? undefined : resolveDevice(deviceName);
  const leased =
    deviceName == null || device?.platform === "ios"
      ? undefined
      : await lease(deviceName);
  if (leased != null) owned.push(leased);
  const holder = await admit(device);
  const { udid, serial, isBootedFirst } = await prepare(device);
  const found = await checkToolchain(device, udid);
  const child = spawn(command ?? "", args, {
    stdio: childStdio,
    detached: true,
    env: {
      ...process.env,
      ...device?.env,
      ...(udid != null && { SN_SIMULATOR_UDID: udid }),
      ...(deviceName != null && {
        SN_DEVICE:
          udid == null ? deviceName : cloneName(`sn-run-${process.pid}`),
      }),
      SN_HEAVY_LOCK: "held",
      SN_HEAVY_REMOTE: undefined,
      ...(found != null && { SN_TOOLCHAIN: JSON.stringify(found) }),
      ...(holder != null && { SN_HEAVY_HOLDER: holder }),
      NODE_OPTIONS:
        `${process.env.NODE_OPTIONS ?? ""} --max-old-space-size=4096`.trim(),
    },
  });
  hold(child, leased);
  if (udid != null && child.pid != null) holdClone(udid, child.pid);
  let isRunning = true;
  const isOverdue = stopWhenOverdue(child);
  child.on("exit", (code, signal) => {
    isRunning = false;
    process.exitCode = isOverdue() ? 2 : (code ?? (signal == null ? 1 : 128));
  });
  if (serial != null && !isBootedFirst)
    await prepareAndroidOnBoot(serial, () => isRunning);
}

if (isRemote) mkdirSync(os.tmpdir(), { recursive: true });
const simulatorHost = readSimulatorHost();
try {
  if (
    deviceName != null &&
    simulatorHost?.devices.includes(deviceName) === true &&
    process.env.NATIVIUM_IOS_HERE == null
  )
    await runOn(simulatorHost);
  else await run();
} catch (error) {
  const isInfra = error instanceof InfraError;
  console.warn(
    isInfra
      ? `InfraError: ${error.message}`
      : error instanceof Error
        ? error.message
        : String(error),
  );
  process.exitCode = isInfra ? 2 : 1;
}
