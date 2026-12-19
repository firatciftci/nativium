import { INTL_APIS } from "@nativium/core/internal/build";
import { expect, it } from "vitest";
import { intlSource } from "@nativium/vite/internal/intl";

it("writes the Intl polyfill table in a fixed order, so the dev engine is the same on every build", async () => {
  const source = await intlSource(["en"]);
  const checks = /checks: \{ (.*?) \}, runs/s.exec(source)?.[1] ?? "";
  const names = [...checks.matchAll(/"(\w+)": \(\) =>/g)].map(
    ([, name]) => name,
  );
  const imports = [...source.matchAll(/shouldPolyfill as check(\d+)/g)].map(
    ([, index]) => Number(index),
  );
  expect(names).toEqual(INTL_APIS.map((spec) => spec.name));
  expect(imports).toEqual(imports.toSorted((a, b) => a - b));
});
