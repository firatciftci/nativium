import process from "node:process";
import { describe, it } from "vitest";
import { SUPERVISORS } from "./scheduler-systemd-fixture.ts";
import { oneBadAnswer } from "./scheduler-unlisted-fixture.ts";

process.env.NATIVIUM_AGENT ??= "scheduler-held";

describe("a job whose processes nobody can list", () => {
  it.for(SUPERVISORS)(
    "keeps its own exit code after one failed answer, and the control that reads it as gone ends the job: %s",
    async (supervisor, { expect }) => {
      const plant =
        supervisor === "group"
          ? "ps-error-as-gone"
          : "failed-systemctl-as-gone";
      const [kept, planted] = await Promise.all([
        oneBadAnswer("", supervisor),
        oneBadAnswer(plant, supervisor),
      ]);
      expect(kept.exit, kept.output).toBe(3);
      expect(planted.exit, planted.output).toBe(75);
    },
  );

  it.runIf(process.platform === "linux").for(SUPERVISORS)(
    "keeps its own exit code when its worker was frozen past the time limit of the question whether it runs, and the control that takes the late answer for a no ends the job: %s",
    { timeout: 120_000 },
    async (supervisor, { expect }) => {
      const plant =
        supervisor === "group"
          ? "late-check-as-gone"
          : "failed-systemctl-as-gone";
      const [kept, planted] = await Promise.all([
        oneBadAnswer("", supervisor, { isFrozen: true }),
        oneBadAnswer(plant, supervisor, { isFrozen: true }),
      ]);
      expect(kept.exit, kept.output).toBe(3);
      expect(planted.exit, planted.output).toBe(75);
    },
  );
});
