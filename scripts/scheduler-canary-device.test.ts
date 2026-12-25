import process from "node:process";
import { describe, it } from "vitest";
import {
  canaryHeld,
  deployed,
  holder,
  offered,
} from "./scheduler-canary-fixture.ts";

describe("the scheduler", () => {
  it("rolls a deploy back when a device canary can't lease a device its host offered healthy before the switch, naming the lease it waited on, and the control that excuses every device canary keeps the new bundle", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      deployed("", "device"),
      deployed("device-canary-excused", "device"),
    ]);
    expect(kept.exit).not.toBe(0);
    expect(kept.said).toMatch(
      /rolled back to the previous bundle and ledger on coordinator, w1: the canary failed: w1-host device on sn-android \(job \d+\) didn't start within 300 s, waiting on .*w1-host: device sn-android is leased by job \d+ \(device held device/,
    );
    expect(kept.hosts).toBe("coordinator=old w1=old");
    expect(planted.exit, planted.said).toBe(0);
    expect(planted.said).toMatch(
      /deploy canary: w1-host device on sn-android \(job \d+\) didn't start within 300 s, waiting on .*; planted, so it doesn't count against the deploy/,
    );
    expect(planted.hosts).toBe("coordinator=new w1=new");
  }, 180_000);

  it("rolls a deploy back when its device canary exits 0 and leaves the device held back past the next check of it, and the control that reads only the exit code keeps the new bundle", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      deployed("", "held"),
      deployed("held-canary-passes", "held"),
    ]);
    expect(kept.exit).not.toBe(0);
    expect(kept.said).toMatch(
      /rolled back to the previous bundle and ledger on coordinator, w1: the canary failed: w1-host device on sn-android \(job \d+\) exited 0 and left sn-android held back for 150 s: scheduler: infrastructure failure: on w1-host, emu@sn-android still runs after systemctl --user stop/,
    );
    expect(kept.hosts).toBe("coordinator=old w1=old");
    expect(kept.ran, kept.output).toBe(true);
    expect(planted.exit, planted.said).toBe(0);
    expect(planted.hosts).toBe("coordinator=new w1=new");
    expect(planted.ran, planted.output).toBe(true);
  }, 180_000);

  it("keeps a deploy whose device canary left the device held back until the worker's next check freed it, and the control that doesn't wait for that check rolls it back", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      deployed("", "held-once"),
      deployed("held-canary-fails-at-once", "held-once"),
    ]);
    expect(kept.exit, kept.said).toBe(0);
    expect(kept.said).toMatch(
      /w1-host device on sn-android \(job \d+\) left sn-android held back, and a later check freed it: .*systemctl --user didn't say whether emu@sn-android still runs/,
    );
    expect(kept.hosts).toBe("coordinator=new w1=new");
    expect(kept.ran, kept.output).toBe(true);
    expect(planted.exit).not.toBe(0);
    expect(planted.said).toMatch(/left sn-android held back for 150 s/);
    expect(planted.hosts).toBe("coordinator=old w1=old");
    expect(planted.ran, planted.output).toBe(true);
  }, 180_000);

  it("keeps a canary queued past the deploy's own deadline for it, so the deploy still applies an excuse, and the control whose wait ends first rolls back a deploy that should have been excused", async ({
    expect,
  }) => {
    const planted = await deployed(
      "device-canary-excused,canary-ends-first",
      "device",
    );
    expect(planted.exit).not.toBe(0);
    expect(planted.said).toMatch(
      /the canary failed: w1-host device on sn-android \(job \d+\) exited 75: .*waited 150 s without starting/,
    );
    expect(planted.hosts).toBe("coordinator=old w1=old");
  }, 180_000);

  it("cancels a canary still queued at the deploy's deadline for it, and the control that leaves it queued ends it only when its client's lease lapses", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      deployed("device-canary-excused", "device"),
      deployed("device-canary-excused,overdue-canary-queued", "device"),
    ]);
    expect(kept.exit, kept.said).toBe(0);
    expect(kept.canary?.exit, kept.canary?.said).toBe(143);
    expect(planted.exit, planted.said).toBe(0);
    expect(planted.said).toMatch(/didn't start within 300 s/);
    expect(planted.canary?.exit, planted.canary?.said).toBe(75);
    expect(planted.canary?.said).toMatch(
      /its client's link to the coordinator was lost for \d+ s, .* so the job was canceled/,
    );
  }, 180_000);

  it("holds a canary only on a device lease or a low memory level, past the disk floor, memory estimates, the gate's kept slots, and the kept fast floor, and the control that holds canaries to data blockers leaves it blocked", ({
    expect,
  }) => {
    const [free, leased, low] = canaryHeld("");
    expect(free).toBeNull();
    expect(leased).toMatch(/^w1-host: device sn-android is leased by job 2/);
    expect(low).toBe("w1-host: its memory level is 10, below 40");
    expect(canaryHeld("canary-data-blockers")[0]).not.toBeNull();
  });

  it("excuses a device canary whose device an agent's job leases, but not one another canary leases, and the control that excuses no lease returns none", async ({
    expect,
  }) => {
    const { leasedBy } = await import("./scheduler/install.ts");
    const agent = holder(7, false);
    expect(leasedBy([agent], "w1", "sn-android")).toBe(
      "sn-android is leased by job 7 (device 7), an agent's run, as a device down before the switch would be",
    );
    expect(leasedBy([holder(8, true)], "w1", "sn-android")).toBeNull();
    expect(leasedBy([agent], "w2", "sn-android")).toBeNull();
    process.env.NATIVIUM_SCHEDULER_PLANT = "lease-not-excused";
    const planted = leasedBy([agent], "w1", "sn-android");
    delete process.env.NATIVIUM_SCHEDULER_PLANT;
    expect(planted).toBeNull();
  });

  it("excuses a canary only when running jobs that aren't canaries hold every slot of its worker", async ({
    expect,
  }) => {
    const { fullOf } = await import("./scheduler/install.ts");
    const worker = { name: "w1", slots: 2 };
    const agents = [holder(7, false), holder(8, false)];
    expect(fullOf(agents, worker)).toBe(
      "all 2 slots of w1 are held by job 7 (device 7), job 8 (device 8), so no canary ran there",
    );
    expect(fullOf([], { name: "w1", slots: 1 })).toBeNull();
    expect(fullOf(agents, { name: "w1", slots: 3 })).toBeNull();
    expect(fullOf(agents, { name: "w2", slots: 2 })).toBeNull();
    expect(fullOf([holder(7, false), holder(8, true)], worker)).toBeNull();
    expect(
      fullOf(
        [holder(7, false), { ...holder(8, false), state: "stopping" }],
        worker,
      ),
    ).toBeNull();
  });

  it("keeps a deploy whose one-slot worker an agent's job holds past the canary's wait, naming the job, and the control that doesn't excuse it rolls back", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      deployed("", "busy"),
      deployed("busy-slot-not-excused", "busy"),
    ]);
    expect(kept.exit, kept.said).toBe(0);
    expect(kept.said).toMatch(
      /deploy canary: w1-host background \(job \d+\) didn't start within 300 s, waiting on .*; all 1 slots of w1 are held by job \d+ \(a long compile\), so no canary ran there, so it doesn't count against the deploy/,
    );
    expect(kept.hosts).toBe("coordinator=new w1=new");
    expect(planted.exit).not.toBe(0);
    expect(planted.said).toMatch(
      /the canary failed: w1-host background \(job \d+\) didn't start within 300 s, waiting on w1-host: all 1 slots are taken by job \d+/,
    );
    expect(planted.hosts).toBe("coordinator=old w1=old");
  }, 180_000);

  it("excuses a device canary only for a device its host had down or didn't offer before the switch", async ({
    expect,
  }) => {
    const { downBefore } = await import("./scheduler/install.ts");
    expect(downBefore([offered({})], "w1", "sn-android")).toBeNull();
    expect(
      downBefore(
        [offered({ "sn-android": "adb: offline" })],
        "w1",
        "sn-android",
      ),
    ).toBe("sn-android was quarantined before the switch: adb: offline");
    expect(downBefore([offered({})], "w1", "sn-android-2")).toBe(
      "w1 didn't offer sn-android-2 before the switch",
    );
    expect(downBefore([], "w1", "sn-android")).toBe(
      "w1 was offline before the switch",
    );
  });
});
