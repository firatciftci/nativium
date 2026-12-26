import { describe, it } from "vitest";
import {
  available,
  interruptedLaunch,
  unrecordedLauncher,
} from "./scheduler-launch-fixture.ts";

describe("the scheduler's kills", () => {
  for (const launch of ["group", "systemd", "ssh"] as const) {
    it.runIf(available[launch])(
      `never start the command of a job whose worker died between launching it and recording it, so its retry runs alone launched by ${launch}, and the control that starts a command before its record runs both attempts at once`,
      { timeout: 180_000 },
      async ({ expect }) => {
        const [kept, planted] = await Promise.all([
          interruptedLaunch("die-unrecorded", "", launch),
          interruptedLaunch("die-unrecorded", "launch-before-record", launch),
        ]);
        expect([kept.hasDied, planted.hasDied]).toEqual([true, true]);
        expect(kept.output).toContain("attempt 2");
        expect(kept.exit, kept.output).toBe(0);
        expect(kept.attempts).toBe("start end");
        expect(planted.attempts).toMatch(/^start start/);
      },
    );

    it.runIf(available[launch])(
      `ends a launcher whose job's record names another process and unit, without running the job's command, and the control that takes any record runs it; both arms drop the watch that ends a job no worker supervises for 15 s, which a stalled machine reaches, launched by ${launch}`,
      { timeout: 180_000 },
      async ({ expect }) => {
        const [kept, planted] = await Promise.all([
          unrecordedLauncher("never-record,no-orphan-watch", launch, true),
          unrecordedLauncher(
            "never-record,no-orphan-watch,any-record-starts",
            launch,
            true,
          ),
        ]);
        expect(kept).toEqual({ hasEnded: true, hasRun: false });
        expect(planted).toEqual({ hasEnded: false, hasRun: true });
      },
    );
  }
});
