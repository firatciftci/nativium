import { expect, it } from "vitest";
import { pageOf } from "#data";

it.each([
  ["/(app)", "", "/"],
  ["/(app)", "/shop", "/shop"],
  ["/", "", "/"],
  ["/(app)/posts/(list)", "", "/posts"],
])("gives route %s under '%s' the address %s", (id, base, page) => {
  expect(pageOf(id, base)).toBe(page);
});
