import type { ChildProcess } from "node:child_process";
import { execFileSync, spawn } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { Listing } from "./device-keys.ts";
import { staleSources } from "./binding.ts";
import {
  envOf,
  keyOf,
  listTree,
  suiteEnvironment,
  undeclared,
  unitsOf,
} from "./device-keys.ts";
import { SUITES } from "./device-suites.ts";
import {
  allExpectations,
  EXPECTATIONS,
  unstableEntries,
} from "./expectations.ts";
import { isPlanted, LIMIT_CEILINGS, RUN_LIMITS } from "./scheduler/shared.ts";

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
  env: Record<string, string>;
  tree: string | null;
  reason?: string;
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
export const EXIT: Record<Result, number> = { pass: 0, fail: 1, infra: 75 };

function git(args: Array<string>, env: NodeJS.ProcessEnv = process.env) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", env }).trim();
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
): { result: Result; reason?: string } {
  const infra = [...output.matchAll(/InfraError: (.*)/g)].at(-1)?.[1];
  if (status !== 0 && infra != null) return { result: "infra", reason: infra };
  if (status == null)
    return { result: "infra", reason: "the suite was stopped by a signal" };
  if (!isControl) return { result: status === 0 ? "pass" : "fail" };
  const detected = /^control detected: (.*)$/m.exec(output)?.[1];
  return detected == null
    ? { result: "fail", reason: "the planted fault went unnoticed" }
    : { result: "pass", reason: detected };
}

export async function runSuite(
  name: string,
  extra: Array<string>,
  isControl: boolean,
  script = path.join(root, SUITES[name]?.script ?? ""),
): Promise<Outcome> {
  const platform: Platform =
    process.env.SN_SIMULATOR_UDID == null ? "android" : "ios";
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
  const overdue = setTimeout(() => {
    output += `\nInfraError: ${name} ran over ${minutes} minutes and was stopped\n`;
    for (const signal of ["SIGTERM", "SIGKILL"] as const)
      setTimeout(
        () => {
          try {
            process.kill(-(child.pid ?? 0), signal);
          } catch {}
        },
        signal === "SIGTERM" ? 0 : 30_000,
      ).unref();
  }, minutes * 60_000);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.once(signal, () => {
      try {
        process.kill(-(child.pid ?? 0), signal);
      } catch {}
    });
  const status = await new Promise<number | null>((resolve) => {
    child.on("close", (code) => resolve(code));
  });
  clearTimeout(overdue);
  const outside = undeclared(name, unitsOf(name, extra, isControl), traces);
  rmSync(traces, { recursive: true, force: true });
  if (outside.length > 0) {
    const line = `undeclared reads: ${outside.join(", ")}`;
    process.stdout.write(`${line}\n`);
    output += `\n${line}\n`;
  }
  const judged = classify(status, output, isControl);
  return {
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
        const units = unitsOf(name, [], isControl);
        const missing =
          toolchain == null
            ? units
            : units.filter((unit) => {
                const key = keyOf(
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
                return records.every(
                  (record) =>
                    !(record.result === "pass" && record.keys?.[unit] === key),
                );
              });
        rows.push({
          suite: name,
          platform,
          control: isControl,
          missing: missing.filter((unit) => unit !== "*"),
          met: missing.length === 0,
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
  const all = Object.keys(SUITES[suite]?.units ?? {}).length;
  const isPart = missing.length > 0 && missing.length < all;
  const on = !isPart && all > 0 ? SHARDS[platform] : `sn-${platform}`;
  const only = isPart ? ` -- ${missing.join(" ")}` : "";
  const about =
    took == null || isPart ? "" : `, about ${Math.ceil(took / 60)} min`;
  return `pnpm device ${suite}${control ? " --control" : ""} --on ${on}${only}${about}`;
}

function printNeeds(revision: string): number {
  const tree = git(["show", "-s", "--format=%T", revision]);
  const records = readRecords();
  const rows = needs(listTree(tree), records, process.env);
  process.stdout.write(
    `device suites for ${git(["rev-parse", "--short", revision])} (tree ${tree.slice(0, 12)}): ${rows.filter((row) => row.met).length} of ${rows.length} have a pass at their key\n`,
  );
  for (const row of rows)
    process.stdout.write(
      `${row.met ? "ok" : "MISSING"} ${row.suite}${row.control ? " --control" : ""} on ${row.platform}${row.met ? "" : `: ${command(row, records)}`}\n`,
    );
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

function shardsFor(
  name: string,
  count: number,
  extra: Array<string>,
  isControl: boolean,
): Array<Array<string>> | null {
  const units = SUITES[name]?.units;
  if (isControl || units == null || count < 2) return null;
  return shard(extra.length > 0 ? extra : Object.keys(units), units, count);
}

function place(
  name: string,
  slots: Array<[string, Array<Step>]>,
  extra: Array<string>,
  isControl: boolean,
): void {
  const platforms = SUITES[name]?.platforms ?? [];
  for (const platform of platforms) {
    const group = slots.filter(([device]) =>
      device.startsWith(`sn-${platform}`),
    );
    const shards = shardsFor(name, group.length, extra, isControl);
    if (shards == null) {
      group[0]?.[1].push({ suite: name, args: extra });
      continue;
    }
    for (const [index, [, list]] of group.entries()) {
      const args = shards[index] ?? [];
      if (args.length > 0) list.push({ suite: name, args });
    }
  }
}

export function plan(
  names: Array<string>,
  devices: Array<string>,
  extra: Array<string>,
  isControl: boolean,
): Array<[string, Array<Step>]> {
  const slots = devices.map((device): [string, Array<Step>] => [device, []]);
  for (const name of names) place(name, slots, extra, isControl);
  return slots;
}

async function runLeased(isControl: boolean): Promise<number> {
  if (staleSources().length > 0)
    execFileSync(process.execPath, ["scripts/build-node.ts"], {
      cwd: root,
      stdio: ["ignore", "inherit", "inherit"],
    });
  const outcomes: Array<Result> = [];
  const steps = JSON.parse(process.env.SN_DEVICE_PLAN ?? "[]") as Array<Step>;
  for (const { suite: name, args } of steps) {
    const outcome = await runSuite(name, args, isControl);
    outcomes.push(outcome.result);
    process.stdout.write(
      `suite ${name}${isControl ? " --control" : ""}${args.length > 0 ? ` -- ${args.join(" ")}` : ""} on ${outcome.device}: ${outcome.result === "pass" ? "ok" : outcome.result === "fail" ? "FAILED" : "INFRASTRUCTURE"} in ${outcome.seconds} s${outcome.reason == null ? "" : ` (${outcome.reason})`}\n${MARK}${JSON.stringify(outcome)}\n`,
    );
  }
  return EXIT[worst(outcomes)];
}

export function forwardSignals(children: Array<ChildProcess>): void {
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.once(signal, () => {
      for (const child of children) child.kill(signal);
    });
}

async function runDevice(
  device: string,
  steps: Array<Step>,
  slot: number,
  isControl: boolean,
): Promise<Run> {
  let minutes = 15;
  for (const { suite } of steps) minutes += SUITES[suite]?.minutes ?? 0;
  const limit = limitOf(
    steps,
    ANDROID.test(device) ? "android" : "ios",
    isControl,
    readRecords(),
  );
  process.stdout.write(
    `${device}: a scheduled run's limit is ${limit.seconds} s: ${limit.why}\n`,
  );
  const child = spawn(
    process.execPath,
    [
      path.join(root, "scripts/heavy.ts"),
      `--device=${device}`,
      "node",
      "scripts/device-run.ts",
      "--leased",
      ...(isControl ? ["--control"] : []),
    ],
    {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        SN_HEAVY_RUN_SECONDS: String(minutes * 60),
        SN_DEVICE_LIMIT: String(limit.seconds),
        SN_DEVICE_PLAN: JSON.stringify(steps),
        SN_SLOT: String(slot),
      },
    },
  );
  forwardSignals([child]);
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
  for (const unit of unitsOf(outcome.suite, outcome.args, outcome.control))
    keys[unit] = keyOf({ ...outcome, unit }, listing);
  return keys;
}

export function unfinished(
  device: string,
  names: Array<string>,
  { outcomes, code, failure }: Run,
): Array<string> {
  if (isPlanted("unnamed-unfinished-suites")) return [];
  const missing = names.filter((name) =>
    outcomes.every((outcome) => outcome.suite !== name),
  );
  const why =
    /InfraError: (.*)/.exec(failure)?.[1] ??
    /scheduler: (job \d+ on \S+ timed out after \d+ s)/.exec(failure)?.[1] ??
    `heavy.ts exited ${code}`;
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
  const isUnfinished = names.some((name) =>
    outcomes.every((outcome) => outcome.suite !== name),
  );
  const result = worst([
    ...outcomes.map((outcome) => outcome.result),
    ...(isUnfinished ? ["infra" as const] : []),
  ]);
  const at = new Date().toISOString();
  for (const outcome of outcomes)
    if (outcome.tree != null)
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

async function runDevices(
  names: Array<string>,
  devices: Array<string>,
  extra: Array<string>,
  isControl: boolean,
): Promise<number> {
  const head = git(["rev-parse", "HEAD"]);
  const slots = plan(names, devices, extra, isControl);
  const steps = slots
    .map(([device, list], index): [string, Array<Step>, number] => [
      device,
      list,
      slots.slice(0, index).filter(([other]) => other === device).length,
    ])
    .filter(([, list]) => list.length > 0);
  const finished = await Promise.all(
    steps.map(async ([device, list, slot]) =>
      runDevice(device, list, slot, isControl),
    ),
  );
  mkdirSync(path.dirname(results), { recursive: true });
  const summary = finished.map((run, index) => {
    const [device = "", list = []] = steps[index] ?? [];
    return record(
      device,
      list.map((step) => step.suite),
      run,
      head,
    );
  });
  return EXIT[worst(summary)];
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
    },
  });
  if (values.leased) process.exitCode = await runLeased(values.control);
  else if (positionals[0] === "needs")
    process.exitCode = printNeeds(positionals[1] ?? "HEAD");
  else {
    const unknown = positionals.filter((name) => SUITES[name] == null);
    if (positionals.length === 0 || unknown.length > 0) {
      process.stderr.write(
        `name suites to run (${unknown.length > 0 ? `unknown: ${unknown.join(", ")}; ` : ""}known: ${Object.keys(SUITES).join(", ")}), or needs [<revision>]\n`,
      );
      process.exitCode = 2;
    } else
      process.exitCode = await runDevices(
        positionals,
        values.on.split(",").filter((device) => device !== ""),
        extra,
        values.control,
      );
  }
}
