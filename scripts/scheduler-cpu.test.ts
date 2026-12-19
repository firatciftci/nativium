import os from "node:os";
import process from "node:process";
import { describe, it } from "vitest";
import {
  BUSY,
  cluster,
  cpuOf,
  guarded,
  measuredCpu,
  within,
} from "./scheduler-fixture.ts";

async function underLoad<T>(work: () => Promise<T>): Promise<T> {
  const load = Array.from({ length: os.availableParallelism() }, () =>
    guarded(["-e", "for (;;);"], {
      env: process.env,
      stdio: ["ignore", "ignore", "ignore"],
    }),
  );
  try {
    return await work();
  } finally {
    for (const child of load) child.kill("SIGKILL");
  }
}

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
  it("records a job's CPU seconds from its own processes and from the device it registered, and the host's load at its end, which status shows for the last hour, and the controls that skip each miss it", async ({
    expect,
  }) => {
    const [kept, noJob, noDevice, noLoad] = await Promise.all([
      measuredCpu("", "group"),
      measuredCpu("no-job-cpu", "group"),
      measuredCpu("device-cpu", "group"),
      measuredCpu("no-end-load", "group"),
    ]);
    expect(kept.own).toBeGreaterThanOrEqual(2);
    expect(kept.device).toBeGreaterThanOrEqual(2);
    expect(kept.status).toMatch(
      /host load at the end of its last hour's 2 jobs: median \d+\.\d, max \d+\.\d/,
    );
    expect(noJob.own).toBeLessThan(1);
    expect(noDevice.device).toBeLessThan(1);
    expect(noLoad.status).not.toContain("host load");
  });

  it("keeps a job's own CPU out of its device's share with every core busy, so the control that drops the device's CPU still records less than a second", async ({
    expect,
  }) => {
    const [kept, noDevice] = await underLoad(async () =>
      Promise.all([
        measuredCpu("", "group"),
        measuredCpu("device-cpu", "group"),
      ]),
    );
    expect(kept.device).toBeGreaterThanOrEqual(2);
    expect(noDevice.device).toBeLessThan(1);
  });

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
