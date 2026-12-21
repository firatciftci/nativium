import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";
import { cpuOf } from "./scheduler-arms-fixture.ts";
import { cluster } from "./scheduler-fixture.ts";

async function stoppedCpu(plant: string): Promise<number> {
  const scheduler = await cluster(plant);
  await scheduler.worker("w1");
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const burned = path.join(scheduler.root, `burned-${attempt}`);
    const run = scheduler.run([
      "--limit",
      "200",
      "--",
      process.execPath,
      "-e",
      `for (let used = 0; used < 2.5e6; ) { const { user, system } = process.cpuUsage(); used = user + system; } require("node:fs").writeFileSync(${JSON.stringify(burned)}, ""); setInterval(() => {}, 1000);`,
    ]);
    await run.done;
    if (existsSync(burned)) {
      scheduler.stop();
      return cpuOf(run.output());
    }
  }
  throw new Error("no job burned its CPU before its run limit in 5 runs");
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
  }, 90_000);
});
