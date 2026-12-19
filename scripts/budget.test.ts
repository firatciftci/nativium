import { describe, expect, it, vi } from "vitest";
import { fastBudget, partBudget } from "./budget.ts";

describe("the fast suite's memory budget", () => {
  it("gives the gate's Linux part every worker muktedir's measured memory allows", () => {
    expect(fastBudget(15_360, 23, "linux", true)).toEqual({
      workers: 13,
      budget: 14_900,
    });
  });

  it("keeps the gate's Mac part at Karger's cores while its peak fits", () => {
    expect(fastBudget(16_384, 11, "mac", true)).toEqual({
      workers: 11,
      budget: 13_650,
    });
  });

  it("holds an agent's run to half the heavy capacity", () => {
    expect(fastBudget(16_384, 4, "mac", false)).toEqual({
      workers: 4,
      budget: 5600,
    });
    expect(fastBudget(16_384, 23, "mac", false)).toEqual({
      workers: 6,
      budget: 7900,
    });
    expect(fastBudget(15_360, 8, "linux", false)).toEqual({
      workers: 2,
      budget: 7200,
    });
    for (const capacity of [15_360, 16_384, 24_576, 64_000]) {
      for (const part of ["mac", "linux"] as const)
        expect(
          fastBudget(capacity, 64, part, false).budget,
        ).toBeLessThanOrEqual(capacity / 2);
    }
  });

  it("never gives the gate a budget above the capacity", () => {
    for (const capacity of [8192, 15_360, 16_384, 24_576]) {
      for (const part of ["mac", "linux"] as const)
        expect(fastBudget(capacity, 64, part, true).budget).toBeLessThanOrEqual(
          capacity,
        );
    }
  });

  it("runs one worker when even one does not fit", () => {
    expect(fastBudget(4096, 8, "linux", false).workers).toBe(1);
  });

  it("keeps a gate part's width and requests at most the host's gate reservation, and the control that ignores the reservation requests the whole part", () => {
    const muktedir = { capacity: 15_720, reserve: 11_000, cpus: 24 };
    expect(partBudget(muktedir, "linux", true)).toEqual({
      workers: 14,
      budget: 11_000,
    });
    expect(partBudget(muktedir, "linux", false).budget).toBeLessThanOrEqual(
      muktedir.capacity - muktedir.reserve,
    );
    vi.stubEnv("NATIVIUM_SCHEDULER_PLANT", "gate-past-reserve");
    expect(partBudget(muktedir, "linux", true).budget).toBeGreaterThan(
      muktedir.reserve,
    );
    vi.unstubAllEnvs();
  });
});
