import { spawn } from "node:child_process";
import os from "node:os";
import process from "node:process";
import { parseArgs } from "node:util";

const PARTS = {
  mac: { base: 1000, cargo: 0, check: 0, worker: 1150, wanted: 5600 },
  linux: { base: 600, cargo: 900, check: 1500, worker: 950, wanted: 9000 },
  full: { base: 1000, cargo: 900, check: 1500, worker: 1150, wanted: 11_400 },
};

export const HOSTS_REQUEST = 8000;

export type Part = keyof typeof PARTS;

export function partOf(name: string | undefined): Part {
  return name === "mac" || name === "linux" ? name : "full";
}

export function partBudget(
  { capacity, reserve }: { capacity: number; reserve: number },
  part: Part,
  isGate: boolean,
): number {
  if (isGate) return PARTS[part].wanted;
  const share = reserve === 0 ? capacity / 2 : capacity - reserve;
  return Math.floor(Math.min(PARTS[part].wanted, share));
}

export function partPlan(
  budget: number,
  part: Part,
  cpus: number,
): { workers: number; cargoJobs: number } {
  const { base, cargo, check, worker } = PARTS[part];
  const cargoJobs = Math.max(1, Math.min(cpus, Math.floor(budget / 3000)));
  const beside = base + check + (cargo === 0 ? 0 : cargoJobs * cargo);
  const workers = Math.max(
    1,
    Math.min(cpus - 1, Math.floor((budget - beside) / worker)),
  );
  return { workers, cargoJobs };
}

function refusal(): string | null {
  try {
    parseArgs({});
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

async function plan(): Promise<void> {
  const part = partOf(process.env.NATIVIUM_FAST_PART);
  const capacity = Number(
    process.env.SN_HEAVY_MEMORY ?? Math.floor(os.totalmem() / 2 / 2 ** 20),
  );
  const budget = Number(
    process.env.NATIVIUM_JOB_MEMORY_MB ??
      partBudget({ capacity, reserve: 0 }, part, false),
  );
  const { workers, cargoJobs } = partPlan(
    budget,
    part,
    os.availableParallelism(),
  );
  process.stdout.write(
    `fast: ${budget} MB for the ${part} part: ${workers} Vitest workers, ${cargoJobs} Cargo jobs\n`,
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
        NATIVIUM_TEST_WORKERS:
          process.env.NATIVIUM_TEST_WORKERS ?? String(workers),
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
  if (refused == null) await plan();
  else {
    process.stderr.write(
      `${refused}\nusage: node scripts/fast-plan.ts, with the part in NATIVIUM_FAST_PART (mac, linux, or full) and the budget in NATIVIUM_JOB_MEMORY_MB\n`,
    );
    process.exitCode = (process.env.NATIVIUM_SCHEDULER_PLANT ?? "")
      .split(",")
      .includes("lenient-args")
      ? 0
      : 2;
  }
}
