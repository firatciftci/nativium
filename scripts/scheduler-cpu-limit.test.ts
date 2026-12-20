import process from "node:process";
import { describe, it } from "vitest";
import { BUSY, cluster, cpuOf, within } from "./scheduler-fixture.ts";

async function stoppedCpu(plant: string): Promise<number> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  const run = scheduler.run([
    "--limit",
    "200",
    "--",
    process.execPath,
    "-e",
    `${BUSY} setInterval(() => {}, 1000);`,
  ]);
  await within(run.done, 25_000);
  scheduler.stop();
  return cpuOf(run.output());
}

describe("the scheduler", () => {
  it("counts the CPU of a job stopped at its run limit, sampled from its process tree since its shell never reports it, and the control that counts only what the shell reports records none", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      stoppedCpu(""),
      stoppedCpu("no-tree-cpu"),
    ]);
    expect(kept).toBeGreaterThanOrEqual(2);
    expect(planted).toBeLessThan(1);
  });
});
