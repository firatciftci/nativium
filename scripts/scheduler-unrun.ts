import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { isInPart } from "./test-schedule.ts";

const MODES = ["infrastructure", "exit-0"];
const PARTS: Array<Part> = ["linux", "mac"];
const HERE: Part = process.platform === "darwin" ? "mac" : "linux";
const RECORD = "scripts/scheduler-unrun.json";
const SETUP = "scheduler-fixture.ts";
const PASSED = "unrun passed ";
const AT_ONCE = HERE === "mac" ? 2 : 8;
const TESTS_PER_PASS = 4;
const root = path.join(import.meta.dirname, "..");

type Part = "linux" | "mac";
type Digest = { test: string; fixture: string };
type Recorded = {
  startsNoJob: Record<string, string>;
  skipped: Record<string, { on: Part; reason: string; coveredOn?: Part }>;
  files: Record<Part, Record<string, Digest>>;
};
type Result = {
  status: string;
  message: string;
  arms: Map<number, string>;
  planted: Set<number>;
  jobs: Map<number, number>;
};

export function recorded(): Recorded {
  return JSON.parse(readFileSync(path.join(root, RECORD), "utf8")) as Recorded;
}

export function source(name: string): string {
  return readFileSync(path.join(root, "scripts", name), "utf8");
}

function schedulerCode(): Array<string> {
  return readdirSync(path.join(root, "scripts", "scheduler"))
    .toSorted((left, right) => left.localeCompare(right))
    .map((name) => `scheduler/${name}`);
}

function fixturesOf(text: string): Array<string> {
  const names = [
    ...text.matchAll(/from "\.\/(scheduler-(?:\w+-)?fixture\.ts)"/g),
  ].map(([, name = ""]) => name);
  return [
    ...new Set(names.flatMap((name) => [name, ...fixturesOf(source(name))])),
  ].toSorted((left, right) => left.localeCompare(right));
}

function digestOf(texts: Array<string>): string {
  const hash = createHash("sha256");
  for (const text of texts) hash.update(text);
  return hash.digest("hex").slice(0, 16);
}

export function digests(read = source): Record<string, Digest> {
  const digested: Record<string, Digest> = {};
  const fixture = digestOf(
    [SETUP, ...schedulerCode()].map((name) => read(name)),
  );
  const names = readdirSync(path.join(root, "scripts"))
    .filter((name) => /^scheduler-.*\.test\.ts$/.test(name))
    .toSorted((left, right) => left.localeCompare(right));
  for (const name of names) {
    const text = source(name);
    const fixtures = fixturesOf(text);
    if (fixtures.length === 0) continue;
    digested[name] = {
      test: digestOf([
        text,
        ...fixtures
          .filter((name) => name !== SETUP)
          .map((name) => source(name)),
      ]),
      fixture,
    };
  }
  return digested;
}

function partsOf(name: string): Array<Part> {
  const covered = new Set(
    Object.entries(recorded().skipped)
      .filter(([test]) => test.startsWith(`${name}\t`))
      .map(([, { coveredOn }]) => coveredOn),
  );
  return PARTS.filter(
    (part) => isInPart(`scripts/${name}`, part) || covered.has(part),
  );
}

export function stale(
  part: Part,
  kind: keyof Digest,
  files: Recorded["files"],
  read = source,
): Array<string> {
  return Object.entries(digests(read))
    .filter(
      ([name, digest]) =>
        partsOf(name).includes(part) &&
        files[part][name]?.[kind] !== digest[kind],
    )
    .map(([name]) => name);
}

export function unchecked(
  files = recorded().files,
  read = source,
): Array<string> {
  return PARTS.flatMap((part) =>
    stale(part, "test", files, read).map(
      (name) =>
        `${name} has no never-run pass on ${part}: node scripts/scheduler-unrun.ts ${name}`,
    ),
  );
}

async function ran(
  command: string,
  args: Array<string>,
  env: Record<string, string> = {},
): Promise<{ status: number; output: string }> {
  const child = spawn(command, args, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  for (const stream of [child.stdout, child.stderr])
    stream.setEncoding("utf8").on("data", (text: string) => {
      output += text;
    });
  const status = await new Promise<number>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => {
      resolve(code ?? 1);
    });
  });
  return { status, output };
}

const slots = { free: AT_ONCE, waiting: [] as Array<() => void> };

async function pass(
  mode: string,
  file: string,
  tests: Array<string>,
): Promise<Map<string, Result>> {
  if (slots.free === 0)
    await new Promise<void>((resolve) => {
      slots.waiting.push(resolve);
    });
  else slots.free--;
  const started = performance.now();
  try {
    return await passed(mode, file, tests);
  } finally {
    process.stdout.write(
      `${file} ${mode}: ${Math.round((performance.now() - started) / 1000)} s\n`,
    );
    const next = slots.waiting.shift();
    if (next == null) slots.free++;
    else next();
  }
}

async function passed(
  mode: string,
  file: string,
  tests: Array<string>,
): Promise<Map<string, Result>> {
  const dir = mkdtempSync(path.join(os.tmpdir(), "unrun-"));
  const log = path.join(dir, "log");
  const out = path.join(dir, "out.json");
  writeFileSync(log, "");
  const only = tests
    .map((test) => test.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`))
    .join("|");
  const { output } = await ran(
    "pnpm",
    [
      "exec",
      "vitest",
      "run",
      `scripts/${file}`,
      "--reporter=json",
      `--outputFile=${out}`,
      ...(only === "" ? [] : ["-t", `^(?:${only})$`]),
    ],
    { NATIVIUM_TEST_UNRUN: mode, NATIVIUM_TEST_UNRUN_LOG: log },
  );
  let report: {
    testResults: Array<{
      name: string;
      assertionResults: Array<{
        ancestorTitles: Array<string>;
        title: string;
        status: string;
        failureMessages: Array<string>;
      }>;
    }>;
  };
  try {
    report = JSON.parse(readFileSync(out, "utf8")) as typeof report;
  } catch {
    throw new Error(`the ${mode} pass of ${file} wrote no report:\n${output}`);
  }
  const results = new Map<string, Result>();
  for (const { assertionResults } of report.testResults)
    for (const {
      ancestorTitles,
      title,
      status,
      failureMessages,
    } of assertionResults) {
      const test = [...ancestorTitles, title].join(" > ");
      results.set(`${file}\t${test}`, {
        status,
        message: failureMessages[0] ?? "",
        arms: new Map(),
        planted: new Set(),
        jobs: new Map(),
      });
    }
  for (const line of readFileSync(log, "utf8").split("\n")) {
    if (line === "") continue;
    const [kind, , name = "", arm, plant = ""] = line.split("\t", 5);
    const result = results.get(`${file}\t${name}`);
    if (result == null) throw new Error(`no test in the report for ${line}`);
    const cluster = Number(arm);
    if (kind === "arm") result.arms.set(cluster, plant);
    else if (kind === "planted") result.planted.add(cluster);
    else result.jobs.set(cluster, (result.jobs.get(cluster) ?? 0) + 1);
  }
  rmSync(dir, { recursive: true, force: true });
  return results;
}

function failedAt(message: string): string {
  const frame = /scripts\/(scheduler-[\w.-]+\.ts:\d+)/.exec(message)?.[1];
  const [first = ""] = message.split("\n", 1);
  return `${frame ?? "no line in a scheduler test"}\t${first.slice(0, 200)}`;
}

function problemsOf(
  test: string,
  { status, message, arms, jobs }: Result,
  { startsNoJob, skipped }: Recorded,
): Array<string> {
  if (status !== "passed" && status !== "failed")
    return skipped[test]?.on !== HERE
      ? [`skipped on ${HERE}, and ${RECORD} gives no reason\t${test}`]
      : [];
  if (status === "failed")
    return [
      `failed with nothing planted\t${test}\t${failedAt(message)}\n${message}`,
    ];
  if (arms.size === 0) return [];
  if (startsNoJob[test] != null)
    return jobs.size === 0
      ? []
      : [`${RECORD} says it starts no job, and it did\t${test}`];
  return [...arms]
    .map(([cluster, plant]) => ({
      arm: `${test}\tcluster ${cluster}`,
      plant,
      hasJob: jobs.has(cluster),
    }))
    .filter(({ arm, hasJob }) => hasJob === (startsNoJob[arm] != null))
    .map(
      ({ arm, plant, hasJob }) =>
        `${hasJob ? `${RECORD} says it starts no job, and it did` : `starts no job, and ${RECORD} gives no reason`}\t${arm}\t${plant === "" ? "kept" : plant}`,
    );
}

function problemOf(
  cluster: number,
  counted: Result,
  planted: Result | undefined,
): string | null {
  if (planted?.planted.has(cluster) !== true || !planted.jobs.has(cluster))
    return "no job of it was planted";
  if (planted.arms.get(cluster) !== counted.arms.get(cluster))
    return "another arm took its place";
  if (planted.status !== "failed") return "passed though its job never ran";
  return /^(?:\w+: )?(?:Test|Hook) timed out in /.test(planted.message)
    ? "timed out, which proves nothing"
    : null;
}

async function openArms(
  mode: string,
  cluster: number,
  file: string,
  tests: Array<[string, Result]>,
): Promise<Array<string>> {
  const where = `${mode}:${cluster}`;
  const planted = await pass(
    where,
    file,
    tests.map(([test]) => test.slice(file.length + 1)),
  );
  const problems: Array<string> = [];
  for (const [test, before] of tests) {
    const result = planted.get(test);
    const problem = problemOf(cluster, before, result);
    if (problem != null) problems.push(`${where}: ${problem}\t${test}`);
    process.stdout.write(
      `${problem == null ? "red" : "UNPROVEN"}\t${where}\t${test}\t${failedAt(result?.message ?? "")}\n`,
    );
  }
  return problems;
}

async function check(file: string, digest: Digest): Promise<void> {
  const record = recorded();
  const counted = await pass("count", file, []);
  const problems = counted.size === 0 ? [`ran no test\t${file}`] : [];
  const clusters = new Set<number>();
  for (const [test, result] of counted) {
    problems.push(...problemsOf(test, result, record));
    for (const [cluster, count] of result.jobs) {
      clusters.add(cluster);
      if (count > 1)
        process.stdout.write(
          `${count} jobs in one cluster\t${test}\tcluster ${cluster}\n`,
        );
    }
  }
  const open = await Promise.all(
    MODES.flatMap((mode) =>
      [...clusters].flatMap((cluster) => {
        const tests = [...counted].filter(
          ([, { status, jobs }]) => status === "passed" && jobs.has(cluster),
        );
        return Array.from(
          { length: Math.ceil(tests.length / TESTS_PER_PASS) },
          async (_, index) =>
            openArms(
              mode,
              cluster,
              file,
              tests.slice(index * TESTS_PER_PASS, (index + 1) * TESTS_PER_PASS),
            ),
        );
      }),
    ),
  );
  problems.push(...open.flat());
  for (const problem of problems) process.stdout.write(`problem: ${problem}\n`);
  if (problems.length > 0) process.exitCode = 1;
  else
    process.stdout.write(`${PASSED}${file} ${digest.test} ${digest.fixture}\n`);
}

async function submit(files: Array<string>, part: Part): Promise<void> {
  const label = files.length === 1 ? files[0] : `every file on ${part}`;
  const { output, status } = await ran(process.execPath, [
    path.join(import.meta.dirname, "scheduler", "cli.ts"),
    "run",
    "--class",
    "background",
    "--here",
    "--dim",
    `os=${part === "mac" ? "darwin" : "linux"}`,
    "--mem",
    "11000",
    "--limit",
    "3600",
    "--label",
    `never-run check of ${label}`,
    "--",
    "sh",
    "-c",
    `pnpm install --frozen-lockfile --offline && pnpm build:node && node scripts/scheduler-unrun.ts ${files.join(" ")}`,
  ]);
  process.stdout.write(output);
  if (status !== 0) process.exitCode = status;
  const record = recorded();
  const digested = { ...record.files[part] };
  for (const line of output.split("\n")) {
    if (!line.startsWith(PASSED)) continue;
    const [name = "", test = "", fixture = ""] = line
      .slice(PASSED.length)
      .split(" ", 3);
    digested[name] = { test, fixture };
  }
  record.files[part] = Object.fromEntries(
    Object.entries(digested).toSorted(([left], [right]) =>
      left.localeCompare(right),
    ),
  );
  writeFileSync(
    path.join(root, RECORD),
    `${JSON.stringify(record, null, 2)}\n`,
  );
}

if (import.meta.main) {
  const asked = process.argv.slice(2);
  const current = digests();
  const names = asked.filter((name) => name !== "all");
  for (const name of names)
    if (current[name] == null)
      throw new Error(`${name} is no scheduler test file that uses a fixture`);
  if (process.env.NATIVIUM_SCHEDULER_JOB == null)
    for (const part of PARTS) {
      const files =
        names.length > 0
          ? names.filter((name) => partsOf(name).includes(part))
          : [
              ...new Set([
                ...stale(part, "test", recorded().files),
                ...(asked.includes("all")
                  ? stale(part, "fixture", recorded().files)
                  : []),
              ]),
            ];
      if (files.length > 0) await submit(files, part);
    }
  else if (names.length === 0)
    throw new Error(
      "name the files inside a job; outside one, it submits them",
    );
  else
    await Promise.all(
      Object.entries(current)
        .filter(([name]) => names.includes(name))
        .map(async ([name, digest]) => {
          try {
            await check(name, digest);
          } catch (error) {
            process.stdout.write(`problem: ${String(error)}\n`);
            process.exitCode = 1;
          }
        }),
    );
}
