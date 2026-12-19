import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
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
import { afterEach, expect, it } from "vitest";
import type { Step } from "./fast-steps.ts";
import { CARGO_TEST, CLIPPY, NODE } from "./fast-steps.ts";

const repo = path.resolve(import.meta.dirname, "..");
const made: Array<string> = [];

afterEach(() => {
  for (const folder of made.splice(0))
    rmSync(folder, { recursive: true, force: true });
});

function scratch(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "nativium-control-"));
  made.push(root);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  return root;
}

function step(
  root: string,
  { command, args }: Step,
): { status: number | null; output: string } {
  const { status, stdout, stderr } = spawnSync(command, args, {
    cwd: root,
    encoding: "utf8",
    timeout: 300_000,
  });
  return { status, output: `${stdout}${stderr}` };
}

function project(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "nativium-control-"));
  made.push(root);
  mkdirSync(path.join(root, "scripts"));
  mkdirSync(path.join(root, "tools"));
  for (const script of ["exclusions.ts", "entry-points.ts"])
    copyFileSync(
      path.join(repo, "scripts", script),
      path.join(root, "scripts", script),
    );
  symlinkSync(path.join(repo, "node_modules"), path.join(root, "node_modules"));
  const all: Record<string, string> = {
    "package.json": JSON.stringify({
      imports: {},
      scripts: {
        exclusions: "node scripts/exclusions.ts",
        "entry-points": "node scripts/entry-points.ts",
      },
    }),
    "tools/exclusions.yaml": "[]\n",
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["add", "-A"], { cwd: root });
  return root;
}

function check(
  root: string,
  script: string,
): { status: number | null; output: string } {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [path.join(root, "scripts", script)],
    { cwd: root, encoding: "utf8", timeout: 60_000 },
  );
  return { status, output: `${stdout}${stderr}` };
}

const MARKER = ["it", "skip"].join(".");
const SKIPPED = `import { it } from "vitest";\n\n${MARKER}("is planted", () => {});\n`;

it("exclusions fails on a skipped test without an entry, and passes once it has one", () => {
  const planted = check(
    project({ "scripts/a.test.ts": SKIPPED }),
    "exclusions.ts",
  );
  expect(planted.status, planted.output).toBe(1);
  expect(planted.output).toContain(
    "scripts/a.test.ts:3: skip without an entry in tools/exclusions.yaml",
  );
  const listed = check(
    project({
      "scripts/a.test.ts": SKIPPED,
      "tools/exclusions.yaml": `- file: scripts/a.test.ts\n  match: ${MARKER}(\n  kind: skip\n  reason: Planted.\n  track: devx\n`,
    }),
    "exclusions.ts",
  );
  expect(listed.status, listed.output).toBe(0);
});

it("entry points fails on a script nothing names, and passes once a package script names it", () => {
  const planted = check(
    project({ "scripts/orphan.ts": "export {};\n" }),
    "entry-points.ts",
  );
  expect(planted.status, planted.output).toBe(1);
  expect(planted.output).toContain("scripts/orphan.ts: no package script");
  const named = check(
    project({
      "scripts/orphan.ts": "export {};\n",
      "tools/run.json": '{ "run": "#scripts/orphan" }\n',
      "package.json": JSON.stringify({
        imports: { "#scripts/*": "./scripts/*.ts" },
        scripts: {
          exclusions: "node scripts/exclusions.ts",
          "entry-points": "node scripts/entry-points.ts",
        },
      }),
    }),
    "entry-points.ts",
  );
  expect(named.status, named.output).toBe(0);
});

function crate(lib: string): string {
  return scratch({
    "Cargo.toml":
      '[package]\nname = "planted"\nversion = "0.0.0"\nedition = "2024"\n',
    "rust-toolchain.toml": readFileSync(
      path.join(repo, "rust-toolchain.toml"),
      "utf8",
    ),
    "src/lib.rs": lib,
  });
}

it("clippy fails on a planted warning, and passes without it", () => {
  const planted = step(
    crate("pub fn one() -> i32 {\n    return 1;\n}\n"),
    CLIPPY,
  );
  expect(planted.status, planted.output).not.toBe(0);
  expect(planted.output).toContain("needless_return");
  const clean = step(crate("pub fn one() -> i32 {\n    1\n}\n"), CLIPPY);
  expect(clean.status, clean.output).toBe(0);
});

function tested(expected: number): string {
  return `pub fn one() -> i32 {\n    1\n}\n\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn planted() {\n        assert_eq!(super::one(), ${expected});\n    }\n}\n`;
}

it("cargo test fails on a planted failing test, and passes and counts it once fixed", () => {
  const planted = step(crate(tested(2)), CARGO_TEST);
  expect(planted.status, planted.output).not.toBe(0);
  expect(planted.output).toContain("test tests::planted ... FAILED");
  const fixed = step(crate(tested(1)), CARGO_TEST);
  expect(fixed.status, fixed.output).toBe(0);
  expect(CARGO_TEST.summary?.(fixed.output)).toBe(
    "1 passed, 0 failed, 0 ignored",
  );
});

it("check's svelte-check fails on a planted type error and a planted Svelte warning, and passes without them", () => {
  const manifest = JSON.parse(
    readFileSync(path.join(repo, "package.json"), "utf8"),
  ) as { scripts: Record<string, string> };
  const [command, ...args] = (
    manifest.scripts.check?.split(" && ", 1)[0] ?? ""
  ).split(" ");
  expect(command).toBe("svelte-check");
  expect(args).toContain("--fail-on-warnings");
  const { compilerOptions } = JSON.parse(
    readFileSync(path.join(repo, "tsconfig.json"), "utf8"),
  ) as { compilerOptions: unknown };
  const app = (files: Record<string, string>) => {
    mkdirSync(path.join(repo, ".nativium"), { recursive: true });
    const root = mkdtempSync(path.join(repo, ".nativium", "control-"));
    made.push(root);
    const all = {
      "tsconfig.json": JSON.stringify({ compilerOptions, include: ["src"] }),
      ...files,
    };
    for (const [file, text] of Object.entries(all)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text);
    }
    return step(root, {
      name: "check",
      command: process.execPath,
      args: [
        path.join(repo, "node_modules", "svelte-check", "bin", "svelte-check"),
        ...args,
      ],
    });
  };
  const typed = app({
    "src/value.ts": 'export const value: number = "one";\n',
  });
  expect(typed.status, typed.output).toBe(1);
  expect(typed.output).toContain("not assignable to type 'number'");
  const warned = app({ "src/Image.svelte": '<img src="planted.png" />\n' });
  expect(warned.status, warned.output).toBe(1);
  expect(warned.output).toContain("a11y_missing_attribute");
  const clean = app({
    "src/value.ts": "export const value: number = 1;\n",
    "src/Image.svelte": '<img src="planted.png" alt="Planted" />\n',
  });
  expect(clean.status, clean.output).toBe(0);
});

function pinned(version: string): string {
  return scratch({
    ".node-version": `${version}\n`,
    "scripts/node-version.ts": readFileSync(
      path.join(repo, "scripts", "node-version.ts"),
      "utf8",
    ),
  });
}

it("the node step refuses a Node.js other than .node-version, and names both", () => {
  const running = execFileSync(NODE.command, ["-p", "process.versions.node"], {
    encoding: "utf8",
  }).trim();
  const planted = step(pinned("1.0.0"), NODE);
  expect(planted.status, planted.output).toBe(75);
  expect(planted.output).toContain(
    `infrastructure failure: Node.js ${running} runs this checkout, but .node-version pins 1.0.0`,
  );
  const matching = step(pinned(running), NODE);
  expect(matching.status, matching.output).toBe(0);
  expect(NODE.summary?.(matching.output)).toBe(`Node.js ${running}`);
});
