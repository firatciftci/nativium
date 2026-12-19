import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { expect, it } from "vitest";
import { VOLATILE } from "./test-store.ts";

const repo = path.resolve(import.meta.dirname, "..");
const KEYED = new Set(["SN_HEAVY_LOCK", "NODE_OPTIONS"]);

function unkeyed(names: Array<string>): Array<string> {
  return names.filter((name) => !VOLATILE.test(name) && !KEYED.has(name));
}

it("heavy.ts gives its job no variable that is neither volatile nor keyed", () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "nativium-environment-"));
  try {
    const passed: Record<string, string> = {};
    for (const [name, value] of Object.entries(process.env))
      if (value != null && !name.startsWith("SN_HEAVY_")) passed[name] = value;
    passed.HOME = home;
    passed.SN_HEAVY_MEMORY = "1000";
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [
        "scripts/heavy.ts",
        "--mem=100",
        process.execPath,
        "-e",
        "process.stdout.write(JSON.stringify(process.env))",
      ],
      { cwd: repo, env: passed, encoding: "utf8", timeout: 60_000 },
    );
    expect(status, stderr).toBe(0);
    const seen = JSON.parse(stdout) as Record<string, string>;
    expect(
      unkeyed(Object.keys(seen).filter((name) => seen[name] !== passed[name])),
    ).toEqual([]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

it("fast.ts hands its steps the environment it was given", () => {
  const source = readFileSync(path.join(repo, "scripts", "fast.ts"), "utf8");
  expect(source).not.toMatch(/\benv\s*:/);
  expect(source).not.toMatch(/process\.env\.\w+\s*=[^=]/);
});
