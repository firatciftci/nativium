import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");

it("takes every dev app id in the device scripts from devAppId(), never a literal", () => {
  const offending: Array<string> = [];
  const files = readdirSync(path.join(root, "scripts"), {
    recursive: true,
    encoding: "utf8",
  });
  for (const file of files) {
    if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
    const text = readFileSync(path.join(root, "scripts", file), "utf8");
    if (/dev\.nativium\.devapp|\bDEV_APP\b/.test(text)) offending.push(file);
  }
  expect(offending).toEqual([]);
});
