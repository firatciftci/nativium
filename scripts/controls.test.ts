import type { Buffer } from "node:buffer";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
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
import {
  registeredControls,
  SETUP_STEPS,
  uncontrolledSteps,
} from "./step-controls.ts";
import { cache, project as fixture } from "./test-cache-fixture.ts";

const repo = path.resolve(import.meta.dirname, "..");
const made: Array<string> = [];

const WEAKENED = process.env.NATIVIUM_WEAKEN;

function weakened(name: string, real: Step): Step {
  return name === WEAKENED
    ? { ...real, command: process.execPath, args: ["-e", ""] }
    : real;
}

const steps = {
  BUILD_NODE: weakened("BUILD_NODE", BUILD_NODE),
  CARGO_TEST: weakened("CARGO_TEST", CARGO_TEST),
  CHECK: weakened("CHECK", CHECK),
  CLIPPY: weakened("CLIPPY", CLIPPY),
  ENTRY_POINTS: weakened("ENTRY_POINTS", ENTRY_POINTS),
  EXCLUSIONS: weakened("EXCLUSIONS", EXCLUSIONS),
  GL_GLUE: weakened("GL_GLUE", GL_GLUE),
  NODE: weakened("NODE", NODE),
  RUST: weakened("RUST", RUST),
  VITEST: weakened("VITEST", VITEST),
  cryptoHeader: (output: string) =>
    weakened("cryptoHeader", cryptoHeader(output)),
  header: (output: string) => weakened("header", header(output)),
  matches: (name: string, committed: string, generated: string) =>
    weakened("matches", matches(name, committed, generated)),
  schema: (output: string) => weakened("schema", schema(output)),
};

function control(
  names: Array<keyof typeof steps>,
  title: string,
  body: () => void,
): void {
  it(title, () => {
    if (WEAKENED == null || new Set<string>(names).has(WEAKENED)) body();
  });
}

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
  env: Record<string, string> = {},
): { status: number | null; output: string } {
  const { status, stdout, stderr } = spawnSync(command, args, {
    cwd: root,
    encoding: "utf8",
    timeout: 300_000,
    env: { ...process.env, ...env },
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

control(
  ["EXCLUSIONS"],
  "exclusions fails on a skipped test without an entry, and passes once it has one",
  () => {
    const planted = step(
      project({ "scripts/a.test.ts": SKIPPED }),
      steps.EXCLUSIONS,
    );
    expect(planted.status, planted.output).toBe(1);
    expect(planted.output).toContain(
      "scripts/a.test.ts:3: skip without an entry in tools/exclusions.yaml",
    );
    const listed = step(
      project({
        "scripts/a.test.ts": SKIPPED,
        "tools/exclusions.yaml": `- file: scripts/a.test.ts\n  match: ${MARKER}(\n  kind: skip\n  reason: Planted.\n  track: devx\n`,
      }),
      steps.EXCLUSIONS,
    );
    expect(listed.status, listed.output).toBe(0);
  },
);

const PLANTED_ORACLE = `export const ${["ORACLE", "UNSTABLE"].join("_")} = new Set(["planted case"]);\n`;
const PLANTED_ORACLE_ENTRY = `- file: scripts/a.ts\n  match: planted case\n  kind: oracle unstable\n  reason: Planted.\n  track: speed\n`;

control(
  ["EXCLUSIONS"],
  "exclusions fails on an oracle-unstable case without measured evidence, and names each one on every run once it has evidence",
  () => {
    const planted = step(
      project({
        "scripts/a.ts": PLANTED_ORACLE,
        "tools/exclusions.yaml": PLANTED_ORACLE_ENTRY,
      }),
      steps.EXCLUSIONS,
    );
    expect(planted.status, planted.output).toBe(1);
    expect(planted.output).toContain(
      "entry 1 (planted case): needs the measured evidence",
    );
    const listed = step(
      project({
        "scripts/a.ts": PLANTED_ORACLE,
        "tools/exclusions.yaml": `${PLANTED_ORACLE_ENTRY}  evidence: Failed 3 of 6 planted runs.\n`,
      }),
      steps.EXCLUSIONS,
    );
    expect(listed.status, listed.output).toBe(0);
    expect(listed.output).toContain("oracle unstable: planted case");
  },
);

control(
  ["ENTRY_POINTS"],
  "entry points fails on a script nothing names, and passes once a package script names it",
  () => {
    const planted = step(
      project({ "scripts/orphan.ts": "export {};\n" }),
      steps.ENTRY_POINTS,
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
      steps.ENTRY_POINTS,
    );
    expect(named.status, named.output).toBe(0);
  },
);

function crate(lib: string): string {
  return scratch({
    "Cargo.toml":
      '[package]\nname = "planted"\nversion = "0.0.0"\nedition = "2024"\n',
    "rust-toolchain.toml": readFileSync(
      path.join(repo, "rust-toolchain.toml"),
      "utf8",
    ),
    "src/lib.rs": lib,
    "scripts/rust-toolchain.ts": readFileSync(
      path.join(repo, "scripts", "rust-toolchain.ts"),
      "utf8",
    ),
  });
}

control(
  ["CLIPPY"],
  "clippy fails on a planted warning, and passes without it",
  () => {
    const planted = step(
      crate("pub fn one() -> i32 {\n    return 1;\n}\n"),
      steps.CLIPPY,
    );
    expect(planted.status, planted.output).not.toBe(0);
    expect(planted.output).toContain("needless_return");
    const clean = step(
      crate("pub fn one() -> i32 {\n    1\n}\n"),
      steps.CLIPPY,
    );
    expect(clean.status, clean.output).toBe(0);
  },
);

function tested(expected: number): string {
  return `pub fn one() -> i32 {\n    1\n}\n\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn planted() {\n        assert_eq!(super::one(), ${expected});\n    }\n}\n`;
}

control(
  ["CARGO_TEST"],
  "cargo test fails on a planted failing test, and passes and counts it once fixed",
  () => {
    const planted = step(crate(tested(2)), steps.CARGO_TEST);
    expect(planted.status, planted.output).not.toBe(0);
    expect(planted.output).toContain("test tests::planted ... FAILED");
    const fixed = step(crate(tested(1)), steps.CARGO_TEST);
    expect(fixed.status, fixed.output).toBe(0);
    expect(steps.CARGO_TEST.summary?.(fixed.output)).toBe(
      "1 passed, 0 failed, 0 ignored",
    );
  },
);

control(
  ["CHECK"],
  "check's svelte-check fails on a planted type error and a planted Svelte warning, and passes without them",
  () => {
    const manifest = JSON.parse(
      readFileSync(path.join(repo, "package.json"), "utf8"),
    ) as { scripts: Record<string, string> };
    const [command, ...args] = (
      manifest.scripts.check?.split(" && ", 1)[0] ?? ""
    ).split(" ");
    expect(steps.CHECK).toMatchObject({
      command: "pnpm",
      args: ["run", "check"],
    });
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
          path.join(
            repo,
            "node_modules",
            "svelte-check",
            "bin",
            "svelte-check",
          ),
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
  },
);

function pinned(version: string): string {
  return scratch({
    ".node-version": `${version}\n`,
    "scripts/node-version.ts": readFileSync(
      path.join(repo, "scripts", "node-version.ts"),
      "utf8",
    ),
  });
}

control(
  ["NODE"],
  "the node step refuses a Node.js other than .node-version, and names both",
  () => {
    const running = execFileSync("node", ["-p", "process.versions.node"], {
      encoding: "utf8",
    }).trim();
    const planted = step(pinned("1.0.0"), steps.NODE);
    expect(planted.status, planted.output).toBe(75);
    expect(planted.output).toContain(
      `infrastructure failure: Node.js ${running} runs this checkout, but .node-version pins 1.0.0`,
    );
    const matching = step(pinned(running), steps.NODE);
    expect(matching.status, matching.output).toBe(0);
    expect(steps.NODE.summary?.(matching.output)).toBe(`Node.js ${running}`);
  },
);

control(
  ["RUST"],
  "the toolchain step reports the rustc rust-toolchain.toml pins, and refuses an environment or folder override",
  () => {
    const channel = /^channel = "([^"]+)"/m.exec(
      readFileSync(path.join(repo, "rust-toolchain.toml"), "utf8"),
    )?.[1];
    expect(channel).toMatch(/^\d+\.\d+\.\d+$/);
    const root = crate("pub fn one() -> i32 {\n    1\n}\n");
    const reported = step(root, steps.RUST);
    expect(reported.status, reported.output).toBe(0);
    expect(steps.RUST.summary?.(reported.output)).toMatch(
      new RegExp(`^rustc ${channel?.replaceAll(".", String.raw`\.`)} `),
    );
    const variable = step(root, steps.RUST, { RUSTUP_TOOLCHAIN: "stable" });
    expect(variable.status, variable.output).toBe(75);
    expect(variable.output).toMatch(
      /infrastructure failure: rustc \S+ runs this checkout from stable-\S+ \(overridden by environment variable RUSTUP_TOOLCHAIN\), but rust-toolchain\.toml pins /,
    );
    const folder = realpathSync(root);
    const installed =
      process.env.RUSTUP_HOME ?? path.join(os.homedir(), ".rustup");
    const rustup = mkdtempSync(path.join(os.tmpdir(), "nativium-rustup-"));
    for (const name of ["toolchains", "update-hashes"])
      symlinkSync(path.join(installed, name), path.join(rustup, name));
    copyFileSync(
      path.join(installed, "settings.toml"),
      path.join(rustup, "settings.toml"),
    );
    const env = { RUSTUP_HOME: rustup };
    execFileSync("rustup", ["override", "set", "stable", "--path", folder], {
      env: { ...process.env, ...env },
    });
    const overridden = step(root, steps.RUST, env);
    expect(overridden.status, overridden.output).toBe(75);
    expect(overridden.output).toContain(
      `(directory override for '${folder}'), but rust-toolchain.toml pins ${channel}`,
    );
  },
);

control(
  ["VITEST"],
  "vitest fails on a planted failing test, and passes and counts the files once it's fixed",
  () => {
    const root = fixture();
    const store = mkdtempSync(
      path.join(os.tmpdir(), "nativium-control-store-"),
    );
    made.push(root, store);
    const failing = `import { expect, it } from "vitest";\nit("is planted", () => { expect(1 + 1).toBe(3); });\n`;
    writeFileSync(path.join(root, "test/planted.test.ts"), failing);
    const planted = cache(root, store, {}, steps.VITEST);
    expect(planted.status, planted.output).not.toBe(0);
    expect(planted.output).toContain("test/planted.test.ts");
    writeFileSync(
      path.join(root, "test/planted.test.ts"),
      failing.replace("toBe(3)", "toBe(2)"),
    );
    const fixed = cache(root, store, {}, steps.VITEST);
    expect(fixed.status, fixed.output).toBe(0);
    expect(
      steps.VITEST.summary?.(stripVTControlCharacters(fixed.output)),
    ).toMatch(/Test Files \d+ passed/);
  },
);

function generatedMatches(
  generate: (output: string) => Step,
  name: string,
  committed: string,
): void {
  const folder = scratch({});
  const output = path.join(folder, path.basename(committed));
  const made = step(repo, generate(output));
  expect(made.status, made.output).toBe(0);
  const same = step(repo, steps.matches(name, committed, output));
  expect(same.status, same.output).toBe(0);
  const stale = path.join(folder, `stale-${path.basename(committed)}`);
  writeFileSync(
    stale,
    `${readFileSync(path.join(repo, committed), "utf8")}\nplanted\n`,
  );
  const planted = step(repo, steps.matches(name, stale, output));
  expect(planted.status, planted.output).toBe(1);
  expect(planted.output).toContain("-planted");
}

control(
  ["header", "matches"],
  "header matches fails on a committed header that differs from cbindgen's",
  () => {
    generatedMatches(
      steps.header,
      "header matches",
      "crates/core/include/nativium.h",
    );
  },
);

control(
  ["cryptoHeader", "matches"],
  "crypto header matches fails on a committed header that differs from cbindgen's",
  () => {
    generatedMatches(
      steps.cryptoHeader,
      "crypto header matches",
      "crates/core/include/nativium_crypto.h",
    );
  },
);

control(
  ["schema", "matches"],
  "schema matches fails on a committed schema that differs from the generated one",
  () => {
    generatedMatches(
      steps.schema,
      "schema matches",
      "packages/vite/schema.json",
    );
  },
);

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

control(
  ["GL_GLUE"],
  "gl glue fails on stale generated GL files, and passes on the committed ones",
  () => {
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
    const clean = step(glTree(copied), steps.GL_GLUE);
    expect(clean.status, clean.output).toBe(0);
    const planted = step(
      glTree({
        ...copied,
        "crates/gl/src/api.rs": `${copied["crates/gl/src/api.rs"]}\n// planted\n`,
      }),
      steps.GL_GLUE,
    );
    expect(planted.status, planted.output).toBe(1);
    expect(planted.output).toContain("stale GL glue");
    expect(planted.output).toContain("crates/gl/src/api.rs");
  },
);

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

control(
  ["BUILD_NODE"],
  "build:node fails on a binding that doesn't compile, and installs both addons once it does",
  () => {
    const planted = step(
      binding('pub fn one() -> i32 {\n    "one"\n}\n'),
      steps.BUILD_NODE,
    );
    expect(planted.status, planted.output).not.toBe(0);
    expect(planted.output).toContain("mismatched types");
    const root = binding("pub fn one() -> i32 {\n    1\n}\n");
    const built = step(root, steps.BUILD_NODE);
    expect(built.status, built.output).toBe(0);
    for (const file of ["nativium.node", "nativium-gpu.node"])
      expect(
        existsSync(path.join(root, "crates/node/npm", platform, file)),
      ).toBe(true);
  },
);

it("every step fast.ts runs comes from fast-steps.ts and has a control here", () => {
  const sources = {
    fast: readFileSync(path.join(repo, "scripts/fast.ts"), "utf8"),
    controls: readFileSync(path.join(repo, "scripts/controls.test.ts"), "utf8"),
  };
  expect(uncontrolledSteps(sources)).toEqual([]);
  expect([...SETUP_STEPS]).toEqual([
    "KIT_SYNC",
    "WPT_CHECKOUTS",
    "HERMES_INSTALL",
  ]);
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
      controls: sources.controls.replace(/control\(\s*\["CLIPPY"\],\s*/, "it("),
    }),
  ).toEqual([
    'CLIPPY has no control: register one with control(["CLIPPY"], ...) in scripts/controls.test.ts that plants a fault the step must catch',
  ]);
});

async function runWeakened(
  name: string,
  title: string,
): Promise<{ isRed: boolean; output: string }> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env))
    if (value != null && !/^(?:VITEST|NATIVIUM_TEST_|NODE_OPTIONS$)/.test(key))
      env[key] = value;
  const child = spawn(
    process.execPath,
    [
      path.join(repo, "node_modules", "vitest", "vitest.mjs"),
      "run",
      "scripts/controls.test.ts",
      "-t",
      `^${title.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`)}$`,
    ],
    { cwd: repo, env: { ...env, NATIVIUM_WEAKEN: name } },
  );
  const chunks: Array<string> = [];
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk: Buffer) => {
      chunks.push(chunk.toString("utf8"));
    });
  await new Promise((resolve) => child.on("close", resolve));
  const output = stripVTControlCharacters(chunks.join(""));
  return { isRed: /Tests\s+1 failed/.test(output), output };
}

async function unproven(
  pairs: Array<{ name: string; title: string }>,
): Promise<Array<string>> {
  const found: Array<string> = [];
  const queue = [...pairs];
  const worker = async (): Promise<void> => {
    for (let next = queue.shift(); next != null; next = queue.shift()) {
      const { isRed, output } = await runWeakened(next.name, next.title);
      if (!isRed)
        found.push(
          `${next.name}: "${next.title}" stays green with the step weakened to pass without running\n${output.slice(-600)}`,
        );
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return found.toSorted((left, right) => left.localeCompare(right));
}

it(
  "every control turns red when a step it names is weakened to pass without running",
  { timeout: 600_000 },
  async () => {
    const registered = registeredControls(
      readFileSync(path.join(repo, "scripts/controls.test.ts"), "utf8"),
    );
    const pairs = registered.flatMap(({ steps: names, title }) =>
      names.map((name) => ({ name, title })),
    );
    expect(pairs.length).toBeGreaterThanOrEqual(16);
    const exclusions = registered.find(({ steps: names }) =>
      names.includes("EXCLUSIONS"),
    );
    expect(exclusions).toBeDefined();
    expect(
      await unproven([
        ...pairs,
        { name: "CLIPPY", title: exclusions?.title ?? "" },
      ]),
    ).toEqual([
      expect.stringMatching(
        /^CLIPPY: "exclusions fails on a skipped test without an entry, and passes once it has one" stays green/,
      ),
    ]);
  },
);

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

it(
  "pnpm infra-exit:control fills a small disk with a real cargo build and names that disk",
  { timeout: 600_000 },
  () => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      ["scripts/infra-exit-control.ts"],
      { cwd: repo, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    expect(status, `${stdout}${stderr}`).toBe(0);
    expect(stdout).toMatch(
      /^infra-exit control: cargo filling a 23 MB disk exited 75, naming it: infrastructure failure: the disk that holds \S+\/mount\/target is full/m,
    );
  },
);
