import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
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
import { stripVTControlCharacters } from "node:util";
import { afterEach, expect, it } from "vitest";
import { platform } from "#core/platform";
import type { Step } from "./fast-steps.ts";
import {
  BUILD_NODE,
  CARGO_TEST,
  CHECK,
  CLIPPY,
  cryptoHeader,
  ENTRY_POINTS,
  EXCLUSIONS,
  GL_GLUE,
  header,
  matches,
  NODE,
  RUST,
  schema,
  VITEST,
} from "./fast-steps.ts";
import { SETUP_STEPS, uncontrolledSteps } from "./step-controls.ts";
import { cache, project as fixture } from "./test-cache-fixture.ts";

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

const MARKER = ["it", "skip"].join(".");
const SKIPPED = `import { it } from "vitest";\n\n${MARKER}("is planted", () => {});\n`;

it("exclusions fails on a skipped test without an entry, and passes once it has one", () => {
  const planted = step(project({ "scripts/a.test.ts": SKIPPED }), EXCLUSIONS);
  expect(planted.status, planted.output).toBe(1);
  expect(planted.output).toContain(
    "scripts/a.test.ts:3: skip without an entry in tools/exclusions.yaml",
  );
  const listed = step(
    project({
      "scripts/a.test.ts": SKIPPED,
      "tools/exclusions.yaml": `- file: scripts/a.test.ts\n  match: ${MARKER}(\n  kind: skip\n  reason: Planted.\n  track: devx\n`,
    }),
    EXCLUSIONS,
  );
  expect(listed.status, listed.output).toBe(0);
});

it("entry points fails on a script nothing names, and passes once a package script names it", () => {
  const planted = step(
    project({ "scripts/orphan.ts": "export {};\n" }),
    ENTRY_POINTS,
  );
  expect(planted.status, planted.output).toBe(1);
  expect(planted.output).toContain("scripts/orphan.ts: no package script");
  const named = step(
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
    ENTRY_POINTS,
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
  expect(CHECK).toMatchObject({ command: "pnpm", args: ["run", "check"] });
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

it("rustc reports the toolchain rust-toolchain.toml pins", () => {
  const channel = /^channel = "([^"]+)"/m.exec(
    readFileSync(path.join(repo, "rust-toolchain.toml"), "utf8"),
  )?.[1];
  expect(channel).toMatch(/^\d+\.\d+\.\d+$/);
  const reported = step(crate("pub fn one() -> i32 {\n    1\n}\n"), RUST);
  expect(reported.status, reported.output).toBe(0);
  expect(RUST.summary?.(reported.output)).toMatch(
    new RegExp(`^rustc ${channel?.replaceAll(".", String.raw`\.`)} `),
  );
});

it("vitest fails on a planted failing test, and passes and counts the files once it's fixed", () => {
  const root = fixture();
  const store = mkdtempSync(path.join(os.tmpdir(), "nativium-control-store-"));
  made.push(root, store);
  const failing = `import { expect, it } from "vitest";\nit("is planted", () => { expect(1 + 1).toBe(3); });\n`;
  writeFileSync(path.join(root, "test/planted.test.ts"), failing);
  const planted = cache(root, store, {}, VITEST);
  expect(planted.status, planted.output).not.toBe(0);
  expect(planted.output).toContain("test/planted.test.ts");
  writeFileSync(
    path.join(root, "test/planted.test.ts"),
    failing.replace("toBe(3)", "toBe(2)"),
  );
  const fixed = cache(root, store, {}, VITEST);
  expect(fixed.status, fixed.output).toBe(0);
  expect(VITEST.summary?.(stripVTControlCharacters(fixed.output))).toMatch(
    /Test Files \d+ passed/,
  );
});

function generatedMatches(
  generate: (output: string) => Step,
  name: string,
  committed: string,
): void {
  const folder = scratch({});
  const output = path.join(folder, path.basename(committed));
  const made = step(repo, generate(output));
  expect(made.status, made.output).toBe(0);
  const same = step(repo, matches(name, committed, output));
  expect(same.status, same.output).toBe(0);
  const stale = path.join(folder, `stale-${path.basename(committed)}`);
  writeFileSync(
    stale,
    `${readFileSync(path.join(repo, committed), "utf8")}\nplanted\n`,
  );
  const planted = step(repo, matches(name, stale, output));
  expect(planted.status, planted.output).toBe(1);
  expect(planted.output).toContain("-planted");
}

it("header matches fails on a committed header that differs from cbindgen's", () => {
  generatedMatches(header, "header matches", "crates/core/include/nativium.h");
});

it("crypto header matches fails on a committed header that differs from cbindgen's", () => {
  generatedMatches(
    cryptoHeader,
    "crypto header matches",
    "crates/core/include/nativium_crypto.h",
  );
});

it("schema matches fails on a committed schema that differs from the generated one", () => {
  generatedMatches(schema, "schema matches", "packages/vite/schema.json");
});

const GL_OUTPUTS = [
  "crates/gl/src/api.rs",
  "crates/gl/src/abi.rs",
  "crates/gl/include/nativium_gl_abi.h",
  "crates/gl/cpp/gl_glue_generated.cpp",
  "crates/gpu-node/src/gl.rs",
  "packages/core/src/web/parts/webgl/native.ts",
  "packages/core/src/web/parts/webgl/idl.ts",
];

function glTree(files: Record<string, string>): string {
  const root = scratch(files);
  symlinkSync(path.join(repo, "node_modules"), path.join(root, "node_modules"));
  symlinkSync(path.join(repo, "tools"), path.join(root, "tools"));
  return root;
}

it("gl glue fails on stale generated GL files, and passes on the committed ones", () => {
  const copied = Object.fromEntries(
    [
      ...GL_OUTPUTS,
      "scripts/gpu/generate-gl.ts",
      "scripts/gpu/gl-functions.txt",
      ".oxfmtrc.json",
      ".editorconfig",
      "rust-toolchain.toml",
    ].map((file) => [file, readFileSync(path.join(repo, file), "utf8")]),
  );
  const clean = step(glTree(copied), GL_GLUE);
  expect(clean.status, clean.output).toBe(0);
  const planted = step(
    glTree({
      ...copied,
      "crates/gl/src/api.rs": `${copied["crates/gl/src/api.rs"]}\n// planted\n`,
    }),
    GL_GLUE,
  );
  expect(planted.status, planted.output).toBe(1);
  expect(planted.output).toContain("stale GL glue");
  expect(planted.output).toContain("crates/gl/src/api.rs");
});

function addon(name: string, body: string): Record<string, string> {
  return {
    [`crates/${name}/Cargo.toml`]: `[package]\nname = "nativium-${name}"\nversion = "0.0.0"\nedition = "2024"\n\n[lib]\ncrate-type = ["cdylib"]\n`,
    [`crates/${name}/src/lib.rs`]: body,
  };
}

function binding(lib: string): string {
  const root = scratch({
    "Cargo.toml":
      '[workspace]\nresolver = "3"\nmembers = ["crates/node", "crates/gpu-node"]\n',
    "rust-toolchain.toml": readFileSync(
      path.join(repo, "rust-toolchain.toml"),
      "utf8",
    ),
    "package.json": JSON.stringify({
      type: "module",
      imports: { "#core/*": "./packages/core/src/*.ts" },
    }),
    "packages/core/src/platform.ts": readFileSync(
      path.join(repo, "packages/core/src/platform.ts"),
      "utf8",
    ),
    "scripts/build-node.ts": readFileSync(
      path.join(repo, "scripts/build-node.ts"),
      "utf8",
    ),
    "scripts/build-codecs.ts":
      "export function hostSlice(): null {\n  return null;\n}\n\nexport async function buildCodecs(): Promise<void> {}\n",
    "scripts/webrtc/unit.ts": "export function refreshHeadless(): void {}\n",
    ...addon("node", lib),
    ...addon("gpu-node", "pub fn two() -> i32 {\n    2\n}\n"),
  });
  mkdirSync(path.join(root, "crates/node/npm", platform), { recursive: true });
  return root;
}

it("build:node fails on a binding that doesn't compile, and installs both addons once it does", () => {
  const planted = step(
    binding('pub fn one() -> i32 {\n    "one"\n}\n'),
    BUILD_NODE,
  );
  expect(planted.status, planted.output).not.toBe(0);
  expect(planted.output).toContain("mismatched types");
  const root = binding("pub fn one() -> i32 {\n    1\n}\n");
  const built = step(root, BUILD_NODE);
  expect(built.status, built.output).toBe(0);
  for (const file of ["nativium.node", "nativium-gpu.node"])
    expect(existsSync(path.join(root, "crates/node/npm", platform, file))).toBe(
      true,
    );
});

it("every step fast.ts runs comes from fast-steps.ts and has a control here", () => {
  const sources = {
    fast: readFileSync(path.join(repo, "scripts/fast.ts"), "utf8"),
    controls: readFileSync(path.join(repo, "scripts/controls.test.ts"), "utf8"),
  };
  expect(uncontrolledSteps(sources)).toEqual([]);
  expect([...SETUP_STEPS]).toEqual(["KIT_SYNC", "WPT_CHECKOUTS"]);
  const planted = (fast: string): Array<string> =>
    uncontrolledSteps({ ...sources, fast });
  expect(
    planted(
      sources.fast.replace(
        "didPass(GL_GLUE),",
        'didPass(GL_GLUE),\n          didPass({ name: "planted", command: "true", args: [] }),',
      ),
    ),
  ).toEqual([
    expect.stringMatching(
      /^scripts\/fast\.ts:\d+: runs a step that isn't from scripts\/fast-steps\.ts/,
    ),
  ]);
  expect(
    planted(
      `import { execFileSync as quietly } from "node:child_process";\n${sources.fast}\nquietly("true");\n`,
    ),
  ).toEqual([expect.stringMatching(/: uses quietly outside didPass/)]);
  expect(
    planted(
      `import * as processes from "node:child_process";\n${sources.fast}\nprocesses.spawnSync("true");\n`,
    ),
  ).toEqual([expect.stringMatching(/: uses processes outside didPass/)]);
  expect(
    planted(`${sources.fast}\nconst launch = spawn;\nlaunch("true");\n`),
  ).toEqual([expect.stringMatching(/: uses spawn outside didPass/)]);
  expect(
    planted(`import { run } from "./planted.ts";\n${sources.fast}\nrun();\n`),
  ).toEqual([expect.stringMatching(/: imports \.\/planted\.ts, which/)]);
  expect(
    planted(`${sources.fast}\nawait import("node:child_process");\n`),
  ).toEqual([expect.stringMatching(/: loads a module at run time/)]);
  expect(
    uncontrolledSteps({
      ...sources,
      controls: sources.controls.replace("  CLIPPY,\n", ""),
    }),
  ).toEqual([
    "CLIPPY has no control: import it in scripts/controls.test.ts and plant a fault it must catch",
  ]);
});

function hooked(): string {
  const manifest = JSON.parse(
    readFileSync(path.join(repo, "package.json"), "utf8"),
  ) as Record<string, unknown>;
  const root = scratch({
    "package.json": JSON.stringify({
      type: manifest.type,
      imports: manifest.imports,
      "lint-staged": manifest["lint-staged"],
    }),
    "scripts/conflicts.ts": readFileSync(
      path.join(repo, "scripts/conflicts.ts"),
      "utf8",
    ),
    "eslint.config.js": readFileSync(
      path.join(repo, "eslint.config.js"),
      "utf8",
    ),
    "tsconfig.json": readFileSync(path.join(repo, "tsconfig.json"), "utf8"),
  });
  symlinkSync(path.join(repo, "node_modules"), path.join(root, "node_modules"));
  for (const args of [
    ["init", "-q"],
    ["add", "-A"],
    [
      "-c",
      "user.name=Control",
      "-c",
      "user.email=control@localhost",
      "commit",
      "-qm",
      "base",
    ],
  ])
    execFileSync("git", args, { cwd: root });
  return root;
}

const PRE_COMMIT = "pnpm exec lint-staged";

function staged(
  root: string,
  file: string,
  text: string,
): { status: number | null; output: string } {
  writeFileSync(path.join(root, file), text);
  execFileSync("git", ["add", file], { cwd: root });
  return step(root, {
    name: "pre-commit",
    command: path.join(repo, "node_modules", ".bin", "lint-staged"),
    args: [],
  });
}

it("the commit hook refuses a staged conflict marker and a staged debugger statement, and passes clean code", () => {
  const manifest = JSON.parse(
    readFileSync(path.join(repo, "package.json"), "utf8"),
  ) as { "simple-git-hooks": Record<string, string> };
  expect(manifest["simple-git-hooks"]["pre-commit"]).toBe(PRE_COMMIT);
  const marked = staged(
    hooked(),
    "notes.txt",
    "a\n<<<<<<< HEAD\nb\n=======\nc\n>>>>>>> planted\n",
  );
  expect(marked.status, marked.output).not.toBe(0);
  expect(marked.output).toContain("conflict markers in staged files");
  const debugged = staged(
    hooked(),
    "scripts/planted.ts",
    "export function one(): number {\n  debugger;\n  return 1;\n}\n",
  );
  expect(debugged.status, debugged.output).not.toBe(0);
  expect(debugged.output).toContain("no-debugger");
  const clean = staged(
    hooked(),
    "scripts/planted.ts",
    "export function one(): number {\n  return 1;\n}\n",
  );
  expect(clean.status, clean.output).toBe(0);
});
