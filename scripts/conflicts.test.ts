import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { expect, it } from "vitest";

const script = path.join(import.meta.dirname, "conflicts.ts");

function check(text: string): { status: number | null; stderr: string } {
  const file = path.join(
    mkdtempSync(path.join(os.tmpdir(), "nativium-conflicts-")),
    "NOTES.md",
  );
  writeFileSync(file, text);
  const { status, stderr } = spawnSync(process.execPath, [script, file], {
    encoding: "utf8",
  });
  return { status, stderr };
}

it("fails on a staged file with conflict markers and names the line", () => {
  const { status, stderr } = check(
    "# Notes\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> main\n",
  );
  expect(status).toBe(1);
  expect(stderr).toContain("NOTES.md:2: <<<<<<< HEAD");
  expect(stderr).toContain("NOTES.md:6: >>>>>>> main");
});

it("passes a file whose setext heading underline is seven equals signs", () => {
  expect(check("Heading\n=======\n\ntext\n").status).toBe(0);
});
