import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { expect, it } from "vitest";

const script = path.join(import.meta.dirname, "infra-exit.ts");

function run(source: string): { status: number | null; output: string } {
  const result = spawnSync(
    process.execPath,
    [script, process.execPath, "-e", source],
    { encoding: "utf8" },
  );
  return { status: result.status, output: result.stdout + result.stderr };
}

it("exits 75 naming the full disk when the command fails on one, and keeps an ordinary failure and a pass as they were", () => {
  const full = run(
    `console.error("error: failed to build archive at \`/tmp/x.a\`: No space left on device (os error 28)"); process.exit(101)`,
  );
  expect(full.status).toBe(75);
  expect(full.output).toContain("No space left on device");
  expect(full.output).toMatch(
    /infrastructure failure: the disk that holds \S+ is full \(\d+\.\d MB free\)/,
  );
  const red = run(
    `console.error("error[E0308]: mismatched types"); process.exit(101)`,
  );
  expect(red.status).toBe(101);
  expect(red.output).toContain("mismatched types");
  expect(red.output).not.toContain("infrastructure failure");
  const green = run(`console.log("built")`);
  expect(green).toEqual({ status: 0, output: "built\n" });
});

it("runs each command of pnpm compile-hosts under it", () => {
  const { scripts } = JSON.parse(
    readFileSync(path.join(import.meta.dirname, "..", "package.json"), "utf8"),
  ) as { scripts: Record<string, string> };
  const commands = scripts["compile-hosts"]?.split(" && ") ?? [];
  expect(commands.length).toBeGreaterThan(0);
  for (const command of commands)
    expect(command).toMatch(/^node scripts\/infra-exit\.ts /);
});
