import { describe, it } from "vitest";
import { measuredCpu } from "./scheduler-arms-fixture.ts";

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
});
