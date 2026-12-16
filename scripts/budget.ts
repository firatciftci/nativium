import { spawn } from "node:child_process";
import os from "node:os";
import process from "node:process";

const PARTS = {
  mac: { beside: 1000, worker: 600 },
  linux: { beside: 3000, worker: 1200 },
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
): { workers: number; budget: number } {
  const { beside, worker } = PARTS[part];
  const fitting = Math.floor((capacity / 2 - beside) / worker);
  const workers = Math.max(1, Math.min(requested, fitting));
  return { workers, budget: beside + workers * worker };
}

if (import.meta.main) {
  const { workers, budget } = fastBudget(
    heavyCapacity(),
    Number(process.env.NATIVIUM_TEST_WORKERS ?? os.availableParallelism() - 1),
    process.env.NATIVIUM_FAST_PART === "mac" ? "mac" : "linux",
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
