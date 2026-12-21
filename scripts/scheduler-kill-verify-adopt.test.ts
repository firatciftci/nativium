import { describe, it } from "vitest";
import { available, interruptedLaunch } from "./scheduler-launch-fixture.ts";

describe("the scheduler's kills", () => {
  for (const launch of ["group", "systemd", "ssh"] as const) {
    it.runIf(available[launch])(
      `adopts a job whose worker died after recording it and before the coordinator heard of it, so the first attempt runs to its end and no second one starts, and the controls that ignore the record or give it up as lost each run a second attempt, launched by ${launch}`,
      { timeout: 180_000 },
      async ({ expect }) => {
        const [kept, ignored, lost] = await Promise.all([
          interruptedLaunch("die-recorded", "", launch),
          interruptedLaunch("die-recorded", "no-adoption", launch),
          interruptedLaunch("die-recorded", "recorded-as-lost", launch),
        ]);
        expect([kept, ignored, lost].map(({ hasDied }) => hasDied)).toEqual([
          true,
          true,
          true,
        ]);
        expect(kept.exit, kept.output).toBe(0);
        expect(kept.output).not.toContain("attempt 2");
        expect(kept.attempts).toBe("start end");
        for (const planted of [ignored, lost]) {
          expect(planted.output).toContain("attempt 2");
          expect(planted.attempts).toMatch(/^start start/);
        }
      },
    );
  }
});
