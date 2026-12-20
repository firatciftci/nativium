import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import os from "node:os";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";

const PLANTS = new Set((process.env.NATIVIUM_SCHEDULER_PLANT ?? "").split(","));

const STEP_LIMIT =
  "a cold part on 1 worker runs past vitest's 900 s step limit (V2's full part stopped there after 187 files)";

const PARTS = {
  mac: { base: 7650, worker: 245, floor: 2, why: STEP_LIMIT },
  linux: { base: 4360, worker: 1060, floor: 2, why: STEP_LIMIT },
  full: { base: 10_220, worker: 356, floor: 2, why: STEP_LIMIT },
};

export const HOSTS_REQUEST = 8000;
export const TARGET = 120_000;

export type Part = keyof typeof PARTS;

export function partOf(name: string | undefined): Part {
  return name === "mac" || name === "linux" ? name : "full";
}

export function makespan(durations: Array<number>, workers: number): number {
  const longestFirst = durations.toSorted((left, right) => right - left);
  const loads = longestFirst.slice(0, workers);
  for (const ms of longestFirst.slice(workers)) {
    const least = loads.indexOf(Math.min(...loads));
    loads[least] = (loads[least] ?? 0) + ms;
  }
  return Math.max(0, ...loads);
}

export function workersFor(
  part: Part,
  durations: Array<number>,
  cores: number,
  given: number | null = null,
): number {
  const fewest = PARTS[part].floor;
  const most =
    given == null
      ? ceiling(part, cores)
      : Math.max(fewest, Math.min(given, ceiling(part, cores)));
  const goal =
    given == null ? Math.max(TARGET, ...durations) : makespan(durations, most);
  const counts = Array.from(
    { length: most - fewest },
    (_, index) => fewest + index,
  );
  for (const workers of counts)
    if (makespan(durations, workers) <= goal) return workers;
  return most;
}

export function ceiling(part: Part, cores: number): number {
  return Math.max(PARTS[part].floor, cores - 1);
}

type Model = { base: number; worker: number };

export function modelOf(part: Part, fit = ""): Model {
  const found = /^base=(\d+) worker=(\d+)$/.exec(fit);
  if (found == null) return PARTS[part];
  return { base: Number(found[1]), worker: Number(found[2]) };
}

export function need(model: Model, workers: number): number {
  return model.base + workers * model.worker;
}

export function fitted(model: Model, workers: number, budget: number): number {
  return Math.max(
    1,
    Math.min(workers, Math.floor((budget - model.base) / model.worker)),
  );
}

export function granted(
  part: Part,
  model: Model,
  workers: number,
  budget: number,
): { workers: number; note: string } {
  const { floor, why } = PARTS[part];
  if (workers >= floor) return { workers, note: `${workers} Vitest workers` };
  return {
    workers: floor,
    note: `${floor} workers (floor) need ~${need(model, floor)} MB against a grant of ${budget} MB, since ${why}`,
  };
}

export function cargoJobsFor(budget: number, cpus: number): number {
  return Math.max(1, Math.min(cpus, Math.floor(budget / 3000)));
}

function plan(
  part: Part,
  model: Model,
  given: number | null,
): { workers: number; line: string; durations?: Array<number> } {
  const started = performance.now();
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ["scripts/test-cache.ts"],
    {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, NATIVIUM_TEST_PLAN: "1" },
    },
  );
  const found = /^test cache plan: (.*)$/m.exec(stdout)?.[1];
  if (status !== 0 || found == null) {
    const workers = ceiling(part, os.availableParallelism());
    const reason =
      `${stdout}${stderr}`
        .trim()
        .split("\n")
        .find((text) => /^\w*Error\b/.test(text.trim())) ?? `exit ${status}`;
    return {
      workers,
      line: `fast plan: ${workers} workers, ${need(model, workers)} MB, as for a cold part, since the test cache couldn't plan: ${reason.trim().slice(0, 200)}`,
    };
  }
  const durations = JSON.parse(found) as Array<number>;
  const workers = workersFor(part, durations, os.availableParallelism(), given);
  let work = 0;
  for (const ms of durations) work += ms;
  const longest = Math.max(0, ...durations);
  const line = `fast plan: ${workers} workers, ${need(model, workers)} MB for ${durations.length} files, ${Math.round(work / 1000)} s of work, the longest ${Math.round(longest / 1000)} s, ${Math.round(makespan(durations, workers) / 1000)} s planned, planned in ${((performance.now() - started) / 1000).toFixed(1)} s`;
  return { workers, line, durations };
}

export function vitestLimit(planned: string | undefined): number {
  return planned == null
    ? 1800
    : Math.min(1800, Math.max(900, Math.ceil((Number(planned) * 1.5) / 1000)));
}

function refusal(): string | null {
  try {
    parseArgs({});
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

async function regrantOf(
  report: string | undefined,
  capacity: number,
): Promise<{ memory: number; workers: number } | null> {
  const file = process.env.NATIVIUM_JOB_REGRANT;
  if (file == null || PLANTS.has("ignore-regrant")) return null;
  const waitMs = Number(process.env.NATIVIUM_JOB_REGRANT_WAIT_MS ?? 30_000);
  const deadline = performance.now() + waitMs;
  while (!existsSync(file) && performance.now() < deadline) await delay(100);
  const found = existsSync(file)
    ? /^memory=(\d+) workers=(\d+)\n?$/.exec(readFileSync(file, "utf8"))
    : null;
  const waited = `${(waitMs / 1000).toFixed(1)} s`;
  if (found == null) {
    const first = process.env.NATIVIUM_JOB_MEMORY_MB ?? String(capacity);
    process.stdout.write(
      `fast: the scheduler advertised a regrant at ${file} but wrote none in ${waited}, so the part runs on its first grant of ${first} MB\n`,
    );
    if (report != null)
      appendFileSync(report, `regrant=missing after ${waited}\n`);
    return null;
  }
  const regrant = { memory: Number(found[1]), workers: Number(found[2]) };
  process.stdout.write(
    `fast: the scheduler regranted ${regrant.memory} MB and ${regrant.workers} workers from its plan\n`,
  );
  if (report != null)
    appendFileSync(
      report,
      `regrant=${regrant.memory} MB ${regrant.workers} workers\n`,
    );
  return regrant;
}

async function runPart(part: Part): Promise<void> {
  const capacity = Number(
    process.env.SN_HEAVY_MEMORY ?? Math.floor(os.totalmem() / 2 / 2 ** 20),
  );
  const scheduled = process.env.NATIVIUM_JOB_WORKERS;
  const model = modelOf(part, process.env.NATIVIUM_JOB_FIT);
  const given =
    scheduled != null &&
    (process.env.NATIVIUM_SCHEDULER_CLASS === "gate" ||
      (process.env.NATIVIUM_SCHEDULER_CLASS === "fast" &&
        !PLANTS.has("fast-own-plan")))
      ? fitted(
          model,
          Number(scheduled),
          Number(process.env.NATIVIUM_JOB_MEMORY_MB ?? capacity),
        )
      : null;
  const local = plan(part, model, given);
  process.stdout.write(`${local.line}\n`);
  const report = process.env.NATIVIUM_JOB_REPORT;
  if (report != null && local.durations != null)
    appendFileSync(
      report,
      `plan=${JSON.stringify(local.durations.map((ms) => Math.round(ms)))}\n`,
    );
  const regrant =
    local.durations == null ? null : await regrantOf(report, capacity);
  const chosen =
    regrant == null || local.durations == null
      ? local.workers
      : workersFor(
          part,
          local.durations,
          os.availableParallelism(),
          fitted(model, regrant.workers, regrant.memory),
        );
  const planned = Math.min(
    chosen,
    regrant?.workers ?? (scheduled == null ? Infinity : Number(scheduled)),
  );
  const budget =
    regrant?.memory ??
    Number(
      process.env.NATIVIUM_JOB_MEMORY_MB ??
        Math.min(need(model, planned), capacity),
    );
  const { workers, note } = granted(
    part,
    model,
    fitted(model, planned, budget),
    budget,
  );
  if (report != null) appendFileSync(report, `workers=${workers}\n`);
  const cargoJobs = cargoJobsFor(budget, os.availableParallelism());
  const plannedMs =
    local.durations == null
      ? undefined
      : String(makespan(local.durations, workers));
  process.stdout.write(
    `fast: ${budget} MB for the ${part} part: ${note}, ${cargoJobs} Cargo jobs, vitest limit ${vitestLimit(plannedMs)} s, memory per worker from ${model === PARTS[part] ? "the seed" : "the scheduler's fit"}, ${model.base} MB + ${model.worker} MB a worker\n`,
  );
  const child = spawn(
    process.execPath,
    [
      "scripts/heavy.ts",
      `--mem=${budget}`,
      process.execPath,
      "scripts/fast.ts",
    ],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        NATIVIUM_TEST_WORKERS: String(workers),
        ...(plannedMs != null && { NATIVIUM_FAST_PLANNED_MS: plannedMs }),
        CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS ?? String(cargoJobs),
      },
    },
  );
  process.exitCode = await new Promise<number>((resolve) => {
    child.on("close", (code) => resolve(code ?? 1));
  });
}

if (import.meta.main) {
  const refused = refusal();
  if (refused == null) await runPart(partOf(process.env.NATIVIUM_FAST_PART));
  else {
    process.stderr.write(
      `${refused}\nusage: node scripts/fast-plan.ts, with the part in NATIVIUM_FAST_PART (mac, linux, or full) and the budget in NATIVIUM_JOB_MEMORY_MB\n`,
    );
    process.exitCode = PLANTS.has("lenient-args") ? 0 : 2;
  }
}
