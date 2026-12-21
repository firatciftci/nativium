import { describe, it } from "vitest";
import { deployed } from "./scheduler-canary-fixture.ts";

describe("the scheduler", () => {
  it("rolls a deploy back, restoring the ledger it backed up, when its migration breaks status, and the control without the rollback leaves status broken", async ({
    expect,
  }) => {
    const [kept, planted] = await Promise.all([
      deployed("", "migration"),
      deployed("no-rollback", "migration"),
    ]);
    expect(kept.exit, kept.said).not.toBe(0);
    expect(kept.said).toMatch(
      /rolled back to the previous bundle and ledger on coordinator, w1: the canary failed: .*status/,
    );
    expect(kept.ran, kept.said).toBe(true);
    expect(planted.said).toMatch(
      /deploy of \S+ failed: the canary failed: .*status/,
    );
    expect(planted.output).toMatch(
      /infrastructure failure: submitting to the scheduler coordinator at \S+ failed/,
    );
  }, 180_000);
});
