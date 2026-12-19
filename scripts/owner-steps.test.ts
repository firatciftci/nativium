import { readFileSync } from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { expect, it } from "vitest";
import { OWNER_STEPS, ownerStep } from "./owner-steps.ts";

const root = path.resolve(import.meta.dirname, "..");
const CHECKS = ["tools/dev-check/check.ts", "tools/push-check/check.ts"];

it("fails an owner step at once without a terminal, and names the flag", async () => {
  const input = new PassThrough();
  input.end();
  await expect(ownerStep("dev-check reopen", input)).rejects.toThrow(
    /--unattended/,
  );
});

it("asks the owner only through the list of owner steps, and uses every step in it", () => {
  const sources = CHECKS.map((file) =>
    readFileSync(path.join(root, file), "utf8"),
  );
  for (const source of sources)
    expect(source).not.toMatch(/readline|createInterface/);
  const unused = Object.keys(OWNER_STEPS).filter((step) =>
    sources.every((source) => !source.includes(JSON.stringify(step))),
  );
  expect(unused).toEqual([]);
});
