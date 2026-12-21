import { expect, it } from "vitest";
import {
  isEarlyStart,
  isHangCounted,
  isScaled,
  isUncounted,
  isWrapped,
  plantIn,
  plantsMissed,
} from "./device-plants.ts";
import { failedChecks, judge } from "./expectations.ts";

function rect(x: number, width: number) {
  return { x, y: 0, width, height: 20 };
}

it("finds a plant only in what the judge counted, so a judge that drops lines misses it", () => {
  const lines = ['+ button "planted fault"', "+ button other"];
  expect(plantIn(judge(lines, undefined).counted, "planted fault")).toBe(
    '+ button "planted fault"',
  );
  const dropped = judge(lines, {
    item: "i",
    bug: "b",
    differences: lines,
  }).counted;
  expect(plantIn(dropped, "planted fault")).toBeUndefined();
});

it("names each plant that wasn't seen, and one plant seen twice doesn't stand for the other", () => {
  expect(plantsMissed({ hang: "timed out", message: "changed" })).toEqual([]);
  expect(plantsMissed({ hang: undefined, message: "changed" })).toEqual([
    "hang",
  ]);
  expect(plantsMissed({ hang: undefined, message: undefined })).toEqual([
    "hang",
    "message",
  ]);
});

it("takes a width for the planted font size only at the planted scale", () => {
  expect(isScaled(70_049, 13_668, 41 / 8)).toBe(true);
  expect(isScaled(13_700, 13_668, 41 / 8)).toBe(false);
  expect(isScaled(0, 0, 41 / 8)).toBe(false);
});

it("takes a selection for the planted one only when it starts early and ends in place", () => {
  expect(isEarlyStart([rect(10, 100)], [rect(50, 60)], 24)).toBe(true);
  expect(isEarlyStart([rect(50, 100)], [rect(50, 60)], 24)).toBe(false);
  expect(isEarlyStart([rect(10, 60)], [rect(50, 60)], 24)).toBe(false);
  expect(isEarlyStart([], [rect(50, 60)], 24)).toBe(false);
});

it("takes a result for the planted one only when it wraps the right value, not when the drive failed", () => {
  expect(isWrapped({ planted: 42 }, 42)).toBe(true);
  expect(isWrapped("Error: the drive timed out", 42)).toBe(false);
  expect(isWrapped({ planted: 41 }, 42)).toBe(false);
});

it("finds the counter's plant only in a counted line that names the count, and the judge gets that line", () => {
  const printed = [
    String.raw`  find(".count")?.textContent.replaceAll(/\s+/g, " ").trim() ?? null: wanted 1, got 0`,
    "  step 3 of 3 failed",
    "counter dev FAILED",
  ];
  const lines = failedChecks("counter", printed);
  expect(lines).toHaveLength(3);
  expect(
    judge(lines, undefined).counted.some((line) => isUncounted(line)),
  ).toBe(true);
  expect(isUncounted("step 3 of 3 failed")).toBe(false);
  expect(isUncounted('find("h1")?.textContent: wanted 1, got 0')).toBe(false);
});

it("finds the planted hang only when its timeout was counted", () => {
  const line = "harness: timeout, Chromium 0";
  expect(isHangCounted("timeout", [line])).toBe(true);
  expect(isHangCounted("timeout", [])).toBe(false);
  expect(isHangCounted(0, [line])).toBe(false);
});
