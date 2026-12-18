import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { expect, it } from "vitest";

const repo = path.resolve(import.meta.dirname, "..");
const FILES: Record<string, string> = {
  "package.json": JSON.stringify({ name: "fixture", type: "module" }),
  "pnpm-lock.yaml": "lock",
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

function project(): string {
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

function cache(
  root: string,
  store: string,
  extra: Record<string, string> = {},
): { status: number | null; output: string } {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env))
    if (
      value != null &&
      !/^(?:VITEST|NATIVIUM_TEST_|NATIVIUM_FAST_PART$|NODE_OPTIONS$)/.test(name)
    )
      env[name] = value;
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [path.join(repo, "scripts/test-cache.ts")],
    {
      cwd: root,
      encoding: "utf8",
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

function run(root: string, store: string, flag = "on"): Array<string> {
  const { status, output } = cache(root, store, { FIXTURE_FLAG: flag });
  expect(status, output).toBe(0);
  const { ran } = JSON.parse(
    readFileSync(path.join(root, ".nativium/test-cache/last-run.json"), "utf8"),
  ) as { ran: Array<string> };
  return ran.toSorted((left, right) => left.localeCompare(right));
}

it(
  "reruns exactly the tests whose inputs a planted change touched",
  { timeout: 240_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    const all = Object.keys(FILES)
      .filter((name) => name.startsWith("test/"))
      .toSorted((left, right) => left.localeCompare(right));
    const always = ["test/inject.test.ts"];
    expect(run(root, store)).toEqual(all);
    expect(run(root, store)).toEqual(always);
    const planted: Array<[string, () => void, Array<string>]> = [
      [
        "a module's source",
        () =>
          writeFileSync(
            path.join(root, "src/value.ts"),
            "export const value = 2;\n",
          ),
        ["test/module.test.ts"],
      ],
      [
        "a file a test read",
        () => writeFileSync(path.join(root, "fixtures/data.txt"), "changed"),
        ["test/read.test.ts"],
      ],
      [
        "a file added to a listed folder",
        () => writeFileSync(path.join(root, "fixtures/list/two.txt"), "two"),
        ["test/list.test.ts"],
      ],
      [
        "the lockfile",
        () => writeFileSync(path.join(root, "pnpm-lock.yaml"), "lock 2"),
        all,
      ],
      [
        "the vitest config",
        () =>
          writeFileSync(
            path.join(root, "vitest.config.ts"),
            `${FILES["vitest.config.ts"]}\n`,
          ),
        all,
      ],
    ];
    for (const [, plant, expected] of planted) {
      plant();
      expect(run(root, store)).toEqual(
        [...new Set([...expected, ...always])].toSorted((left, right) =>
          left.localeCompare(right),
        ),
      );
    }
    const elsewhere = project();
    expect(run(elsewhere, store)).not.toContain("test/plain.test.ts");
    expect(run(root, store, "off")).toEqual([
      "test/inject.test.ts",
      "test/variable.test.ts",
    ]);
  },
);

it(
  "fails a part in which a whole test file skips, and never reuses a skipped file",
  { timeout: 120_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    writeFileSync(
      path.join(root, "test/skipped.test.ts"),
      `import { expect, it } from "vitest";
it.skipIf(true)("needs another platform", () => { expect(1).toBe(1); });
`,
    );
    const failing = cache(root, store, { NATIVIUM_FAST_PART: "linux" });
    expect(failing.status).toBe(1);
    expect(failing.output).toContain(
      "skipped file: test/skipped.test.ts skipped every test in the linux part",
    );
    expect(cache(root, store).status).toBe(0);
    expect(run(root, store)).toContain("test/skipped.test.ts");
  },
);

it("never reuses a file whose run left no trace", { timeout: 120_000 }, () => {
  const root = project();
  const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
  writeFileSync(
    path.join(root, "vitest.config.ts"),
    FILES["vitest.config.ts"]?.replace(/ {4}setupFiles: .*\n/, "") ?? "",
  );
  const all = Object.keys(FILES)
    .filter((name) => name.startsWith("test/"))
    .toSorted((left, right) => left.localeCompare(right));
  expect(run(root, store)).toEqual(all);
  expect(run(root, store)).toEqual(all);
});

it(
  "reruns a test when a path outside the repo that it checked changes",
  { timeout: 120_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    const away = mkdtempSync(
      path.join(os.homedir(), ".cache", "nativium-cache-outside-"),
    );
    try {
      writeFileSync(
        path.join(root, "test/outside.test.ts"),
        `import { existsSync } from "node:fs";
import { expect, it } from "vitest";
it("checks a flag outside the repo", () => { expect(existsSync(${JSON.stringify(path.join(away, "flag"))})).toBe(false); });
`,
      );
      expect(run(root, store)).toContain("test/outside.test.ts");
      expect(run(root, store)).not.toContain("test/outside.test.ts");
      writeFileSync(path.join(away, "flag"), "");
      const { status, output } = cache(root, store);
      expect(status).toBe(1);
      expect(output).toContain("test/outside.test.ts");
    } finally {
      rmSync(away, { recursive: true, force: true });
    }
  },
);

it(
  "runs tests outside the environment a pnpm script adds, so a test that needs it fails",
  { timeout: 120_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    writeFileSync(
      path.join(root, "test/pnpm.test.ts"),
      `import process from "node:process";
import { expect, it } from "vitest";
it("sees no pnpm script environment", () => {
  expect(process.env.npm_execpath).toBeUndefined();
  expect(process.env.npm_config_user_agent).toBeUndefined();
  expect(process.env.PATH).not.toContain("node_modules/.bin");
  expect(process.env.PATH).not.toContain("/pnpm-bin");
});
`,
    );
    const { status, output } = cache(root, store, {
      npm_execpath: "/opt/pnpm-bin/pnpm.cjs",
      npm_config_user_agent: "pnpm/12.23.0",
      PATH: [
        path.join(root, "node_modules", ".bin"),
        "/opt/pnpm-bin",
        process.env.PATH ?? "",
      ].join(path.delimiter),
    });
    expect(output).not.toContain("test/pnpm.test.ts >");
    expect(status).toBe(0);
  },
);
