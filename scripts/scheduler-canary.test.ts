import { describe, it } from "vitest";
import { canaryInside, deployed } from "./scheduler-canary-fixture.ts";

describe("the scheduler", () => {
  it("runs a deploy's canaries inside the gate job that holds a one-slot gate worker without waiting on its own slot, printing each canary's host, class, and job, and the controls that submit a canary there waits and that leave them unprinted show neither", async ({
    expect,
  }) => {
    const [kept, planted, unlogged] = await Promise.all([
      canaryInside(""),
      canaryInside("canary-own-slot,full-worker-awaited"),
      canaryInside("canary-unlogged"),
    ]);
    expect(kept.result, kept.output).toBe("passed");
    expect(kept.output).toContain(
      "deploy canary: g-host gate is the deploy's own job 1, which holds its one slot and kept running through the switch",
    );
    for (const klass of ["background", "fast", "gate"])
      expect(kept.output).toMatch(
        new RegExp(
          String.raw`deploy canary: w1-host ${klass} ran as job \d+, exit 0`,
        ),
      );
    expect(planted.result).toBe("waited on itself");
    expect(unlogged.result, unlogged.output).toBe("passed");
    expect(unlogged.output).not.toContain("ran as job");
  }, 60_000);

  it("rolls a deploy back on every host when a canary job can't run on a worker of the new bundle, naming the canary and what it waited on, and the controls without the rollback and without canaries leave the broken bundle, and the one that names the drain hides the cause", async ({
    expect,
  }) => {
    const [kept, planted, unnamed, uncanaried] = await Promise.all([
      deployed("", "worker"),
      deployed("no-rollback", "worker"),
      deployed("canary-drain-reason", "worker"),
      deployed("no-canary", "worker"),
    ]);
    expect(kept.exit, kept.said).not.toBe(0);
    expect(kept.said).toMatch(
      /deploy of new rolled back to the previous bundle and ledger on coordinator, w1: the canary failed: w1-host \w+ \(job \d+\) didn't start within 300 s, waiting on .*w1-host: its worker hasn't polled/,
    );
    expect(kept.hosts).toBe("coordinator=old w1=old");
    expect(kept.ran).toBe(true);
    expect(planted.said).toMatch(
      /deploy of new failed: the canary failed: w1-host \w+ \(job \d+\) didn't start within/,
    );
    expect(planted.hosts).toBe("coordinator=new w1=new");
    expect(uncanaried.exit, uncanaried.said).toBe(0);
    expect(uncanaried.hosts).toBe("coordinator=new w1=new");
    expect(unnamed.said).toContain(
      "waiting on the scheduler is draining for a deploy",
    );
    expect(unnamed.ran, unnamed.output).toBe(true);
  }, 180_000);
});
