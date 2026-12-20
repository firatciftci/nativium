import os from "node:os";
import process from "node:process";
import { describe, it } from "vitest";
import { guarded, measuredCpu } from "./scheduler-fixture.ts";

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

describe("the scheduler", () => {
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
});
