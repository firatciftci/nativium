import { spawn } from "node:child_process";
import os from "node:os";
import process from "node:process";

const PARTS = {
  mac: { beside: 1000, worker: 1150 },
  linux: { beside: 5800, worker: 700 },
};

export function heavyCapacity(): number {
  return Number(
    process.env.SN_HEAVY_MEMORY ?? Math.floor(os.totalmem() / 2 / 2 ** 20),
  );
}

export function fastBudget(
  capacity: number,
  requested: number,
  part: keyof typeof PARTS,
  isGate: boolean,
  reserve = 0,
): { workers: number; budget: number } {
  const { beside, worker } = PARTS[part];
  const share = isGate ? capacity - reserve : capacity / 2;
  const fitting = Math.floor((share - beside) / worker);
  const workers = Math.max(1, Math.min(requested, fitting));
  return { workers, budget: beside + workers * worker };
}

export function partBudget(
  worker: { capacity: number; reserve: number; cpus: number },
  part: keyof typeof PARTS,
  isGate: boolean,
  requested?: number,
): { workers: number; budget: number } {
  const { capacity, reserve, cpus } = worker;
  const fallback = part === "mac" ? 4 : 8;
  const wanted = requested ?? (isGate ? cpus - 1 : fallback);
  if (reserve === 0)
    return fastBudget(
      capacity,
      wanted,
      part,
      isGate,
      fastBudget(capacity, fallback, part, false).budget,
    );
  const isCapped = !(process.env.NATIVIUM_SCHEDULER_PLANT ?? "")
    .split(",")
    .includes("gate-past-reserve");
  const share = isGate ? reserve : capacity - reserve;
  const sized = fastBudget(isGate ? capacity : 2 * share, wanted, part, isGate);
  return {
    workers: sized.workers,
    budget: isCapped ? Math.min(sized.budget, share) : sized.budget,
  };
}

if (import.meta.main) {
  const { workers, budget } = fastBudget(
    heavyCapacity(),
    Number(process.env.NATIVIUM_TEST_WORKERS ?? os.availableParallelism() - 1),
    process.env.NATIVIUM_FAST_PART === "mac" ? "mac" : "linux",
    process.env.NATIVIUM_SCHEDULER_CLASS === "gate",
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
      env: { ...process.env, NATIVIUM_TEST_WORKERS: String(workers) },
    },
  );
  process.exitCode = await new Promise<number>((resolve) => {
    child.on("close", (code) => resolve(code ?? 1));
  });
}
