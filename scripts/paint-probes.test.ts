import { expect, it } from "vitest";
import { isEveryProbeRight, measuredProbes } from "./paint-probes.ts";

const TAGS = ['<div class="probe thin">', '<ul class="probe list">'];

function lines(wanted: Array<number>, got: Array<number>): Array<string> {
  return measuredProbes(
    TAGS,
    wanted,
    got,
    (index, [marker, probe], [gotMarker, other]) =>
      `probe ${index}: ${Math.abs(probe - marker - (other - gotMarker))} wrong of 100 device pixels`,
  );
}

it("passes only when every probe the page declares was measured with no wrong pixel", () => {
  expect(isEveryProbeRight(lines([10, 20, 30], [0, 10, 20]))).toBe(true);
  expect(isEveryProbeRight(lines([10, 20, 30], [0, 10, 25]))).toBe(false);
});

it.each([
  ["the device", [10, 20, 30], [0, 10]],
  ["the browser", [10, 20], [0, 10, 20]],
  ["either side", [10, 20], [0, 10]],
])("fails a probe %s didn't measure, by name", (_side, wanted, got) => {
  const found = lines(wanted, got);
  expect(found).toEqual([
    "probe 0: 0 wrong of 100 device pixels",
    'probe 1: not measured: <ul class="probe list">',
  ]);
  expect(isEveryProbeRight(found)).toBe(false);
});
