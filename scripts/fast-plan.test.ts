import { describe, expect, it } from "vitest";
import { partBudget, partPlan } from "./fast-plan.ts";

describe("the fast suite's memory plan", () => {
  const muktedir = { capacity: 15_720, reserve: 9000 };

  it("requests the host's gate reservation for a gate part and what's left for an agent part, up to what the part wants", () => {
    expect(partBudget(muktedir, "linux", true)).toBe(9000);
    expect(partBudget(muktedir, "linux", false)).toBe(6720);
    expect(partBudget({ capacity: 20_000, reserve: 7998 }, "mac", false)).toBe(
      5600,
    );
    expect(partBudget({ capacity: 16_384, reserve: 0 }, "linux", false)).toBe(
      8192,
    );
    expect(partBudget({ capacity: 16_384, reserve: 0 }, "mac", true)).toBe(
      16_384,
    );
  });

  it("sizes Vitest workers and Cargo jobs so the part's model fits the budget it was granted", () => {
    expect(partPlan(6000, "linux", 24)).toEqual({ workers: 2, cargoJobs: 2 });
    expect(partPlan(9000, "linux", 24)).toEqual({ workers: 4, cargoJobs: 3 });
    expect(partPlan(5600, "mac", 12)).toEqual({ workers: 4, cargoJobs: 1 });
    expect(partPlan(7998, "full", 12)).toEqual({ workers: 3, cargoJobs: 2 });
  });

  it("never runs fewer than one worker or more than the host's cores allow", () => {
    expect(partPlan(1000, "linux", 24)).toEqual({ workers: 1, cargoJobs: 1 });
    expect(partPlan(64_000, "linux", 8)).toEqual({ workers: 7, cargoJobs: 8 });
  });
});
