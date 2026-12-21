import { describe, it } from "vitest";
import { abandoned } from "./scheduler-escaped-fixture.ts";

describe("a Mac job's processes that left its group", () => {
  it("are gone before a job is retried whose folder a restarted worker gives up on, though its first process listing fails, and the control that lists once leaves one running", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      abandoned("", "once"),
      abandoned("one-abandon-listing", "once"),
    ]);
    expect(kept.isStrayAlive, kept.log).toBe(false);
    expect(kept.strayAtRetry, kept.log).toBe("gone");
    expect(planted.isStrayAlive, planted.log).toBe(true);
    expect(planted.strayAtRetry, planted.log).toBe("running");
  });

  it("hold back the device of a job whose folder a restarted worker gives up on while they outlive SIGKILL, so its retry waits for them to end, and the control hands the device to the retry beside them", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      abandoned("immune"),
      abandoned("immune,free-held"),
    ]);
    expect(kept.log).toMatch(
      /worker: job 1 left .* \(\/bin\/sh -c trap .*\) on w1-host, still there 30 s after SIGKILL; its slot, its 500 MB, and sn-android stay held until ps shows they are gone/,
    );
    expect(kept.isStrayAlive, kept.log).toBe(true);
    expect(kept.isHeld, kept.log).toBe(true);
    expect(kept.isFreed, kept.log).toBe(true);
    expect(kept.strayAtRetry, kept.log).toBe("gone");
    expect(planted.isStrayAlive, planted.log).toBe(true);
    expect(planted.isHeld, planted.log).toBe(false);
    expect(planted.strayAtRetry, planted.log).toBe("running");
  });

  it("hold back the device of a job whose folder a restarted worker gives up on when no process listing works, since that never shows they are gone, and the control that reads failed listings as an empty one hands the device to the retry beside them", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      abandoned("", "throughout"),
      abandoned("empty-listing-as-gone,failed-ps-as-gone", "throughout"),
    ]);
    expect(kept.log).toMatch(
      /job 1 is over on w1-host, but ps failed for 30 s, so nothing shows its processes are gone \(group \d+\); its slot, its 500 MB, and sn-android stay held until ps shows they are gone/,
    );
    expect(kept.isStrayAlive, kept.log).toBe(true);
    expect(kept.isHeld, kept.log).toBe(true);
    expect(kept.isFreed, kept.log).toBe(true);
    expect(kept.strayAtRetry, kept.log).toBe("gone");
    expect(planted.isStrayAlive, planted.log).toBe(true);
    expect(planted.isHeld, planted.log).toBe(false);
  });

  it("hold back that device while its launcher runs, though no listing ever saved what the job started or the launcher's start time, then end with it once a listing works, and the control that forgets the job hands the device to the retry beside it", async ({
    expect,
  }) => {
    const unwatched = "unbound,no-orphan-watch";
    const [kept, planted] = await Promise.all([
      abandoned(unwatched, "throughout", "family and launcher"),
      abandoned(`${unwatched},free-held`, "throughout", "family and launcher"),
    ]);
    for (const { isLauncherAlive, log } of [kept, planted])
      expect(isLauncherAlive, log).toBe(true);
    expect(kept.isHeld, kept.log).toBe(true);
    expect(kept.isFreed, kept.log).toBe(true);
    expect(kept.strayAtRetry, kept.log).toBe("gone");
    expect(planted.isHeld, planted.log).toBe(false);
    expect(planted.strayAtRetry, planted.log).toBe("running");
  });

  for (const { failing, plant, fault } of [
    { failing: "once", plant: "unseen-kill", fault: "kills unseen" },
    {
      failing: "once by environment",
      plant: "unsaved-as-unknown",
      fault: "looks only for saved processes",
    },
  ] as const)
    it(`are gone before that job is retried though none was ever saved and one listing fails, ${failing}, and the control that ${fault} leaves one running`, async ({
      expect,
    }) => {
      const unwatched = "unbound,no-orphan-watch";
      const [kept, planted] = await Promise.all([
        abandoned(unwatched, failing, "family and launcher"),
        abandoned(`${unwatched},${plant}`, failing, "family and launcher"),
      ]);
      expect(kept.isStrayAlive, kept.log).toBe(false);
      expect(kept.strayAtRetry, kept.log).toBe("gone");
      expect(planted.isStrayAlive, planted.log).toBe(true);
      expect(planted.strayAtRetry, planted.log).toBe("running");
    });
});
