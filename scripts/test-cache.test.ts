import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { expect, it } from "vitest";
import { VITEST } from "./fast-steps.ts";
import { cache, FILES, project, repo } from "./test-cache-fixture.ts";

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
        "a package script",
        () =>
          writeFileSync(
            path.join(root, "package.json"),
            JSON.stringify({
              name: "fixture",
              type: "module",
              scripts: { check: "true" },
            }),
          ),
        [],
      ],
      [
        "a package field that resolution reads",
        () =>
          writeFileSync(
            path.join(root, "package.json"),
            JSON.stringify({
              name: "fixture",
              type: "module",
              imports: { "#src/*": "./src/*.ts" },
              scripts: { check: "true" },
            }),
          ),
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
    expect(run(root, store, "off")).toEqual(all);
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

it(
  "keeps an audited file's failure output in the store beside its audit entry",
  { timeout: 120_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    writeFileSync(
      path.join(root, "test/audited.test.ts"),
      `import process from "node:process";
import { expect, it } from "vitest";
it("passes until the run is red", () => { expect(process.env.NATIVIUM_RUN ?? "").not.toBe("red"); });
`,
    );
    const unborn = path.join(store, "unborn");
    const alone = cache(
      root,
      unborn,
      { NATIVIUM_RUN: "red" },
      { ...VITEST, args: [...VITEST.args, "test/audited.test.ts"] },
    );
    expect(alone.status).toBe(1);
    expect(alone.output).not.toContain("ENOENT");
    expect(readFileSync(path.join(unborn, "audits.jsonl"), "utf8")).toContain(
      '"failed":[]',
    );
    expect(cache(root, store).status).toBe(0);
    const { status, output } = cache(root, store, {
      NATIVIUM_RUN: "red",
      NATIVIUM_TEST_AUDIT: "1",
    });
    expect(status, output).toBe(1);
    const entries = readFileSync(path.join(store, "audits.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map(
        (line) =>
          JSON.parse(line) as {
            checkout: string;
            failed: Array<string>;
            outputs: Record<string, string>;
          },
      );
    const last = entries.at(-1);
    expect(last?.checkout).toBe(realpathSync(root));
    expect(last?.failed, output).toEqual(["test/audited.test.ts"]);
    const kept = last?.outputs["test/audited.test.ts"] ?? "";
    expect(path.dirname(kept)).toBe(path.join(store, "audits"));
    const text = readFileSync(kept, "utf8");
    expect(text).toContain("passes until the run is red");
    expect(text).toContain("expected 'red' not to be 'red'");
    expect(text).toMatch(/^load average: /m);
  },
);

it(
  "removes every variable the environment sets but does not declare before Vitest starts, for the test and its children, so an ambient one leaves the result unchanged",
  { timeout: 120_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    const names = ["NODE_COMPILE_CACHE", "NATIVIUM_SCHEDULER_ADMITTED"];
    writeFileSync(
      path.join(root, "test/ambient.test.ts"),
      `import { execFileSync } from "node:child_process";
import process from "node:process";
import { expect, it } from "vitest";
const names = ${JSON.stringify(names)};
it("sees no ambient variable", () => {
  expect(names.filter((name) => process.env[name] != null)).toEqual([]);
  expect(execFileSync(process.execPath, ["-p", "JSON.stringify(Object.keys(process.env).filter((name) => " + JSON.stringify(names) + ".includes(name)))"], { encoding: "utf8" }).trim()).toBe("[]");
});
`,
    );
    const ambient = cache(root, store, {
      FIXTURE_FLAG: "on",
      NODE_COMPILE_CACHE: mkdtempSync(
        path.join(os.tmpdir(), "nativium-compile-cache-"),
      ),
      NATIVIUM_SCHEDULER_ADMITTED: "1",
    });
    expect(ambient.status, ambient.output).toBe(0);
    expect(run(root, store)).not.toContain("test/ambient.test.ts");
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

it(
  "exits promptly when the Chromium global setup fails",
  { timeout: 150_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    writeFileSync(
      path.join(root, "setup.ts"),
      `export { default } from ${JSON.stringify(path.join(repo, "scripts/test-chromium.ts"))};\n`,
    );
    const started = performance.now();
    const { status, output } = cache(root, store, {
      PLAYWRIGHT_BROWSERS_PATH: "/nonexistent",
    });
    expect(status, output).toBe(1);
    expect(output).toContain("a shared Chromium server exited");
    expect(performance.now() - started).toBeLessThan(60_000);
  },
);

function ownModules(root: string): string {
  const modules = path.join(root, "node_modules");
  const shared = path.join(repo, "node_modules");
  rmSync(modules);
  mkdirSync(path.join(modules, ".bin"), { recursive: true });
  for (const name of readdirSync(shared))
    if (name !== ".bin" && name !== ".modules.yaml")
      symlinkSync(path.join(shared, name), path.join(modules, name));
  const bins = readdirSync(path.join(shared, ".bin"));
  for (const name of bins)
    symlinkSync(
      path.join(shared, ".bin", name),
      path.join(modules, ".bin", name),
    );
  copyFileSync(
    path.join(shared, ".modules.yaml"),
    path.join(modules, ".modules.yaml"),
  );
  return modules;
}

function plantPrune(root: string, modules: string): void {
  writeFileSync(
    path.join(root, "test/prune.test.ts"),
    `import { rmSync } from "node:fs";
import { expect, it } from "vitest";
it("prunes like an install in a linked project", () => {
  rmSync(${JSON.stringify(path.join(modules, ".bin", "vitest"))});
  expect(1).toBe(1);
});
`,
  );
}

function sequential(root: string): void {
  const config = path.join(root, "vitest.config.ts");
  writeFileSync(
    config,
    readFileSync(config, "utf8").replace(
      "test: {",
      "test: {\n    fileParallelism: false,",
    ),
  );
}

it(
  "fails a test file that changes the checkout's node_modules, and names it when it ran alone",
  { timeout: 120_000 },
  () => {
    const root = project();
    const modules = ownModules(root);
    sequential(root);
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    const clean = cache(root, store);
    expect(clean.status, clean.output).toBe(0);
    plantPrune(root, modules);
    const pruned = cache(root, store);
    expect(pruned.status, pruned.output).toBe(1);
    expect(pruned.output).toContain(
      "node_modules changed (node_modules/.bin -vitest) while test/prune.test.ts ran",
    );
    symlinkSync(
      path.join(repo, "node_modules", ".bin", "vitest"),
      path.join(modules, ".bin", "vitest"),
    );
    expect(cache(root, store).output).toContain(
      "node_modules changed (node_modules/.bin -vitest) while test/prune.test.ts ran",
    );
  },
);

it(
  "names the window and every file in it when files ran in parallel, and fails them all",
  { timeout: 120_000 },
  () => {
    const root = project();
    const modules = ownModules(root);
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    plantPrune(root, modules);
    const pruned = cache(root, store);
    expect(pruned.status, pruned.output).toBe(1);
    expect(pruned.output).toMatch(
      /node_modules changed \(node_modules\/\.bin -vitest\) between \S+ and \S+, while these files ran: [^;]*test\/prune\.test\.ts/,
    );
    expect(pruned.output).not.toMatch(/node_modules changed \([^)]*\) while/);
  },
);

it(
  "fails a run whose node_modules changed after the last test file ended",
  { timeout: 120_000 },
  () => {
    const root = project();
    const modules = ownModules(root);
    sequential(root);
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    writeFileSync(
      path.join(root, "setup.ts"),
      `import { spawn } from "node:child_process";
import process from "node:process";
import type { TestProject } from "vitest/node";
export default function setup({ provide }: TestProject): () => void {
  provide("greeting" as never, "hello" as never);
  return () => {
    spawn(process.execPath, ["-e", ${JSON.stringify(`setTimeout(() => require("node:fs").rmSync(${JSON.stringify(path.join(modules, ".bin", "vitest"))}), 800)`)}], { detached: true, stdio: "ignore" }).unref();
  };
}
`,
    );
    const late = cache(root, store);
    expect(late.status, late.output).toBe(1);
    expect(late.output).toMatch(
      /node_modules changed \(node_modules\/\.bin -vitest\) between \S+ and \S+, after the last test file ended/,
    );
  },
);

it(
  "lets a test write the caches node_modules declares, and still fails a package it adds",
  { timeout: 120_000 },
  () => {
    const root = project();
    const modules = ownModules(root);
    sequential(root);
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    writeFileSync(
      path.join(root, "test/caches.test.ts"),
      `import { mkdirSync } from "node:fs";
import { expect, it } from "vitest";
it("fills caches", () => {
  for (const name of [".cache", ".pnpm-task-run-state-v1", ".vite", ".vitest-cache"]) mkdirSync(${JSON.stringify(modules)} + "/" + name + "/planted", { recursive: true });
  expect(1).toBe(1);
});
`,
    );
    const cached = cache(root, store);
    expect(cached.status, cached.output).toBe(0);
    writeFileSync(
      path.join(root, "test/caches.test.ts"),
      `import { mkdirSync } from "node:fs";
import { expect, it } from "vitest";
it("installs a package", () => {
  mkdirSync(${JSON.stringify(path.join(modules, "planted-package"))});
  expect(1).toBe(1);
});
`,
    );
    const installed = cache(root, store);
    expect(installed.status, installed.output).toBe(1);
    expect(installed.output).toContain(
      "node_modules changed (node_modules +planted-package) while test/caches.test.ts ran",
    );
  },
);

it(
  "fails a file that changes a workspace package's node_modules",
  { timeout: 120_000 },
  () => {
    const root = project();
    const nested = path.join(root, "packages", "nested");
    mkdirSync(path.join(nested, "node_modules", "kept"), { recursive: true });
    writeFileSync(
      path.join(nested, "package.json"),
      JSON.stringify({ name: "nested" }),
    );
    execFileSync("git", ["add", "packages/nested/package.json"], { cwd: root });
    sequential(root);
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    writeFileSync(
      path.join(root, "test/prune.test.ts"),
      `import { rmSync } from "node:fs";
import { expect, it } from "vitest";
it("prunes a workspace package", () => {
  rmSync(${JSON.stringify(path.join(nested, "node_modules", "kept"))}, { recursive: true });
  expect(1).toBe(1);
});
`,
    );
    const pruned = cache(root, store);
    expect(pruned.status, pruned.output).toBe(1);
    expect(pruned.output).toContain(
      "node_modules changed (packages/nested/node_modules -kept) while test/prune.test.ts ran",
    );
  },
);

it(
  "fails a file that changes a package deep inside node_modules, and names the path",
  { timeout: 120_000 },
  () => {
    const root = project();
    const nested = path.join(root, "packages", "nested");
    const kept = path.join(nested, "node_modules", "kept");
    mkdirSync(path.join(kept, "lib"), { recursive: true });
    writeFileSync(path.join(kept, "package.json"), "{}");
    writeFileSync(
      path.join(nested, "package.json"),
      JSON.stringify({ name: "nested" }),
    );
    execFileSync("git", ["add", "packages/nested/package.json"], { cwd: root });
    sequential(root);
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    const plant = (body: string) =>
      writeFileSync(
        path.join(root, "test/deep.test.ts"),
        `import { rmSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
it("changes a package", () => {
  ${body};
  expect(1).toBe(1);
});
`,
      );
    plant(`rmSync(${JSON.stringify(path.join(kept, "package.json"))})`);
    const removed = cache(root, store);
    expect(removed.status, removed.output).toBe(1);
    expect(removed.output).toContain(
      "node_modules changed deep inside (packages/nested/node_modules/kept) while test/deep.test.ts ran",
    );
    plant(
      `writeFileSync(${JSON.stringify(path.join(kept, "lib", "added.js"))}, "")`,
    );
    const written = cache(root, store);
    expect(written.status, written.output).toBe(1);
    expect(written.output).toContain(
      "node_modules changed deep inside (packages/nested/node_modules/kept/lib, packages/nested/node_modules/kept/lib/added.js) while test/deep.test.ts ran",
    );
    expect(written.output).toMatch(/node_modules check \d+\.\d s/);
  },
);
