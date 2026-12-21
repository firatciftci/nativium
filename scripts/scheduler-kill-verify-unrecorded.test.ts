import { describe, it } from "vitest";
import { available, unrecordedLauncher } from "./scheduler-launch-fixture.ts";

describe("the scheduler's kills", () => {
  for (const launch of ["group", "systemd", "ssh"] as const) {
    it.runIf(available[launch])(
      `ends a launcher whose job is never recorded without running the job's command, whether its worker died or lives on, and the control without a bound leaves it waiting on a living worker while the control that starts a command before its record runs it, launched by ${launch}`,
      { timeout: 180_000 },
      async ({ expect }) => {
        const [died, lives, planted, unheld] = await Promise.all([
          unrecordedLauncher("die-unrecorded", launch),
          unrecordedLauncher("never-record", launch),
          unrecordedLauncher("never-record,unbounded-record-wait", launch),
          unrecordedLauncher("never-record,launch-before-record", launch),
        ]);
        expect(died).toEqual({ hasEnded: true, hasRun: false });
        expect(lives).toEqual({ hasEnded: true, hasRun: false });
        expect(planted).toEqual({ hasEnded: false, hasRun: false });
        expect(unheld.hasRun).toBe(true);
      },
    );
  }
});
