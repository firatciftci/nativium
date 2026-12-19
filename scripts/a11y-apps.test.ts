import { expect, it } from "vitest";
import { alignReads } from "./a11y-apps.ts";

it("compares two reads cut off at their limit only up to the end they share", () => {
  const reference = ["read 3:", "  > a", "  > b", "  > c"];
  const actual = ["read 3:", "  > b", "  > c", "  > d"];
  expect(alignReads(reference, actual)).toEqual([
    ["read 3:", "  > a", "  > b", "  > c"],
    ["read 3:", "  > b", "  > c"],
  ]);
  const short = ["read 3:", "  > a", "  > b"];
  expect(alignReads(short, actual)).toEqual([short, actual]);
});
