import { spawnSync } from "node:child_process";
import process from "node:process";
import { describe, it } from "vitest";
import { cappedJob, peakOf } from "./scheduler-arms-fixture.ts";
import { cluster } from "./scheduler-fixture.ts";

async function shortPeak(plant: string): Promise<number> {
  const scheduler = await cluster(plant, { scale: 1 });
  await scheduler.worker("w1", { supervisor: "systemd", memory: 8000 });
  const run = scheduler.run([
    "--",
    process.execPath,
    "-e",
    "setTimeout(() => { const held = Buffer.alloc(1000e6, 1); setTimeout(() => { console.log('held', held.length); }, 200); }, 1500)",
  ]);
  const exit = await run.done;
  scheduler.stop();
  return peakOf({ exit, output: run.output() }, "held 1000000000");
}

if (process.platform === "linux")
  process.env.XDG_RUNTIME_DIR ??= `/run/user/${process.getuid?.() ?? 0}`;

const hasSystemd =
  process.platform === "linux" &&
  spawnSync("systemd-run", ["--user", "--quiet", "--wait", "true"]).status ===
    0;

describe("the scheduler", () => {
  it.runIf(hasSystemd)(
    "reports a systemd job that holds 1000 MB for 200 ms at no less than 950 MB, as the unit sampler alone does, and the control without either sampler misses it",
    async ({ expect }) => {
      const [kept, alone, planted] = await Promise.all([
        shortPeak(""),
        shortPeak("poll-sample"),
        shortPeak("slow-peak,poll-sample"),
      ]);
      expect(kept).toBeGreaterThanOrEqual(950);
      expect(alone).toBeGreaterThanOrEqual(950);
      expect(planted).toBeLessThan(950);
    },
    90_000,
  );

  it.runIf(hasSystemd)(
    "kills a systemd job at its unit's MemoryMax of 1.5 times its budget and reports it as exceeding its memory cap, not as a worker restart, and the control without the cap lets it finish",
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        cappedJob("", "systemd"),
        cappedJob("no-memory-cap", "systemd"),
      ]);
      expect(kept.exit, kept.output).toBe(75);
      expect(kept.output).toMatch(
        /scheduler: infrastructure failure: job \d+ exceeded its memory cap: peak \d+ MB, cap 300 MB \(1\.5 × budget 200 MB\), killed by the kernel at its unit's MemoryMax/,
      );
      expect(kept.output).not.toContain("worker stopped or restarted");
      expect(planted.exit, planted.output).toBe(0);
    },
  );
});
