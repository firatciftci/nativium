import process from "node:process";
import { describe, it } from "vitest";
import { measuredCpu } from "./scheduler-arms-fixture.ts";
import { guarded } from "./scheduler-fixture.ts";

const BURNERS = 3;

async function underLoad<T>(work: () => Promise<T>): Promise<T> {
  const load = Array.from({ length: BURNERS }, () =>
    guarded(
      ["-e", "const end = Date.now() + 60_000; while (Date.now() < end);"],
      { env: process.env, stdio: ["ignore", "ignore", "ignore"] },
    ),
  );
  try {
    return await work();
  } finally {
    for (const child of load) child.kill("SIGKILL");
  }
}

describe("the scheduler", () => {
  it("keeps a job's own CPU out of its device's share beside three CPU burners bounded to a minute, so the control that drops the device's CPU still records less than a second", async ({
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
