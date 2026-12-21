import process from "node:process";
import { describe, it } from "vitest";
import { hasSystemd } from "./scheduler-systemd-fixture.ts";
import { endsHeld, oneBadAnswer } from "./scheduler-unlisted-fixture.ts";

process.env.NATIVIUM_AGENT ??= "scheduler-held";

describe("a job whose processes nobody can list", () => {
  if (hasSystemd)
    endsHeld([
      ["limit", "systemd"],
      ["unreadable", "systemd"],
    ]);

  it.runIf(hasSystemd)(
    "keeps its own exit code after systemctl exits 0 once with no state or with one the worker doesn't know, and the control that takes both for gone ends the job",
    { timeout: 120_000 },
    async ({ expect }) => {
      const plant = "unlisted-state-as-gone";
      const [empty, unknown, plantedEmpty, plantedUnknown] = await Promise.all([
        oneBadAnswer("", "systemd", { state: "" }),
        oneBadAnswer("", "systemd", { state: "refreshing" }),
        oneBadAnswer(plant, "systemd", { state: "" }),
        oneBadAnswer(plant, "systemd", { state: "refreshing" }),
      ]);
      for (const kept of [empty, unknown])
        expect(kept.exit, kept.output).toBe(3);
      for (const planted of [plantedEmpty, plantedUnknown])
        expect(planted.exit, planted.output).toBe(75);
    },
  );
});
