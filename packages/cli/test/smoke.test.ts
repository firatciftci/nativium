import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, expect, it } from "vitest";
import { ENV } from "./frameworks/harness.ts";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const fixtures = new URL("../../core/test/fixtures/", import.meta.url);
mkdirSync(fileURLToPath(new URL(".scratch", fixtures)), { recursive: true });
const root = mkdtempSync(
  fileURLToPath(new URL(".scratch/dev-smoke-", fixtures)),
);
cpSync(fileURLToPath(new URL("errors", fixtures)), root, { recursive: true });

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

async function smoke(): Promise<{ code: number; output: string }> {
  try {
    const { stdout, stderr } = await promisify(execFile)(
      process.execPath,
      [CLI, "smoke", "--port", "0"],
      { cwd: root, env: ENV, timeout: 120_000 },
    );
    return { code: 0, output: `${stdout}${stderr}` };
  } catch (error) {
    const failed = error as { code: number; stdout: string; stderr: string };
    return { code: failed.code, output: `${failed.stdout}${failed.stderr}` };
  }
}

it("starts dev, checks the app headless, stops, and fails on an uncaught error", async () => {
  const failed = await smoke();
  expect(failed.code).toBe(1);
  expect(failed.output).toContain(
    "headless: logged an error: Uncaught Error: boom!",
  );
  writeFileSync(
    `${root}/main.ts`,
    "document.body.innerHTML = `<p>errors</p>`;\n",
  );
  const passed = await smoke();
  expect(passed.output).toMatch(/verify: 0 problems on headless/);
  expect(passed.code).toBe(0);
}, 300_000);
