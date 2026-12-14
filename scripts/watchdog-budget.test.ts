import { expect, it } from "vitest";
import type { Running } from "./watchdog-budget.ts";
import { nextBudget } from "./watchdog-budget.ts";

const IDLE = { budget: 60_000, at: "after a test" };

it("waits for the slowest concurrent test still running before it counts idle time", () => {
  const running: Running = new Map([
    ["render", { deadline: 1000 + 630_000, at: "renders kit" }],
  ]);
  expect(nextBudget(running, 1000 + 5000, IDLE)).toEqual({
    budget: 625_000,
    at: "renders kit",
  });
  running.delete("render");
  expect(nextBudget(running, 1000 + 5000, IDLE)).toEqual(IDLE);
});
