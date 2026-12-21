import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const repo = path.resolve(import.meta.dirname, "..");

it("fast.ts hands its steps the environment it was given", () => {
  const source = readFileSync(path.join(repo, "scripts", "fast.ts"), "utf8");
  expect(source).not.toMatch(/\benv\s*:/);
  expect(source).not.toMatch(/process\.env\.\w+\s*=[^=]/);
});
