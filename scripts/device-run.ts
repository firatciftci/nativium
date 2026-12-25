import type { Buffer } from "node:buffer";
import type { ChildProcess } from "node:child_process";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { Listing } from "./device-keys.ts";
import type { Suite } from "./device-suites.ts";
import { adbPath } from "./adb.ts";
import { androidHome, missingPackages } from "./android-sdk.ts";
import { APP_FOLDERS } from "./app-folders.ts";
import { staleSources } from "./binding.ts";
import {
  androidBuild,
  androidPhases,
  emulatorFootprint,
  gradleEnvironment,
  recordEmulatorPeak,
} from "./build-memory.ts";
import {
  envOf,
  keyOf,
  listTree,
  suiteEnvironment,
  undeclared,
  unitsOf,
} from "./device-keys.ts";
import {
  bootSimulator,
  BUILD_SLOT,
  checkToolchain,
  localEmulator,
  prepare,
  resolveDevice,
  simulatorName,
} from "./device-prep.ts";
import { SUITES, unitNames } from "./device-suites.ts";
import {
  allExpectations,
  EXPECTATIONS,
  stepsNotRun,
  unstableEntries,
  unstableRate,
  unstableSightings,
} from "./expectations.ts";
import { InfraError } from "./infra.ts";
import { stopGroup } from "./process-group.ts";
import {
  DEVICE_MEMORY,
  LIMIT_CEILINGS,
  PHONE_KEEP,
  RUN_LIMITS,
} from "./scheduler/limits.ts";
import { isPlanted } from "./scheduler/plant.ts";

type Result = "pass" | "fail" | "infra";
type Platform = "ios" | "android";
type Outcome = {
  suite: string;
  device: string;
  platform: Platform;
  result: Result;
  control: boolean;
  args: Array<string>;
  seconds: number;
  toolchain: Record<string, string>;
  target?: string;
  env: Record<string, string>;
  tree: string | null;
  reason?: string;
  planted?: boolean;
  unstable?: Record<string, boolean>;
  notRun?: Record<string, number>;
};
const START_COST = 3;
type Run = { outcomes: Array<Outcome>; code: number | null; failure: string };
type Entry = Outcome & {
  head: string;
  at: string;
  keys?: Record<string, string>;
};

const root = path.resolve(import.meta.dirname, "..");
const results = path.join(os.homedir(), ".cache/nativium/device-results.jsonl");
const MARK = "device-result ";
const PHONES: Record<
  string,
  { platform: Platform; memory?: number; isPanelOff?: boolean }
> = {
  "sn-iphone-11": { platform: "ios" },
  "sn-pixel-6a": { platform: "android", memory: 5500, isPanelOff: true },
};

export const EXIT: Record<Result, number> = { pass: 0, fail: 1, infra: 75 };

function git(args: Array<string>, env: NodeJS.ProcessEnv = process.env) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", env }).trim();
}

export function snapshotCommit(cwd = root): string {
  const folder = mkdtempSync(path.join(os.tmpdir(), "nativium-snapshot-"));
  const run = (args: Array<string>) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      env: { ...process.env, GIT_INDEX_FILE: path.join(folder, "index") },
    }).trim();
  try {
    run(["read-tree", "HEAD"]);
    run(["add", "-A"]);
    const tree = run(["write-tree"]);
    return run([
      "commit-tree",
      tree,
      "-p",
      "HEAD",
      "-m",
      "device run snapshot",
    ]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export function worktreeTree(): string {
  const folder = mkdtempSync(path.join(os.tmpdir(), "nativium-tree-"));
  const env = {
    ...process.env,
    GIT_INDEX_FILE: path.join(folder, "index"),
    GIT_OBJECT_DIRECTORY: folder,
    GIT_ALTERNATE_OBJECT_DIRECTORIES: path.resolve(
      root,
      git(["rev-parse", "--git-path", "objects"]),
    ),
  };
  try {
    git(["read-tree", "HEAD"], env);
    git(["add", "-A"], env);
    return git(["write-tree"], env);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export function worst(outcomes: Array<Result>): Result {
  if (outcomes.includes("fail")) return "fail";
  return outcomes.includes("infra") ? "infra" : "pass";
}

export function classify(
  status: number | null,
  output: string,
  isControl: boolean,
  units: Array<string> = [],
): { result: Result; reason?: string } {
  const infra = [...output.matchAll(/InfraError: (.*)/g)].at(-1)?.[1];
  if (status !== 0 && infra != null) return { result: "infra", reason: infra };
  if (status == null)
    return { result: "infra", reason: "the suite was stopped by a signal" };
  if (!isControl) {
    if (status !== 0) {
      const reason = /^\S+: (app error: .*)$/m.exec(output)?.[1];
      return { result: "fail", ...(reason != null && { reason }) };
    }
    const ran = /^ran units: (.*)$/m.exec(output)?.[1]?.split(" ") ?? [];
    const unrun = units.filter((unit) => !ran.includes(unit));
    return unrun.length === 0
      ? { result: "pass" }
      : { result: "fail", reason: `never ran ${unrun.join(", ")}` };
  }
  if (status === 0)
    return {
      result: "fail",
      reason: "the control passed with its fault planted",
    };
  const detected = /^control detected: (.*)$/m.exec(output)?.[1];
  return detected == null
    ? { result: "fail", reason: "the planted fault went unnoticed" }
    : { result: "pass", reason: detected };
}

const SIGNAL_GRACE = 5000;

export async function runSuite(
  name: string,
  extra: Array<string>,
  isControl: boolean,
  script = path.join(root, SUITES[name]?.script ?? ""),
): Promise<Outcome> {
  const platform: Platform =
    process.env.SN_PLATFORM === "ios" || process.env.SN_SIMULATOR_UDID != null
      ? "ios"
      : "android";
  const started = Date.now();
  const tree = worktreeTree();
  const traces = mkdtempSync(path.join(os.tmpdir(), "device-reads-"));
  const tracer = `--import=${pathToFileURL(path.join(root, "scripts/test-trace.ts")).href}`;
  const child = spawn(
    process.execPath,
    [script, ...(SUITES[name]?.args ?? []), ...extra],
    {
      cwd: root,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...suiteEnvironment(name, process.env),
        NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} ${tracer}`.trim(),
        NATIVIUM_TEST_TRACE: traces,
        NATIVIUM_TEST_TRACE_FILE: name,
        ...(isControl && { NATIVIUM_DEVICE_CONTROL: name }),
      },
    },
  );
  let output = "";
  for (const [stream, sink] of [
    [child.stdout, process.stdout],
    [child.stderr, process.stderr],
  ] as const)
    stream.on("data", (chunk: Uint8Array) => {
      sink.write(chunk);
      output = (output + String(chunk)).slice(-262_144);
    });
  const minutes = SUITES[name]?.minutes ?? 0;
  let forced: NodeJS.Timeout | undefined;
  let force: (() => void) | undefined;
  const stop = (
    signal: NodeJS.Signals,
    reason: string,
    grace: number,
  ): void => {
    output += reason;
    force ??= stopGroup(child, signal);
    forced ??= setTimeout(() => {
      force?.();
      child.stdout.destroy();
      child.stderr.destroy();
    }, grace);
  };
  const overdue = setTimeout(() => {
    const reason = `\nInfraError: ${name} ran over ${minutes} minutes and was stopped\n`;
    stop("SIGTERM", reason, 30_000);
  }, minutes * 60_000);
  const onSignal = (signal: NodeJS.Signals): void => {
    const reason = `\nInfraError: device-run was stopped by ${signal}\n`;
    stop(signal, isPlanted("unrecorded-stop") ? "" : reason, SIGNAL_GRACE);
  };
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  for (const signal of signals) process.once(signal, onSignal);
  const status = await new Promise<number | null>((resolve) => {
    child.on("close", (code) => resolve(code));
  });
  clearTimeout(overdue);
  clearTimeout(forced);
  force?.();
  for (const signal of signals) process.off(signal, onSignal);
  const units = unitsOf(name, extra, isControl, platform);
  const outside = undeclared(name, units, traces);
  rmSync(traces, { recursive: true, force: true });
  if (outside.length > 0) {
    const line = `undeclared reads: ${outside.join(", ")}`;
    process.stdout.write(`${line}\n`);
    output += `\n${line}\n`;
  }
  const judged = classify(
    status,
    output,
    isControl,
    SUITES[name]?.units == null ? [] : units,
  );
  const sightings = unstableSightings(output);
  const notRun = stepsNotRun(output);
  return {
    ...(Object.keys(sightings).length > 0 && { unstable: sightings }),
    ...(Object.keys(notRun).length > 0 && { notRun }),
    suite: name,
    device: process.env.SN_DEVICE ?? "",
    platform,
    control: isControl,
    args: extra,
    seconds: Math.round((Date.now() - started) / 1000),
    toolchain: JSON.parse(process.env.SN_TOOLCHAIN ?? "{}") as Record<
      string,
      string
    >,
    ...(process.env.SN_TARGET != null && { target: process.env.SN_TARGET }),
    env: envOf(name, process.env),
    tree: worktreeTree() === tree ? tree : null,
    ...(outside.length > 0 && judged.result === "pass"
      ? {
          result: "fail" as const,
          reason: `read ${outside[0]}${outside.length > 1 ? ` and ${outside.length - 1} more` : ""} outside its declared reads`,
        }
      : judged),
  };
}

function readRecords(): Array<Entry> {
  if (!existsSync(results)) return [];
  return readFileSync(results, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      const entry = JSON.parse(line) as Omit<Entry, "args"> & {
        args?: Array<string>;
      };
      return { ...entry, args: entry.args ?? [] };
    });
}

type Need = {
  suite: string;
  platform: Platform;
  control: boolean;
  missing: Array<string>;
  mixed: Array<{ unit: string; failed: number; passed: number }>;
  notRun: Record<string, number>;
  met: boolean;
};

function latestToolchain(
  records: Array<Entry>,
  platform: Platform,
): Record<string, string> | undefined {
  return records.findLast((record) => record.platform === platform)?.toolchain;
}

export function needs(
  listing: Listing,
  records: Array<Entry>,
  env: NodeJS.ProcessEnv,
): Array<Need> {
  const rows: Array<Need> = [];
  for (const [name, suite] of Object.entries(SUITES))
    for (const platform of suite.platforms)
      for (const isControl of [false, true]) {
        const toolchain = latestToolchain(records, platform);
        const units = unitsOf(name, [], isControl, platform);
        const counts = units.map((unit) => {
          const key =
            toolchain == null
              ? null
              : keyOf(
                  {
                    suite: name,
                    unit,
                    platform,
                    control: isControl,
                    toolchain,
                    env: envOf(name, env),
                  },
                  listing,
                );
          const keyed = records.filter(
            (record) => key != null && record.keys?.[unit] === key,
          );
          const passes = keyed.filter(({ result }) => result === "pass");
          return {
            unit,
            failed: keyed.filter(({ result }) => result === "fail").length,
            passed: passes.length,
            notRun: passes.at(-1)?.notRun?.[unit] ?? 0,
          };
        });
        const missing = counts.filter(({ passed }) => passed === 0);
        const mixed = counts.filter(
          ({ failed, passed }) => failed > 0 && passed > 0,
        );
        rows.push({
          suite: name,
          platform,
          control: isControl,
          missing: missing
            .map(({ unit }) => unit)
            .filter((unit) => unit !== "*"),
          mixed,
          notRun: Object.fromEntries(
            counts
              .filter(({ notRun }) => notRun > 0)
              .map(({ unit, notRun }) => [unit, notRun]),
          ),
          met: missing.length === 0 && mixed.length === 0,
        });
      }
  return rows;
}

export function median(values: Array<number>): number | undefined {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

const SHARDS: Record<Platform, string> = {
  ios: "sn-ios,sn-ios",
  android: "sn-android,sn-android-2",
};

function command(
  { suite, platform, control, missing }: Need,
  records: Array<Entry>,
): string {
  const took = median(
    records
      .filter(
        (record) =>
          record.suite === suite &&
          record.platform === platform &&
          record.control === control &&
          record.args.length === 0 &&
          record.result === "pass",
      )
      .map((record) => record.seconds),
  );
  const all = unitNames(suite, platform).length;
  const isPart = missing.length > 0 && missing.length < all;
  const on = !isPart && all > 0 ? SHARDS[platform] : `sn-${platform}`;
  const only = isPart ? ` -- ${missing.join(" ")}` : "";
  const about =
    took == null || isPart ? "" : `, about ${Math.ceil(took / 60)} min`;
  return `pnpm device ${suite}${control ? " --control" : ""} --on ${on}${only}${about}`;
}

export function needLines(row: Need, records: Array<Entry>): Array<string> {
  const about = `${row.suite}${row.control ? " --control" : ""} on ${row.platform}`;
  const absent = row.control
    ? []
    : (SUITES[row.suite]?.skips?.[row.platform] ?? []);
  const skipped =
    absent.length > 0
      ? [`not on this platform: ${about}, ${absent.join(" ")}`]
      : [];
  if (row.met) return [`ok ${about}${notRunNote(row.notRun)}`, ...skipped];
  const isMissing = row.missing.length > 0 || row.mixed.length === 0;
  return [
    ...(isMissing ? [`MISSING ${about}: ${command(row, records)}`] : []),
    ...row.mixed.map(
      ({ unit, failed, passed }) =>
        `mixed: ${failed} failed, ${passed} passed: ${about}${unit === "*" ? "" : `, ${unit}`}`,
    ),
    ...skipped,
  ];
}

export function unknownUnits(
  suites: Array<string>,
  devices: Array<string>,
  extra: Array<string>,
): Array<string> {
  const platforms = new Set(devices.map((device) => platformOf(device)));
  const unknown: Array<string> = [];
  for (const suite of suites)
    for (const platform of platforms) {
      if (SUITES[suite]?.units == null) continue;
      const known = unitNames(suite, platform);
      for (const unit of extra)
        if (!known.includes(unit))
          unknown.push(`${suite} has no unit ${unit} on ${platform}`);
    }
  return unknown;
}

function printNeeds(revision: string): number {
  const tree = git(["show", "-s", "--format=%T", revision]);
  const records = readRecords();
  const rows = needs(listTree(tree), records, process.env);
  process.stdout.write(
    `device suites for ${git(["rev-parse", "--short", revision])} (tree ${tree.slice(0, 12)}): ${rows.filter((row) => row.met).length} of ${rows.length} have a pass at their key\n`,
  );
  for (const row of rows)
    for (const line of needLines(row, records))
      process.stdout.write(`${line}\n`);
  const expected = allExpectations(
    git(["show", `${revision}:${EXPECTATIONS}`]),
  );
  for (const line of unstableEntries(expected))
    process.stdout.write(`${line}\n`);
  return rows.every((row) => row.met) ? 0 : 1;
}

type Step = { suite: string; args: Array<string> };

function byText(left: string, right: string): number {
  return left.localeCompare(right);
}

function haveSameArgs(left: Array<string>, right: Array<string>): boolean {
  return left.toSorted(byText).join(" ") === right.toSorted(byText).join(" ");
}

function secondsLike(
  run: Pick<Outcome, "suite" | "platform" | "control" | "args">,
  records: Array<Entry>,
): Array<number> {
  return records
    .filter(
      (record) =>
        record.suite === run.suite &&
        record.platform === run.platform &&
        record.control === run.control &&
        record.result !== "infra" &&
        haveSameArgs(record.args, run.args),
    )
    .map((record) => record.seconds);
}

export function limitOf(
  steps: Array<Step>,
  platform: Platform,
  isControl: boolean,
  records: Array<Entry>,
): { seconds: number; why: string } {
  const parts: Array<string> = [];
  let total = 0;
  for (const { suite, args } of steps) {
    const took = median(
      secondsLike({ suite, platform, control: isControl, args }, records),
    );
    const seconds = took ?? (SUITES[suite]?.minutes ?? 0) * 60;
    total += seconds;
    parts.push(
      `${suite}${args.length > 0 ? ` (${args.length} units)` : ""} ${seconds} s ${took == null ? "declared" : "measured"}`,
    );
  }
  let tail = 0;
  const recent = records
    .filter(
      (record) => record.platform === platform && record.result !== "infra",
    )
    .slice(-20);
  for (const record of recent)
    tail = Math.max(
      tail,
      record.seconds - (median(secondsLike(record, records)) ?? record.seconds),
    );
  const derived = Math.ceil(1.5 * total) + tail;
  const floor = RUN_LIMITS.device;
  const ceiling = LIMIT_CEILINGS.device;
  const seconds = Math.min(ceiling, Math.max(floor, derived));
  const bound =
    derived > ceiling
      ? `, held to the device class's ceiling of ${ceiling} s`
      : derived < floor
        ? `, raised to the device class's default of ${floor} s`
        : "";
  return {
    seconds,
    why: `1.5 times ${parts.join(" + ")}, plus ${tail} s, the most one of the last 20 ${platform} runs took above its median: ${derived} s${bound}`,
  };
}

const ANDROID = /^sn-(?:android|pixel)/;

export function shard(
  units: Array<string>,
  inputs: Record<string, Array<string>>,
  count: number,
): Array<Array<string>> {
  const groups = new Map<string, Array<string>>();
  for (const unit of units) {
    const globs = inputs[unit] ?? [];
    const key = globs.length === 0 ? unit : JSON.stringify(globs);
    groups.set(key, [...(groups.get(key) ?? []), unit]);
  }
  const shards = Array.from({ length: count }, () => ({
    load: 0,
    units: [] as Array<string>,
  }));
  const sorted = [...groups.values()].toSorted((a, b) => b.length - a.length);
  for (const group of sorted) {
    const lightest = shards.toSorted((a, b) => a.load - b.load)[0];
    if (lightest == null) continue;
    lightest.load += START_COST + group.length;
    lightest.units.push(...group);
  }
  return shards.map((each) =>
    units.filter((unit) => each.units.includes(unit)),
  );
}

type Measured = (
  suite: string,
  platform: string,
  phone?: string,
) => number | null;

export function secondsPerUnit(
  suite: string,
  platform: string,
  phone?: string,
): number | null {
  const passes = readRecords().filter(
    (entry) =>
      entry.suite === suite &&
      entry.platform === platform &&
      !entry.control &&
      entry.result === "pass" &&
      entry.args.length > 0 &&
      (phone == null ? PHONES[entry.device] == null : entry.device === phone),
  );
  const recent = passes
    .slice(-10)
    .map((entry) => entry.seconds / entry.args.length);
  return recent.length === 0 ? null : Math.max(...recent);
}

function shardsFor(
  name: string,
  platform: Platform,
  group: Array<string>,
  extra: Array<string>,
  isControl: boolean,
  measured: Measured,
): Array<Array<string>> | null {
  const units = SUITES[name]?.units;
  if (isControl || units == null) return null;
  const chosen = extra.length > 0 ? extra : unitNames(name, platform);
  const phone = group.find((device) => PHONES[device] != null);
  const each = measured(name, platform, phone);
  const needed =
    each == null
      ? phone == null
        ? 0
        : chosen.length
      : Math.ceil((each * chosen.length) / (RUN_LIMITS.device / 2));
  const count = Math.max(group.length, needed);
  if (count < 2) return null;
  return shard(chosen, units, count).filter((args) => args.length > 0);
}

function place(
  name: string,
  slots: Array<[string, Array<Step>]>,
  extra: Array<string>,
  isControl: boolean,
  measured: Measured,
): void {
  const platforms = SUITES[name]?.platforms ?? [];
  for (const platform of platforms) {
    const group = slots.filter(
      ([device]) =>
        platformOf(device) === platform &&
        (PHONES[device] == null || SUITES[name]?.phones?.[platform] === device),
    );
    if (group.length === 0) continue;
    const shards = shardsFor(
      name,
      platform,
      group.map(([device]) => device),
      extra,
      isControl,
      measured,
    );
    if (shards == null) {
      const firsts = new Map(group.toReversed());
      for (const [, steps] of firsts) steps.push({ suite: name, args: extra });
      continue;
    }
    for (const [index, args] of shards.entries())
      group[index % group.length]?.[1].push({ suite: name, args });
  }
}

export function plan(
  names: Array<string>,
  devices: Array<string>,
  extra: Array<string>,
  isControl: boolean,
  measured: Measured = secondsPerUnit,
): Array<[string, Array<Step>]> {
  const slots = devices.map((device): [string, Array<Step>] => [device, []]);
  for (const name of names) place(name, slots, extra, isControl, measured);
  return slots;
}

export function idleDevices(
  slots: Array<[string, Array<Step>]>,
): Array<string> {
  const idle = new Set(slots.map(([device]) => device));
  for (const [device, steps] of slots)
    if (steps.length > 0) idle.delete(device);
  return [...idle];
}

export function registerDevice(
  { udid, serial }: { udid: string | undefined; serial: string | undefined },
  env: NodeJS.ProcessEnv = process.env,
  adb = adbPath(),
): void {
  const devices = env.NATIVIUM_JOB_DEVICES;
  const cleanup = env.NATIVIUM_JOB_CLEANUP;
  if (devices != null && udid != null) appendFileSync(devices, `ios ${udid}\n`);
  if (devices != null && serial != null)
    appendFileSync(devices, `android ${serial}\n`);
  if (cleanup != null && udid != null)
    appendFileSync(
      cleanup,
      `xcrun simctl shutdown ${udid} >/dev/null 2>&1; if xcrun simctl list devices | grep -q '(${udid})'; then xcrun simctl delete ${udid}; fi\n`,
    );
  if (cleanup != null && serial != null)
    writeFileSync(
      cleanup,
      `${releaseLines(adb, serial)}${readFileSync(cleanup, "utf8")}`,
    );
}

function releaseLines(
  adb: string,
  serial: string,
  keep: Array<string> = [],
): string {
  const kept = keep.map((id) => ` | grep -vxF '${id}'`).join("");
  return `'${adb}' -s ${serial} shell pm list packages | tr -d '\\r' | sed -n 's/^package://p' | grep -E '^(dev\\.nativium|com\\.example)\\.'${kept} | while read -r id; do '${adb}' -s ${serial} uninstall "$id"; done\n'${adb}' -s ${serial} reverse --remove-all\n`;
}

export function releasePhone(
  name: string,
  serial: string,
  env: NodeJS.ProcessEnv = process.env,
  adb = adbPath(),
  keep = PHONE_KEEP,
): void {
  const cleanup = env.NATIVIUM_JOB_CLEANUP;
  if (cleanup == null || PHONES[name]?.platform !== "android") return;
  appendFileSync(cleanup, releaseLines(adb, serial, keep[name] ?? []));
}

export function holdBuildSlot(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
  home = os.homedir(),
): void {
  const slot = BUILD_SLOT[name];
  const cleanup = env.NATIVIUM_JOB_CLEANUP;
  if (slot == null || cleanup == null) return;
  env.NATIVIUM_SCHEDULER_DEVICES = name;
  env.ANDROID_ADB_SERVER_PORT = slot.adbPort;
  const local = localEmulator(name, home);
  if (local != null) appendFileSync(cleanup, `${local.stop}\n`);
}

class LeaseFailure extends Error {}

function isBlack(frame: Buffer): boolean {
  const pixels = frame.readUInt32LE(0) * frame.readUInt32LE(4);
  const start = frame.length - pixels * 4;
  for (let index = start; index < frame.length; index += 1)
    if ((index - start) % 4 !== 3 && frame[index] !== 0) return false;
  return true;
}

export function showPanel(
  name: string,
  serial: string,
  env: NodeJS.ProcessEnv = process.env,
  adb = adbPath(),
  pause = 1000,
): void {
  if (PHONES[name]?.isPanelOff !== true) return;
  const cleanup = env.NATIVIUM_JOB_CLEANUP;
  if (cleanup != null)
    appendFileSync(
      cleanup,
      `'${adb}' -s ${serial} shell cmd display power-off 0\n`,
    );
  if (!(env.NATIVIUM_SCHEDULER_PLANT ?? "").split(",").includes("panel-off"))
    execFileSync(adb, [
      "-s",
      serial,
      "shell",
      "cmd",
      "display",
      "power-reset",
      "0",
    ]);
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const frame = execFileSync(adb, ["-s", serial, "exec-out", "screencap"], {
      maxBuffer: 256 * 1024 * 1024,
    });
    if (!isBlack(frame)) return;
    if (attempt < 5)
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pause);
  }
  throw new LeaseFailure(
    `${name}'s screencap is black: its panel is still off, so nothing composes and every screenshot would be empty`,
  );
}

function useAndroidSdk(name: string): void {
  const sdk = androidHome();
  const missing = missingPackages(sdk);
  if (missing.length > 0)
    throw new InfraError(
      `${name}'s host lacks the pinned Android SDK packages ${missing.join(", ")} in ${sdk}; install them with node scripts/android-sdk.ts`,
    );
  process.env.ANDROID_HOME = sdk;
}

export function phoneEnv(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
): Record<string, string> | null {
  const file = env.NATIVIUM_JOB_DEVICES;
  if (file == null || !existsSync(file)) return null;
  const [, platform = "", id = ""] =
    /^(ios|android) (\S+)$/m.exec(readFileSync(file, "utf8")) ?? [];
  if (id === "") return null;
  return {
    SN_DEVICE: id,
    SN_PLATFORM: platform,
    SN_PHONE: id,
    ...(platform === "android" && { ANDROID_SERIAL: id }),
  };
}

export function targetEnv(
  platform: string,
  target: string,
): Record<string, string> {
  return {
    SN_TARGET: target,
    ...(platform === "ios"
      ? { NATIVIUM_IOS_SDK: target }
      : { ORG_GRADLE_PROJECT_nativiumAbis: target }),
  };
}

function useTarget(name: string, platform: string, target: string): void {
  Object.assign(process.env, targetEnv(platform, target));
  process.stdout.write(`device: ${name}'s apps are built for ${target} only\n`);
}

function phoneTarget(platform: string, id: string): string {
  return platform === "ios"
    ? "iphoneos"
    : execFileSync(
        adbPath(),
        ["-s", id, "shell", "getprop", "ro.product.cpu.abi"],
        { encoding: "utf8" },
      ).trim();
}

const EMULATOR_ABI = process.arch === "arm64" ? "arm64-v8a" : "x86_64";

async function leaseDevice(): Promise<string | undefined> {
  const names = (process.env.NATIVIUM_SCHEDULER_DEVICES ?? "")
    .split(" ")
    .filter((name) => name !== "");
  const [name] = names;
  if (name == null || names.length !== 1) return undefined;
  const phone = phoneEnv(name);
  if (phone != null) {
    if (phone.SN_PLATFORM === "android") {
      useAndroidSdk(name);
      releasePhone(name, phone.SN_PHONE ?? "");
      showPanel(name, phone.SN_PHONE ?? "");
      sizeAndroidBuild(name, 0);
    }
    const { SN_PLATFORM: platform = "", SN_PHONE: id = "" } = phone;
    useTarget(name, platform, phoneTarget(platform, id));
    Object.assign(process.env, phone);
    return name;
  }
  const device = resolveDevice(name);
  const isAndroid = device.platform === "android";
  const isBootFirst =
    androidPhases(process.env.NATIVIUM_SCHEDULER_PLANT)[0] === "boot";
  if (isAndroid) useAndroidSdk(name);
  useTarget(
    name,
    device.platform,
    isAndroid ? EMULATOR_ABI : "iphonesimulator",
  );
  if (isAndroid && !isBootFirst) buildAndroidApps(name, 0);
  const prepared = Date.now();
  const { udid, serial } = await prepare(device, name);
  process.stdout.write(
    `device: ${name} ${isAndroid ? "booted" : "cloned and booted"} in ${Math.round((Date.now() - prepared) / 1000)} s\n`,
  );
  if (BUILD_SLOT[name] == null) registerDevice({ udid, serial });
  if (isAndroid && isBootFirst)
    buildAndroidApps(name, emulatorFootprint(name, serial ?? ""));
  const found = await checkToolchain(name, device, udid);
  Object.assign(process.env, device.env, {
    SN_DEVICE: udid == null ? name : simulatorName(udid),
    ...(udid != null && { SN_SIMULATOR_UDID: udid }),
    ...(found != null && { SN_TOOLCHAIN: JSON.stringify(found) }),
  });
  return name;
}

export function devAppFolders(steps: Array<Step>): Array<string> {
  const apps = new Set(Object.values(APP_FOLDERS));
  const folders = steps.flatMap(({ suite, args }) => {
    const units = SUITES[suite]?.units ?? {};
    const named = args.filter((arg) => units[arg] != null);
    const globs =
      named.length > 0
        ? named.flatMap((unit) => units[unit]?.slice(0, 1) ?? [])
        : (SUITES[suite]?.reads.areas ?? [])
            .filter((area) => /^(?:apps|frameworks)\//.test(area))
            .map((area) => `${area}/**`);
    return globs
      .map((glob) => glob.replace(/\/\*\*$/, ""))
      .filter((folder) => apps.has(folder));
  });
  return ["", ...new Set(folders)];
}

function buildAndroidApps(name: string, emulator: number): void {
  sizeAndroidBuild(name, emulator);
  const steps = JSON.parse(process.env.SN_DEVICE_PLAN ?? "[]") as Array<Step>;
  for (const folder of devAppFolders(steps)) {
    process.stdout.write(
      `device: building the dev app${folder === "" ? "" : ` of ${folder}`} for ${EMULATOR_ABI} before ${name} boots\n`,
    );
    execFileSync(
      process.execPath,
      [
        "scripts/build-dev-android.ts",
        "--build-only",
        EMULATOR_ABI,
        path.join(root, folder),
      ],
      { cwd: root, stdio: ["ignore", "inherit", "inherit"] },
    );
    process.env.SN_DEV_ENGINE ??= path.join(
      root,
      ".nativium",
      "dev-android",
      "app",
      "src",
      "engine",
      "nativium-engine.hbc",
    );
  }
}

function sizeAndroidBuild(name: string, emulator: number): void {
  const grant = Number(process.env.NATIVIUM_JOB_MEMORY_MB ?? 0);
  if (grant <= 0) return;
  const build = androidBuild({
    grant,
    emulator,
    cpus: os.availableParallelism(),
  });
  Object.assign(process.env, gradleEnvironment(build));
  process.stdout.write(
    `device: ${name}'s Android build is sized from the job's ${grant} MB less the emulator's ${emulator} MB: Gradle -Xmx${build.gradle}m, Kotlin -Xmx${build.kotlin}m, ${build.workers} Gradle workers, and ${build.cargoJobs} cargo jobs, for an expected peak of ${build.peak} MB${build.peak > grant ? `, ${build.peak - grant} MB over the grant at the smallest heaps that complete a build` : ""}\n`,
  );
}

async function runLeased(
  isControl: boolean,
  command: Array<string>,
): Promise<number> {
  if (staleSources().length > 0)
    execFileSync(process.execPath, ["scripts/build-node.ts"], {
      cwd: root,
      stdio: ["ignore", "inherit", "inherit"],
    });
  let leased: string | undefined;
  try {
    leased = await leaseDevice();
  } catch (error) {
    if (error instanceof LeaseFailure) {
      process.stdout.write(`device: ${error.message}\n`);
      return 1;
    }
    if (!(error instanceof InfraError)) throw error;
    process.stdout.write(`InfraError: ${error.message}\n`);
    return EXIT.infra;
  }
  if (leased == null) {
    process.stderr.write(
      `device-run.ts --leased runs only inside a scheduler device job that leases one device, and NATIVIUM_SCHEDULER_DEVICES is "${process.env.NATIVIUM_SCHEDULER_DEVICES ?? ""}"; run suites with pnpm device\n`,
    );
    return 2;
  }
  const serial = process.env.ANDROID_SERIAL;
  try {
    if (hasUnreachedEnv()) return EXIT.fail;
    if (command.length === 0) return await runSteps(isControl);
    const [program = "", ...args] = command;
    const ran = spawnSync(program, args, { cwd: root, stdio: "inherit" });
    return ran.status ?? 1;
  } finally {
    if (serial != null) recordEmulatorPeak(leased, serial);
  }
}

export function plantedRepeat(
  outcome: Outcome,
  index: number,
  plant = process.env.NATIVIUM_DEVICE_PLANT,
): Outcome {
  if (plant !== "flaky-repeat" || index !== 1) return outcome;
  return {
    ...outcome,
    result: "fail",
    reason: "planted: the second run in the lease failed",
    planted: true,
  };
}

function hasUnreachedEnv(): boolean {
  const unreached = unreachedEnv(process.env);
  const problems = [
    ...(unreached.length > 0
      ? [
          `the suite's declared ${unreached.join(", ")} didn't reach the worker with the submitted value`,
        ]
      : []),
    ...missingPaths(process.env),
  ];
  for (const problem of problems) process.stdout.write(`device: ${problem}\n`);
  return problems.length > 0;
}

export function targetNote(target: string | undefined): string {
  return target == null ? "" : ` (built for ${target})`;
}

export function notRunNote(notRun: Record<string, number> = {}): string {
  const units = Object.entries(notRun).map(
    ([unit, steps]) => `${steps} in ${unit}`,
  );
  return units.length > 0 ? `, steps not run: ${units.join(", ")}` : "";
}

async function runSteps(isControl: boolean): Promise<number> {
  const outcomes: Array<Result> = [];
  const steps = JSON.parse(process.env.SN_DEVICE_PLAN ?? "[]") as Array<Step>;
  for (const [index, { suite: name, args }] of steps.entries()) {
    const udid = process.env.SN_SIMULATOR_UDID;
    if (udid != null && index > 0) bootSimulator(udid);
    const outcome = plantedRepeat(await runSuite(name, args, isControl), index);
    outcomes.push(outcome.result);
    process.stdout.write(
      `suite ${name}${isControl ? " --control" : ""}${args.length > 0 ? ` -- ${args.join(" ")}` : ""} on ${outcome.device}${targetNote(outcome.target)}: ${outcome.result === "pass" ? "ok" : outcome.result === "fail" ? "FAILED" : "INFRASTRUCTURE"} in ${outcome.seconds} s${notRunNote(outcome.notRun)}${outcome.reason == null ? "" : ` (${outcome.reason})`}\n${MARK}${JSON.stringify(outcome)}\n`,
    );
  }
  return EXIT[worst(outcomes)];
}

type Stopper = {
  stopped: () => NodeJS.Signals | undefined;
  track: (child: ChildProcess) => void;
};

export function stopper(): Stopper {
  const live = new Set<ChildProcess>();
  let received: NodeJS.Signals | undefined;
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.on(signal, () => {
      received ??= signal;
      for (const child of live) child.kill(signal);
    });
  return {
    stopped: () => received,
    track: (child) => {
      live.add(child);
      child.once("close", () => live.delete(child));
      if (received != null) child.kill(received);
    },
  };
}

export async function runChains<T>(
  chains: Array<Array<number>>,
  run: (index: number) => Promise<T>,
  stop: Stopper,
): Promise<Array<T>> {
  const finished: Array<T> = [];
  await Promise.all(
    chains.map(async (chain) => {
      for (const index of chain) {
        if (stop.stopped() != null) return;
        finished[index] = await run(index);
      }
    }),
  );
  return finished;
}

const AT_ONCE = { android: 1, ios: 2 };

export function refusedOnPhones(
  names: Array<string>,
  devices: Array<string>,
  suites: Record<string, Suite> = SUITES,
): Array<string> {
  return devices
    .filter(
      (device) =>
        PHONES[device] != null &&
        devices.every(
          (other) =>
            !(
              PHONES[other] == null && platformOf(other) === platformOf(device)
            ),
        ),
    )
    .flatMap((device) =>
      names
        .filter(
          (name) => !Object.values(suites[name]?.phones ?? {}).includes(device),
        )
        .map((name) => `${name} on ${device}`),
    );
}

function platformOf(device: string): Platform {
  return PHONES[device]?.platform ?? (ANDROID.test(device) ? "android" : "ios");
}
const scheduler =
  process.env.NATIVIUM_SCHEDULER_CLI ??
  path.join(
    os.homedir(),
    ".local/share/nativium/scheduler/scripts/scheduler/cli.ts",
  );

export function seriesCheckout(head: string): string {
  return `${path.basename(root)}-series-${head.slice(0, 12)}`;
}

function placeOf(device: string): Array<string> {
  return BUILD_SLOT[device] == null
    ? ["--device", device]
    : ["--dim", "role=build"];
}

function memoryOf(device: string, suites: Array<string>): number {
  const platform = platformOf(device);
  return (
    PHONES[device]?.memory ??
    Math.max(
      DEVICE_MEMORY[platform] ?? 0,
      ...suites.map((suite) => SUITES[suite]?.memory?.[platform] ?? 0),
    )
  );
}

function leasedFlags(device: string): Array<string> {
  return BUILD_SLOT[device] == null
    ? ["--leased"]
    : ["--leased", "--on", device];
}

export function jobCommand(
  device: string,
  steps: Array<Step>,
  isControl: boolean,
  {
    checkout,
    commit,
    plant = process.env.NATIVIUM_DEVICE_PLANT,
    env = process.env,
    limit = RUN_LIMITS.device,
  }: {
    checkout?: string | undefined;
    commit?: string;
    plant?: string | undefined;
    env?: NodeJS.ProcessEnv;
    limit?: number;
  } = {},
): Array<string> {
  const declared = forwardedEnv(steps, env);
  return [
    "run",
    "--class",
    "device",
    ...placeOf(device),
    ...(checkout == null ? ["--here"] : ["--checkout", checkout]),
    ...(commit == null ? [] : ["--commit", commit]),
    "--mem",
    String(
      memoryOf(
        device,
        steps.map(({ suite }) => suite),
      ),
    ),
    ...(isPlanted("device-default-limit") ? [] : ["--limit", String(limit)]),
    "--label",
    `${device} ${steps.map((step) => step.suite).join(" ")}${isControl ? " --control" : ""}`,
    "--env",
    `SN_DEVICE_PLAN=${JSON.stringify(steps)}`,
    ...(plant == null ? [] : ["--env", `NATIVIUM_DEVICE_PLANT=${plant}`]),
    ...Object.entries(declared).flatMap(([name, value]) => [
      "--env",
      `${name}=${value}`,
    ]),
    "--env",
    `SN_DEVICE_ENV=${JSON.stringify(declared)}`,
    "--",
    "node",
    "scripts/device-run.ts",
    ...leasedFlags(device),
    ...(isControl ? ["--control"] : []),
  ];
}

export function forwardedEnv(
  steps: Array<Step>,
  env: NodeJS.ProcessEnv,
): Record<string, string> {
  const pairs = steps.flatMap(({ suite }) => Object.entries(envOf(suite, env)));
  return Object.fromEntries(pairs.filter(([, value]) => value !== ""));
}

export function missingPaths(env: NodeJS.ProcessEnv): Array<string> {
  const steps = JSON.parse(env.SN_DEVICE_PLAN ?? "[]") as Array<Step>;
  return steps
    .flatMap(({ suite }) => SUITES[suite]?.paths ?? [])
    .filter((name) => env[name] != null && !existsSync(env[name]))
    .map(
      (name) =>
        `${name} is ${env[name] ?? ""}, which doesn't exist on this worker`,
    );
}

export function unreachedEnv(env: NodeJS.ProcessEnv): Array<string> {
  const expected = JSON.parse(env.SN_DEVICE_ENV ?? "{}") as Record<
    string,
    string
  >;
  return Object.entries(expected)
    .filter(([name, value]) => env[name] !== value)
    .map(([name]) => name);
}

export function leasedCommand(
  device: string,
  command: Array<string>,
): Array<string> {
  return [
    "run",
    "--class",
    "device",
    ...placeOf(device),
    "--here",
    "--mem",
    String(memoryOf(device, [])),
    "--limit",
    String(RUN_LIMITS.device),
    "--label",
    `${device} ${command.join(" ")}`,
    "--",
    "node",
    "scripts/device-run.ts",
    ...leasedFlags(device),
    "--",
    ...command,
  ];
}

async function runDevice(
  device: string,
  steps: Array<Step>,
  isControl: boolean,
  stop: Stopper,
  { checkout, commit }: { checkout: string | undefined; commit: string },
): Promise<Run> {
  const limit = limitOf(steps, platformOf(device), isControl, readRecords());
  process.stdout.write(
    `${device}: a scheduled run's limit is ${limit.seconds} s: ${limit.why}\n`,
  );
  const child = spawn(
    process.execPath,
    [
      scheduler,
      ...jobCommand(device, steps, isControl, {
        checkout,
        commit,
        limit: limit.seconds,
      }),
    ],
    { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
  );
  stop.track(child);
  let failure = "";
  const stopped = /^scheduler: job \d+ on \S+ timed out after/;
  child.stderr.on("data", (chunk: Uint8Array) => {
    process.stderr.write(chunk);
    failure = (failure + String(chunk)).slice(-16_384);
  });
  const outcomes: Array<Outcome> = [];
  let pending = "";
  child.stdout.on("data", (chunk: Uint8Array) => {
    pending += String(chunk);
    const lines = pending.split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines)
      if (line.startsWith(MARK))
        outcomes.push(JSON.parse(line.slice(MARK.length)) as Outcome);
      else {
        if (stopped.test(line)) failure = `${failure}${line}\n`.slice(-16_384);
        process.stdout.write(`${line}\n`);
      }
  });
  const code = await new Promise<number | null>((resolve) => {
    child.on("close", resolve);
  });
  return { outcomes, code, failure };
}

function keysOf(outcome: Outcome, tree: string): Record<string, string> {
  const listing = listTree(tree);
  const keys: Record<string, string> = {};
  const { suite, args, control, platform } = outcome;
  for (const unit of unitsOf(suite, args, control, platform))
    keys[unit] = keyOf({ ...outcome, unit }, listing);
  return keys;
}

export function unfinished(
  device: string,
  names: Array<string>,
  { outcomes, code, failure }: Run,
): Array<string> {
  if (isPlanted("unnamed-unfinished-suites")) return [];
  const missing = names.slice(outcomes.length);
  const why =
    /InfraError: (.*)/.exec(failure)?.[1] ??
    /scheduler: (job \d+ on \S+ timed out after \d+ s)/.exec(failure)?.[1] ??
    `the device job exited ${code}`;
  return missing.map(
    (name) => `suite ${name} on ${device}: INFRASTRUCTURE (no result: ${why})`,
  );
}

function record(
  device: string,
  names: Array<string>,
  run: Run,
  head: string,
): Result {
  const { outcomes } = run;
  const isUnfinished = outcomes.length < names.length;
  const result = worst([
    ...outcomes.map((outcome) => outcome.result),
    ...(isUnfinished ? ["infra" as const] : []),
  ]);
  const at = new Date().toISOString();
  for (const outcome of outcomes)
    if (outcome.tree != null && outcome.planted !== true)
      appendFileSync(
        results,
        `${JSON.stringify({ ...outcome, device, head, at, keys: keysOf(outcome, outcome.tree) })}\n`,
      );
  const trees = new Set(outcomes.map((outcome) => outcome.tree));
  const label = { pass: "ok", fail: "FAILED", infra: "INFRASTRUCTURE" }[result];
  for (const line of unfinished(device, names, run))
    process.stdout.write(`${line}\n`);
  const where =
    outcomes.length === 0
      ? ""
      : trees.has(null)
        ? "; the worktree changed during a suite, so that suite's result was not recorded"
        : ` on tree ${[...trees].map((tree) => String(tree).slice(0, 12)).join(", ")}`;
  process.stdout.write(`${device}: ${label}${where}\n`);
  return result;
}

export function seriesJobs(
  slots: Array<[string, Array<Step>]>,
  repeat: number,
  seconds: (device: string, step: Step) => number | null,
): Array<[string, Array<Step>, number]> {
  const jobs: Array<[string, Array<Step>, number]> = [];
  for (const [device, list] of slots)
    for (const step of list) {
      const measured = seconds(device, step);
      const each =
        measured == null
          ? 1
          : Math.max(1, Math.floor(RUN_LIMITS.device / 2 / measured));
      for (let done = 0; done < repeat; done += each) {
        const batch: Array<Step> = [];
        while (batch.length < Math.min(each, repeat - done)) batch.push(step);
        jobs.push([device, batch, 0]);
      }
    }
  return jobs;
}

function measuredSeconds(device: string, step: Step): number | null {
  const platform = platformOf(device);
  const passes = readRecords().filter(
    (entry) =>
      entry.suite === step.suite &&
      entry.platform === platform &&
      !entry.control &&
      entry.result === "pass" &&
      entry.args.join(" ") === step.args.join(" "),
  );
  const recent = passes.slice(-5).map((entry) => entry.seconds);
  return recent.length === 0 ? null : Math.max(...recent);
}

export function seriesSummary(
  outcomes: Array<Outcome>,
  rateOf: (outcome: Outcome, unit: string) => number | null = (outcome, unit) =>
    unstableRate(outcome.suite, outcome.platform, unit),
): Array<{
  line: string;
  isMixed: boolean;
  isStale: boolean;
  isSplit: boolean;
}> {
  const groups = new Map<string, Array<Outcome>>();
  for (const outcome of outcomes) {
    const key = `${outcome.suite}${outcome.args.length > 0 ? ` -- ${outcome.args.join(" ")}` : ""} on ${outcome.platform}`;
    groups.set(key, [...(groups.get(key) ?? []), outcome]);
  }
  return [...groups].map(([key, runs]) => {
    const passed = runs.filter((run) => run.result === "pass").length;
    const isMixed = passed > 0 && passed < runs.length;
    const failures = runs
      .filter((run) => run.result !== "pass")
      .map((run) => run.reason ?? run.result);
    const units = new Set(
      runs.flatMap((run) => Object.keys(run.unstable ?? {})),
    );
    const sightings: Array<string> = [];
    let isStale = false;
    for (const unit of units) {
      const judged = runs.filter((run) => run.unstable?.[unit] != null);
      const seen = judged.filter((run) => run.unstable?.[unit] === true);
      const [first] = judged;
      const rate = first == null ? null : rateOf(first, unit);
      const chance = rate == null ? 0 : (1 - rate) ** judged.length;
      const isGone = seen.length === 0 && chance < 0.05;
      isStale ||= isGone;
      sightings.push(
        isGone
          ? `stale unstable entry ${unit}: absent in all ${judged.length} runs, a ${chance.toFixed(3)} chance at its rate; delete it`
          : `unstable ${unit} seen in ${seen.length} of ${judged.length}`,
      );
    }
    const trees = [
      ...new Set(runs.map((run) => run.tree?.slice(0, 12) ?? "unknown")),
    ];
    const isSplit = trees.length > 1;
    if (isSplit)
      sightings.push(
        `ran on ${trees.length} trees (${trees.join(", ")}), so its runs aren't repeats of one tree`,
      );
    return {
      line: `series ${key}: ${passed} of ${runs.length} passed${isMixed ? ", nondeterministic" : ""}${failures.length > 0 ? ` (${failures.join("; ")})` : ""}${sightings.length > 0 ? `; ${sightings.join("; ")}` : ""}`,
      isMixed,
      isStale,
      isSplit,
    };
  });
}

export function chainsOf(
  jobs: Array<[string, Array<Step>, number]>,
  checkout?: string,
): Array<Array<number>> {
  const chains = new Map<string, Array<number>>();
  for (const [index, [device, , slot]] of jobs.entries()) {
    const isMac = platformOf(device) === "ios" || PHONES[device] != null;
    const key = `${checkout ?? slot} ${isMac}`;
    chains.set(key, [...(chains.get(key) ?? []), index]);
  }
  return [...chains.values()];
}

export function jobsOf(
  slots: Array<[string, Array<Step>]>,
): Array<[string, Array<Step>, number]> {
  const jobs: Array<[string, Array<Step>, number]> = [];
  for (const [device, list] of slots)
    for (const step of list) {
      const earlier = jobs.filter(([other]) => other === device).length;
      const atOnce = PHONES[device] == null ? AT_ONCE[platformOf(device)] : 1;
      jobs.push([device, [step], earlier % atOnce]);
    }
  return jobs;
}

async function runDevices(
  names: Array<string>,
  devices: Array<string>,
  extra: Array<string>,
  isControl: boolean,
  repeat: number,
): Promise<number> {
  const slots = plan(names, devices, extra, isControl);
  const idle = idleDevices(slots);
  if (idle.length > 0) {
    for (const device of idle)
      process.stderr.write(
        `${device}: INFRASTRUCTURE (nothing to run: ${names.join(", ")} has no part left for it, so a pass would say nothing about ${device}; leave it out of --on)\n`,
      );
    return 2;
  }
  const head = git(["rev-parse", "HEAD"]);
  const commit = snapshotCommit();
  process.stdout.write(
    `device: every job tests tree ${git(["show", "-s", "--format=%T", commit]).slice(0, 12)}, pinned as ${commit.slice(0, 12)}\n`,
  );
  const isSeries = repeat > 1;
  const steps = isSeries
    ? seriesJobs(slots, repeat, measuredSeconds)
    : jobsOf(slots);
  const checkout = isSeries ? seriesCheckout(head) : undefined;
  const stop = stopper();
  const finished = await runChains(
    chainsOf(steps, checkout),
    async (index) => {
      const [device = "", list = []] = steps[index] ?? [];
      return runDevice(device, list, isControl, stop, { checkout, commit });
    },
    stop,
  );
  mkdirSync(path.dirname(results), { recursive: true });
  const summary = finished.flatMap((run, index) => {
    const [device = "", list = []] = steps[index] ?? [];
    return record(
      device,
      list.map((step) => step.suite),
      run,
      head,
    );
  });
  const series = isSeries
    ? seriesSummary(finished.flatMap((run) => run.outcomes))
    : [];
  for (const { line } of series) process.stdout.write(`${line}\n`);
  const signal = stop.stopped();
  if (signal == null)
    return EXIT[
      worst([
        ...summary,
        ...series
          .filter((one) => one.isStale || one.isSplit)
          .map(() => "fail" as const),
      ])
    ];
  process.stdout.write(
    `device: stopped by ${signal}; ${steps.length - summary.length} of ${steps.length} jobs never started\n`,
  );
  return 128 + os.constants.signals[signal];
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const separator = argv.indexOf("--");
  const own = separator === -1 ? argv : argv.slice(0, separator);
  const extra = separator === -1 ? [] : argv.slice(separator + 1);
  const { values, positionals } = parseArgs({
    args: own,
    allowPositionals: true,
    options: {
      on: { type: "string", default: "sn-ios,sn-android" },
      leased: { type: "boolean", default: false },
      control: { type: "boolean", default: false },
      repeat: { type: "string", default: "1" },
    },
  });
  if (values.leased) {
    holdBuildSlot(values.on);
    process.exitCode = await runLeased(values.control, extra);
  } else if (positionals[0] === "run") {
    const ran = spawnSync(
      process.execPath,
      [scheduler, ...leasedCommand(values.on, extra)],
      { cwd: root, stdio: "inherit" },
    );
    process.exitCode = ran.status ?? 1;
  } else if (positionals[0] === "needs")
    process.exitCode = printNeeds(positionals[1] ?? "HEAD");
  else {
    const unknown = positionals.filter((name) => SUITES[name] == null);
    const devices = values.on.split(",").filter((device) => device !== "");
    if (positionals.length === 0 || unknown.length > 0) {
      process.stderr.write(
        `name suites to run (${unknown.length > 0 ? `unknown: ${unknown.join(", ")}; ` : ""}known: ${Object.keys(SUITES).join(", ")}), or needs [<revision>]\n`,
      );
      process.exitCode = 2;
    } else if (refusedOnPhones(positionals, values.on.split(",")).length > 0) {
      process.stderr.write(
        `a phone runs only the suites that name it, since it holds the owner's own apps: ${refusedOnPhones(positionals, values.on.split(",")).join(", ")}\n`,
      );
      process.exitCode = 2;
    } else if (unknownUnits(positionals, devices, extra).length > 0) {
      process.stderr.write(
        `${unknownUnits(positionals, devices, extra).join("\n")}\n`,
      );
      process.exitCode = 1;
    } else
      process.exitCode = await runDevices(
        positionals,
        devices,
        extra,
        values.control,
        Number(values.repeat),
      );
  }
}
