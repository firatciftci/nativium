import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import type { Step } from "./fast-steps.ts";
import { VITEST } from "./fast-steps.ts";
import { declarationOf } from "./test-environment.ts";

export const repo = path.resolve(import.meta.dirname, "..");
const declaration = declarationOf(repo);
const outputs = JSON.parse(
  readFileSync(path.join(repo, "tools", "test-outputs.json"), "utf8"),
) as Record<string, Record<string, string>>;
export const FILES: Record<string, string> = {
  "package.json": JSON.stringify({ name: "fixture", type: "module" }),
  "pnpm-lock.yaml": "lock",
  "tools/test-environment.json": JSON.stringify({
    ...declaration,
    declared: [...declaration.declared, "FIXTURE_FLAG"],
  }),
  "tools/test-outputs.json": JSON.stringify({
    ...outputs,
    checkout: { ".nativium": "the test cache's traces" },
    checkoutFiles: {},
  }),
  "tsconfig.json": "{}",
  "vitest.config.ts": `import { defineConfig } from "vitest/config";
export default defineConfig({
  cacheDir: ".vite",
  test: {
    include: ["test/*.test.ts"],
    globalSetup: ["setup.ts"],
    setupFiles: [${JSON.stringify(path.join(repo, "scripts/test-trace-setup.ts"))}],
  },
});
`,
  "setup.ts": `import type { TestProject } from "vitest/node";
export default function setup({ provide }: TestProject): void {
  provide("greeting" as never, "hello" as never);
}
`,
  "src/value.ts": "export const value = 1;\n",
  "fixtures/data.txt": "data",
  "fixtures/list/one.txt": "one",
  "test/module.test.ts": `import { expect, it } from "vitest";
import { value } from "../src/value.ts";
it("imports", () => { expect(value).toBeGreaterThan(0); });
`,
  "test/read.test.ts": `import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
it("reads", () => { expect(readFileSync("fixtures/data.txt", "utf8")).not.toBe(""); });
`,
  "test/list.test.ts": `import { readdirSync } from "node:fs";
import { expect, it } from "vitest";
it("lists", () => { expect(readdirSync("fixtures/list").length).toBeGreaterThan(0); });
`,
  "test/variable.test.ts": `import process from "node:process";
import { expect, it } from "vitest";
it("reads a variable", () => { expect(process.env.FIXTURE_FLAG ?? "").not.toBe("broken"); });
`,
  "test/inject.test.ts": `import { expect, inject, it } from "vitest";
it("injects", () => { expect(inject("greeting" as never)).toBe("hello"); });
`,
  "test/plain.test.ts": `import { expect, it } from "vitest";
it("adds", () => { expect(1 + 1).toBe(2); });
`,
};

export function project(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-fixture-"));
  for (const [name, text] of Object.entries(FILES)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  }
  symlinkSync(path.join(repo, "node_modules"), path.join(root, "node_modules"));
  writeFileSync(
    path.join(root, ".gitignore"),
    "node_modules\n.vite\n.nativium\n",
  );
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["add", "-A"], { cwd: root });
  return root;
}

export function cache(
  root: string,
  store: string,
  extra: Record<string, string> = {},
  { command, args }: Step = VITEST,
): { status: number | null; output: string } {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env))
    if (
      value != null &&
      !/^(?:VITEST|NATIVIUM_TEST_(?!FORBIDDEN$|COORDINATOR_PORT$)|NATIVIUM_FAST_PART$|NODE_OPTIONS$)/.test(
        name,
      )
    )
      env[name] = value;
  const { status, stdout, stderr } = spawnSync(
    command,
    args.map((arg) =>
      arg.startsWith("scripts/") ? path.join(repo, arg) : arg,
    ),
    {
      cwd: root,
      encoding: "utf8",
      timeout: 120_000,
      env: {
        ...env,
        NATIVIUM_TEST_STORE: store,
        NATIVIUM_TEST_AUDIT: "0",
        FIXTURE_FLAG: "on",
        ...extra,
      },
    },
  );
  return { status, output: `${stdout}\n${stderr}` };
}
