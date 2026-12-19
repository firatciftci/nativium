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
import { adb, adbPath, avdSerial, devices } from "./adb.ts";
import { heavyCapacity } from "./budget.ts";
import {
  cloneSimulator,
  discardSimulator,
  holdClone,
  simctl,
  sweepClones,
} from "./simctl.ts";

type Holder = {
  pid: number;
  budget: number;
  protocol: number;
  platform: string;
  isGate: boolean;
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
const DEVICE_BUDGETS = { android: 4000, ios: 2500 };
const DEVICES_AT_ONCE = 2;
const MINIMUM_LEVEL = 40;
const STALE_MINUTES = 30;
const BOOT_SECONDS = 300;
const cache = path.join(os.homedir(), ".cache", "nativium");
const holders = path.join(cache, "heavy");
const leases = path.join(cache, "devices");
const admission = path.join(holders, ".admit");
const queue = path.join(holders, "queue");
const journalFile = path.join(holders, "journal");
const isGate = process.env.NATIVIUM_FAST_GATE === "1";
const GATE_REPORT_SECONDS = 30;
const FAIR_SECONDS = Number(process.env.SN_HEAVY_FAIR_SECONDS ?? 600);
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
    if (isAlive(pid))
      return { pid, budget: 0, protocol: 1, platform: "", isGate: false };
    rmSync(file, { recursive: true, force: true });
    return null;
  }
  const [, id, extension] =
    /^(\d+)(\.protocol|\.device|\.gate)?$/.exec(name) ?? [];
  const pid = Number(id);
  if (!isAlive(pid)) {
    rmSync(file, { force: true });
    return null;
  }
  if (extension != null) return null;
  const protocol = Number(readText(`${file}.protocol`) || 2);
  const platform = readText(`${file}.device`);
  const budget = Number(readText(file));
  const isGateHolder = readText(`${file}.gate`) === "1";
  return { pid, budget, protocol, platform, isGate: isGateHolder };
}

function liveHolders(): Array<Holder> {
  const found: Array<Holder> = [];
  const entries = readdirSync(holders, { withFileTypes: true });
  for (const entry of entries) {
    if (!/^\d+(?:\.protocol|\.device|\.gate)?$/.test(entry.name)) continue;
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
  const [, gate = "", since = ""] = /^(0?)(\d{15})-/.exec(ticket) ?? [];
  const isAged = Date.now() - Number(since) > FAIR_SECONDS * 1000;
  return `${gate === "0" || isAged ? "0" : "1"}${since}${ticket}`;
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
    if (full.has(platform) || !isFirst(ticket, full)) return false;
    if (!isGate && live.some((holder) => holder.isGate)) return false;
    let held = 0;
    for (const holder of live) held += holder.budget;
    if (held > 0 && held + budget > capacity) return false;
    const file = path.join(holders, String(process.pid));
    writeFileSync(`${file}.protocol`, String(PROTOCOL));
    if (platform !== "") writeFileSync(`${file}.device`, platform);
    if (isGate) writeFileSync(`${file}.gate`, "1");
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
    if (others > 0 && others + budget > capacity) return false;
    writeFileSync(holder, String(budget));
    return true;
  } finally {
    rmSync(admission, { recursive: true, force: true });
  }
}

async function raise(holder: string, budget: number): Promise<void> {
  let isWaiting = false;
  const waiting = { started: Date.now(), reported: 0 };
  while (Number(readText(holder)) < budget && !didRaise(holder, budget)) {
    reportGateWait(waiting);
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
    `${new Date().toISOString()} ${event} pid=${process.pid} mb=${budget} gate=${isGate ? 1 : 0} device=${deviceName ?? "-"} name=${path.basename(process.cwd())}${detail === "" ? "" : ` ${detail}`}\n`,
  );
}

function waited({ started }: { started: number }): string {
  return `waited=${Math.round((Date.now() - started) / 1000)}`;
}

function reportGateWait(waiting: { started: number; reported: number }): void {
  if (!isGate || Date.now() - waiting.reported < GATE_REPORT_SECONDS * 1000)
    return;
  waiting.reported = Date.now();
  console.warn(
    `heavy: waiting ${Math.round((Date.now() - waiting.started) / 1000)} s behind ${heldBy(process.env.SN_HEAVY_HOLDER ?? "")}`,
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
  const ticket = `${isGate ? "0" : ""}${String(Date.now()).padStart(15, "0")}-${process.pid}`;
  writeFileSync(path.join(queue, ticket), platform);
  owned.push(path.join(queue, ticket));
  let isWaiting = false;
  const reported = new Set<number>();
  const waiting = { started: Date.now(), reported: 0 };
  while (!didAdmit(budget, ticket, platform)) {
    reportGateWait(waiting);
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
  while (!didLease(file)) {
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
    throw new Error(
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

async function bootRemote(name: string, serial: string): Promise<void> {
  if (remote == null) return;
  const { host, start, stop, wait } = remote;
  const port = remote.ports[name];
  const via = port == null ? undefined : tunnelHost(port);
  if (via != null && via !== host)
    throw new Error(
      `heavy: ${name}'s port ${port} is forwarded to ${via}, but emulators.json names ${host}`,
    );
  if (wait != null) {
    let isSaid = false;
    while (isBusy(wait)) {
      if (!isSaid)
        console.warn(`heavy: ${host} is busy, waiting to boot ${name}`);
      isSaid = true;
      await delay(10_000);
    }
  }
  if (isBooted(serial)) return;
  process.on("exit", () => {
    output("ssh", [host, stop.split("{name}").join(name)]);
  });
  output("ssh", [host, start.split("{name}").join(name)]);
  const deadline = Date.now() + 300_000;
  while (!isBooted(serial)) {
    if (Date.now() > deadline)
      throw new Error(`heavy: ${name} did not boot on ${remote.host}`);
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

function stopWithCaller(child: ChildProcess): void {
  const { pid } = child;
  if (pid == null) return;
  process.stdin.on("end", () => {
    try {
      process.kill(-pid, "SIGTERM");
    } catch {}
  });
  process.stdin.resume();
  child.on("exit", () => process.stdin.destroy());
}

function hold(child: ChildProcess, leased: string | undefined): void {
  const { pid } = child;
  if (pid == null) return;
  if (leased != null)
    writeFileSync(leased, `${readText(leased).trim()} ${pid}\n`);
  if (isRemote) stopWithCaller(child);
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
}): Promise<void> {
  const results = path.join(
    cache,
    "remote",
    `${path.basename(process.cwd())}-${process.pid}`,
  );
  const [runner = "", ...runnerArgs] = simulatorHost.run;
  const child = spawn(
    runner,
    [
      ...runnerArgs,
      "env",
      ...Object.entries(process.env)
        .filter(
          ([name]) =>
            /^(?:SN|NATIVIUM)_/.test(name) &&
            !name.startsWith("SN_HEAVY_") &&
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
    { stdio: ["pipe", "inherit", "inherit"], detached: true },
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
  child.stdin.destroy();
  mkdirSync(results, { recursive: true });
  try {
    execFileSync(
      "rsync",
      ["-a", `${simulatorHost.host}:${results}/`, `${results}/`],
      { stdio: "ignore", timeout: 300_000 },
    );
    execFileSync("ssh", [simulatorHost.host, "rm", "-rf", results], {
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
  process.exitCode = code;
}

const childStdio: StdioOptions = isRemote
  ? ["ignore", "inherit", "inherit"]
  : "inherit";

async function run(): Promise<void> {
  const device = deviceName == null ? undefined : resolveDevice(deviceName);
  const leased =
    deviceName == null || device?.platform === "ios"
      ? undefined
      : await lease(deviceName);
  if (leased != null) owned.push(leased);
  const budget = Number(options.get("mem") ?? defaultBudget(device));
  if (!Number.isSafeInteger(budget))
    throw new TypeError("heavy: --mem takes a whole number of megabytes");
  let holder = process.env.SN_HEAVY_HOLDER;
  if (process.env.SN_HEAVY_LOCK !== "held") {
    holder = await acquire(budget, device?.platform ?? "");
    owned.push(
      holder,
      `${holder}.protocol`,
      `${holder}.device`,
      `${holder}.gate`,
    );
  } else if (holder != null && options.has("mem")) await raise(holder, budget);
  const { udid, serial, isBootedFirst } = await prepare(device);
  const child = spawn(command ?? "", args, {
    stdio: childStdio,
    detached: true,
    env: {
      ...process.env,
      ...device?.env,
      ...(udid != null && { SN_SIMULATOR_UDID: udid }),
      ...(deviceName != null && {
        SN_DEVICE: udid == null ? deviceName : `sn-run-${process.pid}`,
      }),
      SN_HEAVY_LOCK: "held",
      SN_HEAVY_REMOTE: undefined,
      ...(holder != null && { SN_HEAVY_HOLDER: holder }),
      NODE_OPTIONS:
        `${process.env.NODE_OPTIONS ?? ""} --max-old-space-size=4096`.trim(),
    },
  });
  hold(child, leased);
  if (udid != null && child.pid != null) holdClone(udid, child.pid);
  let isRunning = true;
  child.on("exit", (code, signal) => {
    isRunning = false;
    process.exitCode = code ?? (signal == null ? 1 : 128);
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
  console.warn(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
