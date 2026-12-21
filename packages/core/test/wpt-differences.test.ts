import { expect, it } from "vitest";
import { wptDifferences } from "./wasm-wpt.ts";

it("skips Chromium's result for an oracle-unstable case but still requires the engine to pass it", () => {
  const unstable = new Set(["varies"]);
  const chromium = {
    status: 0,
    tests: [
      ["varies", 1, "rounded down"],
      ["steady", 0, null],
    ] satisfies Array<[string, number, string | null]>,
  };
  expect(
    wptDifferences(
      {
        status: 0,
        tests: [
          ["varies", 0, null],
          ["steady", 0, null],
        ],
      },
      chromium,
      unstable,
    ),
  ).toEqual([]);
  expect(
    wptDifferences(
      {
        status: 0,
        tests: [
          ["varies", 1, "frame 0"],
          ["steady", 1, "broke"],
        ],
      },
      chromium,
      unstable,
    ),
  ).toEqual([
    "varies: the engine must pass, and only Chromium's result is oracle-unstable (frame 0)",
    "steady: FAIL, Chromium PASS (broke)",
  ]);
  expect(
    wptDifferences(
      { status: 0, tests: [["steady", 0, null]] },
      chromium,
      unstable,
    ),
  ).toEqual([
    "varies: the engine must pass, and only Chromium's result is oracle-unstable (missing)",
  ]);
  expect(
    wptDifferences(
      {
        status: 0,
        tests: [
          ["varies", 0, null],
          ["steady", 0, null],
        ],
      },
      chromium,
    ),
  ).toEqual(["varies: PASS, Chromium FAIL ()"]);
});

it("fails a file Chromium never finished, even when the engine reports the same nothing", () => {
  const nothing = { status: "timeout" as const, tests: [] };
  expect(wptDifferences(nothing, nothing)).toEqual([
    "Chromium never finished this file, so there is no result to match",
  ]);
});
