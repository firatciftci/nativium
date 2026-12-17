import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("every NOTES.md heading appears once and has an entry", () => {
  const lines = readFileSync(
    new URL("../NOTES.md", import.meta.url),
    "utf8",
  ).split("\n");
  const seen = new Set<string>();
  const repeated: Array<string> = [];
  const empty: Array<string> = [];
  for (const [index, line] of lines.entries()) {
    if (!line.startsWith("### ")) continue;
    if (seen.has(line)) repeated.push(line);
    seen.add(line);
    const next = lines
      .slice(index + 1)
      .find((candidate) => candidate.trim() !== "");
    if (next == null || next.startsWith("#")) empty.push(line);
  }
  expect(repeated).toEqual([]);
  expect(empty).toEqual([]);
});
