import process from "node:process";
import { describe, it } from "vitest";
import { strayAfterCut } from "./scheduler-held-fixture.ts";
import { endsHeld } from "./scheduler-unlisted-fixture.ts";

process.env.NATIVIUM_AGENT ??= "scheduler-held";

describe("a job whose processes nobody can list", () => {
  endsHeld([
    ["limit", "group"],
    ["cancel", "group"],
    ["restart", "group"],
  ]);

  it(
    "has every process killed though its worker was frozen during a listing, which cut that answer off, and the control that takes the cut answer for a whole one leaves one running",
    { timeout: 120_000 },
    async ({ expect }) => {
      const [kept, planted] = await Promise.all([
        strayAfterCut("", "processes"),
        strayAfterCut("cut-as-whole", "processes"),
      ]);
      expect(kept.left, kept.output).toEqual([]);
      expect(planted.left, planted.output).toHaveLength(1);
    },
  );
});
