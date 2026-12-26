#!/usr/bin/env node
import type { TestModule, TestRunResult, TestSpecification } from "vitest/node";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { inspect } from "node:util";
import type { Outcome } from "./test-outcome.ts";
import type { Forbidden } from "./test-sandbox.ts";
import type { Kept, Named } from "./test-store.ts";
import type { Entry } from "./test-trace.ts";
import { diskFullMessage, fullPathIn, isDiskFull } from "./disk-full.ts";
import { isPlanted } from "./scheduler/plant.ts";
import { emptyRun, guardedOf, TEST_CACHE_RUN } from "./test-empty-run.ts";
import { restrictEnvironment } from "./test-environment.ts";
import { closeChannel, INNER, runInner, sendOutcome } from "./test-outcome.ts";
import {
  recordingRefusal,
  SHARED_STORE,
  silentRecording,
} from "./test-recording.ts";
import {
  COORDINATOR,
  FORBIDDEN,
  forbiddenOf,
  outputsOf,
  SANDBOX,
  sandboxed,
  SEALED,
} from "./test-sandbox.ts";
import {
  auditsOf,
  disagreementsOf,
  isInPart,
  isSchedulerTest,
  longestFirst,
  phasesOf,
  planLine,
  reasonsOf,
  recordUpkeep,
  report,
  shuffleOf,
  unrunOf,
  wall,
  writeLastRun,
} from "./test-schedule.ts";
import {
  fingerprints,
  GLOBAL,
  keep,
  markUsed,
  openStore,
  TOOLING,
  variablePrints,
} from "./test-store.ts";

type Recorded = {
  modules: Array<string>;
  config?: { deps: Array<number> };
  globalSetup?: { deps: Array<number> };
  files: Record<string, { deps: Array<number> }>;
};

const root = process.cwd();

const traces = path.join(root, ".nativium", "test-cache", "trace");
const storeRoot = process.env.NATIVIUM_TEST_STORE ?? SHARED_STORE;

function createStore(): void {
  try {
    mkdirSync(storeRoot, { recursive: true });
  } catch (error) {
    const named =
      process.env.NATIVIUM_TEST_STORE == null
        ? ""
        : " that NATIVIUM_TEST_STORE names";
    process.stdout.write(
      `infrastructure failure: ${os.hostname()} can't create ${storeRoot}, the test-results store${named} (${(error as NodeJS.ErrnoException).code ?? String(error)})\n`,
    );
    process.exit(75);
  }
}

function forbiddenNow(): Forbidden {
  const folders = process.env[FORBIDDEN];
  const port = process.env[COORDINATOR];
  return folders == null
    ? forbiddenOf(os.homedir())
    : {
        folders: folders.split(path.delimiter).filter(Boolean),
        port: port == null ? null : Number(port),
      };
}

function record(outcome: Outcome): { count: number; fullPath: string | null } {
  let count = 0;
  try {
    for (const kept of outcome.kept) {
      keep(storeRoot, kept);
      count++;
    }
    for (const used of outcome.used) markUsed(storeRoot, used);
    recordUpkeep({ store: storeRoot, ...outcome.upkeep });
  } catch (error) {
    if (!isDiskFull(error)) throw error;
    return { count, fullPath: error.path ?? storeRoot };
  }
  return { count, fullPath: outcome.fullPath };
}

function summarize(
  { recording, unread, summary, lines }: Outcome,
  count: number,
): string {
  const { refusal } = recording;
  const silence = silentRecording({ ...recording, recorded: count });
  const notes: Array<string> = [];
  if (silence != null) notes.push(`recorded nothing inside a job: ${silence}`);
  else if (refusal != null) notes.push(`recording nothing: ${refusal}`);
  for (const reason of unread)
    notes.push(
      `recorded no file that depends on a version it can't read: ${reason}`,
    );
  return `${notes.map((note) => `test cache: ${note}\n`).join("")}${report({ ...summary, count })}${lines}`;
}

async function runOutside(): Promise<number> {
  createStore();
  const sealed = isPlanted("unsealed-store") ? null : realpathSync(storeRoot);
  const writable = outputsOf(root);
  const forbidden = forbiddenNow();
  const inner = [...process.execArgv, ...process.argv.slice(1)];
  const { command, args } =
    process.env[SANDBOX] == null
      ? sandboxed(writable, forbidden, sealed, process.execPath, inner)
      : { command: process.execPath, args: inner };
  let ended: Awaited<ReturnType<typeof runInner>>;
  try {
    ended = await runInner(
      command,
      args,
      {
        ...process.env,
        [INNER]: JSON.stringify({
          NATIVIUM_TEST_OUTPUTS: writable.join(path.delimiter),
          ...(sealed != null && { [SEALED]: sealed }),
        }),
        [FORBIDDEN]: forbidden.folders.join(path.delimiter),
        [COORDINATOR]:
          forbidden.port == null ? undefined : String(forbidden.port),
        [SANDBOX]: "1",
      },
      storeRoot,
    );
  } catch (error) {
    process.stdout.write(
      `infrastructure failure: ${os.hostname()} can't start ${command} to sandbox the tests (${String(error)})\n`,
    );
    return 75;
  }
  const { code, outcome } = ended;
  if (outcome != null && "refused" in outcome) {
    process.stdout.write(`test cache: recording nothing: ${outcome.refused}\n`);
    return code;
  }
  if (outcome == null) {
    process.stdout.write(
      `test cache: recorded nothing: the process that ran the tests ended with ${code} and handed over no complete result that says so\n`,
    );
    return code === 0 && !isPlanted("pass-without-outcome") ? 75 : code;
  }
  const { count, fullPath } = record(outcome);
  process.stdout.write(summarize(outcome, count));
  if (fullPath == null) return code;
  process.stdout.write(`${diskFullMessage(fullPath)}\n`);
  return 75;
}

const isPlan = process.env.NATIVIUM_TEST_PLAN != null;
const handed = process.env[INNER];
Reflect.deleteProperty(process.env, INNER);
if (!isPlan && handed == null) process.exit(await runOutside());
Object.assign(process.env, JSON.parse(handed ?? "{}"));

const { BaseSequencer, createVitest } = await import("vitest/node");
const { releaseTooling } = await import("#cli-test/frameworks/release");
const PROVIDED: Record<string, (() => string) | null> = {
  chromium: null,
  chromiumLauncher: null,
  phone: null,
  releaseTooling: () => JSON.stringify(releaseTooling()),
};
const refusal = isPlan
  ? null
  : recordingRefusal(process.env, import.meta.dirname);
const isJob = process.env.NATIVIUM_JOB_ENV != null;
const store = openStore(storeRoot, fingerprints(root, PROVIDED), () =>
  variablePrints(root),
);
const byName = (left: string, right: string) => left.localeCompare(right);

function relative(file: string): string | undefined {
  if (file.includes("\0")) return undefined;
  const name = path.relative(root, file.split("?", 1)[0] ?? file);
  return name.startsWith("..") || path.isAbsolute(name) ? undefined : name;
}

function readTraces(): Map<string, Array<Entry>> {
  const entries = new Map<string, Array<Entry>>();
  for (const name of readdirSync(traces)) {
    const lines = readFileSync(path.join(traces, name), "utf8").split("\n");
    for (const line of lines) {
      if (line === "") continue;
      const { file, ...entry } = JSON.parse(line) as Entry & { file: string };
      entries.set(file, [...(entries.get(file) ?? []), entry]);
    }
  }
  return entries;
}

function ignored(paths: Array<string>): Array<string> {
  if (paths.length === 0) return [];
  let output: string;
  try {
    output = execFileSync("git", ["check-ignore", "--no-index", "--stdin"], {
      cwd: root,
      input: paths.join("\n"),
      encoding: "utf8",
    });
  } catch (error) {
    output = String((error as { stdout?: unknown }).stdout ?? "");
  }
  return output.split("\n").filter((line) => line !== "");
}

function moduleKeys(project: Recorded, indexes: Array<number>): Array<string> {
  const keys: Array<string> = [];
  for (const index of indexes) {
    const module = project.modules[index];
    const name =
      module == null ? undefined : relative(path.resolve(root, module));
    if (name != null) keys.push(`read:${name}`);
  }
  return keys;
}

function readModules(cacheDir: string): {
  global: Array<string>;
  files: Map<string, Array<string>>;
} {
  const files = new Map<string, Array<string>>();
  const source = path.join(cacheDir, "dependencies.json");
  if (!existsSync(source)) return { global: [], files };
  const { version, projects } = JSON.parse(readFileSync(source, "utf8")) as {
    version: number;
    projects: Record<string, Recorded>;
  };
  if (version !== 2) return { global: [], files };
  const global = new Set<string>();
  for (const project of Object.values(projects)) {
    const shared = [
      ...(project.config?.deps ?? []),
      ...(project.globalSetup?.deps ?? []),
    ];
    for (const key of moduleKeys(project, shared)) global.add(key);
    for (const [file, record] of Object.entries(project.files))
      files.set(file, moduleKeys(project, record.deps));
  }
  return { global: [...global], files };
}

function configFiles(): Array<string> {
  return execFileSync(
    "git",
    ["ls-files", "--", "*package.json", "*tsconfig*.json"],
    { cwd: root, encoding: "utf8" },
  )
    .split("\n")
    .filter((line) => line !== "")
    .map((line) =>
      line.endsWith("package.json") ? `manifest:${line}` : `read:${line}`,
    );
}

function inputsOf(
  file: string,
  modules: Array<string>,
  entries: Array<Entry>,
  isOutput: (name: string) => boolean,
): Array<string> | undefined {
  if (entries.every((entry) => entry.kind !== "begin")) return undefined;
  const isTooling = isSchedulerTest(file);
  const keys = new Set(modules.filter((key) => !isOutput(key.slice(5))));
  for (const entry of entries) {
    if (entry.kind === "opaque") {
      if (!isTooling) return undefined;
      keys.add(TOOLING);
    } else if (entry.kind === "provide") {
      if (PROVIDED[entry.key] !== null) keys.add(`provide:${entry.key}`);
    } else if (
      (entry.kind === "read" || entry.kind === "tree") &&
      !isOutput(entry.path)
    )
      keys.add(`${entry.kind}:${entry.path}`);
  }
  return [...keys].toSorted(byName);
}

rmSync(traces, { recursive: true, force: true });
mkdirSync(traces, { recursive: true });
rmSync(path.join(root, ".nativium", "test-cache", "reads.json"), {
  force: true,
});
const pnpmBin =
  process.env.npm_execpath == null
    ? undefined
    : path.dirname(process.env.npm_execpath);
const shuffle = shuffleOf(process.env.NATIVIUM_TEST_SHUFFLE);
const isVitestOrder = isPlanted("vitest-order");
const isAnyPool = isPlanted("any-pool");
const isBeside = isPlanted("scheduler-tests-beside");
const isLastPassOnly = isPlanted("last-pass-only");
const times = new Map<string, number>();
const fileOf = (specification: TestSpecification) =>
  relative(specification.moduleId) ?? specification.moduleId;

class LongestFirst extends BaseSequencer {
  override async sort(
    files: Array<TestSpecification>,
  ): Promise<Array<TestSpecification>> {
    const sorted = await super.sort(files);
    return isVitestOrder
      ? sorted
      : longestFirst(sorted, (file) => times.get(fileOf(file)));
  }
}
restrictEnvironment(root);
process.env.PATH = (process.env.PATH ?? "")
  .split(path.delimiter)
  .filter(
    (entry) =>
      entry !== pnpmBin &&
      !entry.endsWith(`${path.sep}node_modules${path.sep}.bin`),
  )
  .join(path.delimiter);
const preload = `--import=${pathToFileURL(path.join(import.meta.dirname, "test-trace.ts")).href}`;
process.env.NODE_OPTIONS =
  `${process.env.NODE_OPTIONS ?? ""} ${preload}`.trim();
process.env.NATIVIUM_TEST_TRACE = traces;
process.env.NATIVIUM_TEST_ROOT = root;

process.env[TEST_CACHE_RUN] = "1";
const vitest = await createVitest({
  watch: false,
  experimental: { recordDependencies: true },
  sequence:
    shuffle == null
      ? { sequencer: LongestFirst }
      : {
          shuffle: shuffle.files ? { files: true, tests: false } : true,
          seed: shuffle.seed,
        },
});
await vitest.standalone();
const unforked = vitest.projects
  .map(({ name, config }) => ({
    name: name === "" ? "the root project" : `the project ${name}`,
    pool: config.browser.enabled ? "browser" : config.pool,
  }))
  .filter(({ pool }) => pool !== "forks");
const poolRefusal =
  isAnyPool || unforked.length === 0
    ? null
    : `${unforked.map(({ name, pool }) => `${name} runs its tests in the ${pool} pool`).join(", ")}, and only the forks pool keeps the result pipe away from tests`;
const isChannelOpen = !isPlan && poolRefusal == null;
if (!isPlan && poolRefusal != null) {
  sendOutcome({ refused: poolRefusal });
  closeChannel();
}
const part = process.env.NATIVIUM_FAST_PART;
const named = process.argv.slice(2);
const globbed = await vitest.globTestSpecifications(named);
const specifications = globbed.filter((specification) =>
  isInPart(fileOf(specification), part),
);
const unselected: Array<string> = [];
for (const filter of named) {
  const matched = await vitest.globTestSpecifications([filter]);
  if (matched.length === 0) unselected.push(`${filter}: selects no test file`);
  else if (
    matched.every((specification) => !isInPart(fileOf(specification), part))
  )
    unselected.push(
      `${filter}: selects only ${matched.map((specification) => fileOf(specification)).join(", ")}, which the ${part} part leaves to the ${part === "mac" ? "linux" : "mac"} part`,
    );
}
if (unselected.length > 0) {
  for (const line of unselected) process.stdout.write(`${line}\n`);
  process.stdout.write(
    "test cache: a named file that selects nothing would pass without running a test, so this run fails\n",
  );
  process.exit(1);
}
const hits = new Map<string, number>();
const used: Array<Named> = [];
const tooling = new Set<string>();
const reads = new Map<string, Array<string>>();
const readsOf = (keys: Array<string>) =>
  keys.filter((key) => key.startsWith("read:")).map((key) => key.slice(5));
const expected = new Map<string, number>();
const reasons = new Map<string, number>();
for (const specification of specifications) {
  const file = fileOf(specification);
  const { hit, ms, misses } = store.find(file);
  const known = wall(storeRoot, file) ?? ms;
  if (known != null) times.set(file, known);
  if (hit != null) {
    hits.set(file, hit.ms);
    used.push({ file, name: hit.name });
    if (hit.keys.includes(TOOLING)) tooling.add(file);
    else reads.set(file, readsOf(hit.keys));
    continue;
  }
  expected.set(file, known ?? 5000);
  for (const reason of reasonsOf(misses, ms))
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
}
if (isPlan) {
  const share = Number(process.env.NATIVIUM_TEST_AUDIT ?? 0);
  const planned = [...expected.values()];
  if (share > 0)
    for (const [file, ms] of hits)
      planned.push(Math.min(1, share) * (times.get(file) ?? ms));
  process.stdout.write(planLine(planned));
  process.exit(0);
}
const audited = auditsOf(storeRoot, hits, [...expected.values()], tooling);
const selected = specifications.filter((specification) => {
  const file = fileOf(specification);
  return !hits.has(file) || audited.has(file);
});
writeLastRun(
  root,
  selected.map((specification) => fileOf(specification)),
  audited,
);
const result: TestRunResult = { testModules: [], unhandledErrors: [] };
for (const { items, workers } of phasesOf(
  selected,
  fileOf,
  vitest.config.maxWorkers,
  isBeside,
)) {
  for (const { config } of vitest.projects) config.maxWorkers = workers;
  const { testModules, unhandledErrors } =
    await vitest.runTestSpecifications(items);
  result.testModules = isLastPassOnly
    ? testModules.filter(({ moduleId }) =>
        items.some((item) => item.moduleId === moduleId),
      )
    : testModules;
  result.unhandledErrors.push(...unhandledErrors);
}
const passed = new Map<string, number>();
const walls = new Map<string, number>();
const failed = new Set<string>();
const modules = new Map<string, TestModule>();
const skipped: Array<string> = [];
for (const testModule of result.testModules) {
  const file = relative(testModule.moduleId) ?? testModule.moduleId;
  const state = testModule.state();
  modules.set(file, testModule);
  const diagnostic = testModule.diagnostic();
  walls.set(
    file,
    diagnostic.environmentSetupDuration +
      diagnostic.prepareDuration +
      diagnostic.collectDuration +
      diagnostic.setupDuration +
      diagnostic.duration,
  );
  if (state === "passed")
    passed.set(file, Math.round(testModule.diagnostic().duration));
  else if (state === "skipped") skipped.push(file);
  else failed.add(file);
}
const recorded = readModules(vitest.viteConfig.cacheDir);
await vitest.close();

const traced = readTraces();
const denials: Array<string> = [];
for (const [file, entries] of traced) {
  const denied = new Set<string>();
  const refused = new Set<string>();
  for (const entry of entries)
    if (entry.kind === "denied") denied.add(entry.path);
    else if (entry.kind === "refused") refused.add(entry.reason);
  if (denied.size > 0)
    denials.push(
      `${file} wrote ${[...denied].toSorted(byName).join(", ")}, outside the outputs declared in tools/test-outputs.json, so the sandbox denied it: write under a temporary folder, or declare the folder if the test must keep what it writes`,
    );
  for (const reason of refused) denials.push(`${file} ${reason}`);
  if (denied.size === 0 && refused.size === 0) continue;
  passed.delete(file);
  failed.add(file);
}
for (const file of failed) {
  const testModule = modules.get(file);
  if (testModule == null) continue;
  const errors = [
    ...testModule.errors(),
    ...[...testModule.children.allTests("failed")].flatMap(
      (test) => test.result().errors ?? [],
    ),
  ];
  if (
    errors.some((error) =>
      `${error.message}${error.stack ?? ""}`.includes(
        "sandbox_apply: Operation not permitted",
      ),
    )
  )
    denials.push(
      `${file} started a tool that sandboxes itself, which can't run nested inside the test sandbox: pass -IDEPackageSupportDisableManifestSandbox=YES to xcodebuild, or --disable-sandbox to swift package, build, or test`,
    );
}
const writes = new Set<string>();
for (const entries of traced.values())
  for (const entry of entries)
    if (entry.kind === "write") writes.add(entry.path);
const outputs = ignored([...writes].filter((name) => !path.isAbsolute(name)));
const isOutput = (name: string) =>
  name.startsWith(`.nativium${path.sep}test-cache`) ||
  (path.isAbsolute(name) &&
    [...writes].some(
      (output) =>
        path.isAbsolute(output) &&
        (name === output ||
          name.startsWith(`${output}${path.sep}`) ||
          output.startsWith(`${name}${path.sep}`)),
    )) ||
  outputs.some(
    (output) => name === output || name.startsWith(`${output}${path.sep}`),
  );

const kept: Array<Kept> = [];
let recordable = 0;
if (recorded.global.length > 0) {
  const toolchain = [...GLOBAL, ...configFiles()];
  const global = [...toolchain, ...recorded.global];
  for (const [file, ms] of passed) {
    const modules = recorded.files.get(file);
    const keys =
      modules == null
        ? undefined
        : inputsOf(file, modules, traced.get(file) ?? [], isOutput);
    if (keys == null) continue;
    const isTooling = keys.includes(TOOLING);
    if (!isTooling) reads.set(file, readsOf([...global, ...keys]));
    if (result.unhandledErrors.length > 0) continue;
    recordable++;
    const entry =
      refusal == null && poolRefusal == null
        ? store.entryOf(
            file,
            [...(isTooling ? toolchain : global), ...keys],
            ms,
          )
        : null;
    if (entry != null) kept.push(entry);
  }
}
const at = new Date().toISOString();
const disagreements = disagreementsOf(root, at, audited, failed, modules);
const reused = hits.size - audited.size;
const unrun = unrunOf(skipped, part);
writeFileSync(
  path.join(root, ".nativium", "test-cache", "reads.json"),
  JSON.stringify(Object.fromEntries(reads)),
);
let fullPath: string | null = null;
for (const error of result.unhandledErrors)
  fullPath ??= fullPathIn(
    error instanceof Error
      ? `${error.message}\n${error.stack ?? ""}`
      : inspect(error),
  );
const guarded =
  passed.size === 0 && failed.size === 0 ? guardedOf(skipped) : [];
const isEmpty = guarded.length > 0;
const isRed =
  failed.size > 0 ||
  unrun.length > 0 ||
  isEmpty ||
  result.unhandledErrors.length > 0;
const code = fullPath != null ? 75 : isRed ? 1 : 0;
const outcome: Outcome = {
  code,
  fullPath,
  kept,
  used,
  unread: store.unread,
  upkeep: { root, at, walls, audited, disagreements, reused },
  recording: {
    isJob,
    passes: passed.size,
    recordable,
    refusal,
    unhandled: result.unhandledErrors.length,
  },
  summary: {
    reused,
    audited: audited.size,
    disagreements: [...disagreements.keys()],
    total: specifications.length,
    passed,
    reasons,
    unrun,
    part,
    shuffle,
  },
  lines: `${denials.map((line) => `${line}\n`).join("")}${isEmpty ? emptyRun(root, guarded) : ""}`,
};
if (isChannelOpen) sendOutcome(outcome);
else
  process.stdout.write(
    `${report({ ...outcome.summary, count: 0 })}${outcome.lines}`,
  );
process.exit(code);
