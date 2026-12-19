import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { expect, it } from "vitest";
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

it(
  "fails a test file that changes the checkout's node_modules, and names it",
  { timeout: 120_000 },
  () => {
    const root = project();
    const modules = ownModules(root);
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    const clean = cache(root, store);
    expect(clean.status, clean.output).toBe(0);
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
    const pruned = cache(root, store);
    expect(pruned.status, pruned.output).toBe(1);
    expect(pruned.output).toContain(
      "node_modules changed while test/prune.test.ts ran",
    );
    symlinkSync(
      path.join(repo, "node_modules", ".bin", "vitest"),
      path.join(modules, ".bin", "vitest"),
    );
    expect(cache(root, store).output).toContain(
      "node_modules changed while test/prune.test.ts ran",
    );
  },
);
