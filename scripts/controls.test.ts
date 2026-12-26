import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { stripVTControlCharacters } from "node:util";
import { afterEach, expect, it, vi } from "vitest";
import { installHermes } from "#cli/hosts";
import { WPT_COMMIT, WPT_ROOT } from "#core-test/wasm-wpt";
import { platform } from "#core/platform";
import type { Step } from "./fast-steps.ts";
import {
  BUILD_NODE,
  CARGO_TEST,
  CHECK,
  CLEAN_COMPILED,
  CLIPPY,
  COVERAGE,
  cryptoHeader,
  didTestThenCover,
  ENTRY_POINTS,
  EXCLUSIONS,
  GL_GLUE,
  header,
  HERMES_INSTALL,
  KIT_SYNC,
  matches,
  NODE,
  RUST,
  schema,
  VITEST,
  WPT_CHECKOUTS,
} from "./fast-steps.ts";
import { DEVICE_SYMBOLS, hermesKey } from "./hermes.ts";
import { isPlanted } from "./scheduler/plant.ts";
import { uncontrolledSteps } from "./step-controls.ts";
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
  CLEAN_COMPILED: weakened("CLEAN_COMPILED", CLEAN_COMPILED),
  CLIPPY: weakened("CLIPPY", CLIPPY),
  COVERAGE: weakened("COVERAGE", COVERAGE),
  ENTRY_POINTS: weakened("ENTRY_POINTS", ENTRY_POINTS),
  EXCLUSIONS: weakened("EXCLUSIONS", EXCLUSIONS),
  GL_GLUE: weakened("GL_GLUE", GL_GLUE),
  HERMES_INSTALL: weakened("HERMES_INSTALL", HERMES_INSTALL),
  KIT_SYNC: weakened("KIT_SYNC", KIT_SYNC),
  NODE: weakened("NODE", NODE),
  RUST: weakened("RUST", RUST),
  VITEST: weakened("VITEST", VITEST),
  WPT_CHECKOUTS: weakened("WPT_CHECKOUTS", WPT_CHECKOUTS),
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
  timeout?: number,
): void {
  it(
    title,
    () => {
      if (WEAKENED == null || new Set<string>(names).has(WEAKENED)) body();
    },
    timeout,
  );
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
    env: {
      ...Object.fromEntries(
        Object.entries(process.env).filter(
          ([name]) => name !== "NATIVIUM_FAST_PART",
        ),
      ),
      ...env,
    },
  });
  return { status, output: `${stdout}${stderr}` };
}

function project(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "nativium-control-"));
  made.push(root);
  mkdirSync(path.join(root, "scripts"));
  mkdirSync(path.join(root, "tools"));
  for (const script of ["exclusions.ts", "entry-points.ts", "tracks.ts"])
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

const COPIED = [
  "scripts/areas.ts",
  "scripts/coverage.ts",
  "scripts/entry-points.ts",
  "scripts/exclusions.ts",
  "scripts/tracks.ts",
];

function covered(files: Record<string, string>): string {
  return project({
    "package.json": JSON.stringify({ type: "module", imports: {} }),
    ...Object.fromEntries(
      ["areas.ts", "coverage.ts"].map((script) => [
        `scripts/${script}`,
        readFileSync(path.join(repo, "scripts", script), "utf8"),
      ]),
    ),
    "Cargo.toml": '[workspace]\nresolver = "3"\nmembers = ["crates/one"]\n',
    "rust-toolchain.toml": readFileSync(
      path.join(repo, "rust-toolchain.toml"),
      "utf8",
    ),
    "crates/one/Cargo.toml":
      '[package]\nname = "one"\nversion = "0.0.0"\nedition = "2024"\n',
    "crates/one/src/lib.rs": "pub fn one() -> i32 {\n    1\n}\n",
    "packages/a/src/used.ts": "export const used = 1;\n",
    ".nativium/test-cache/reads.json": JSON.stringify({
      "packages/a/test/used.test.ts": ["packages/a/src/used.ts", ...COPIED],
    }),
    "tools/coverage-gaps.json": "[]\n",
    ...files,
  });
}

const PLANTED_SOURCE = { "packages/b/src/planted.ts": "export {};\n" };
const PLANTED_GAP = JSON.stringify([
  {
    area: "packages/b",
    track: "speed",
    item: "val-s4-map",
    reason: "Planted.",
  },
]);

control(
  ["COVERAGE"],
  "coverage fails naming a new source area no check exercises, passes once a gap owns it or a check is gained, and fails on a lost check or a stale gap",
  () => {
    const planted = step(covered(PLANTED_SOURCE), steps.COVERAGE);
    expect(planted.status, planted.output).toBe(1);
    expect(planted.output).toContain(
      "packages/b: no check exercises any of its source files",
    );
    expect(planted.output).not.toContain("packages/a:");
    expect(planted.output).not.toContain("crates/one:");
    const owned = covered({
      ...PLANTED_SOURCE,
      "tools/coverage-gaps.json": PLANTED_GAP,
    });
    const first = step(owned, steps.COVERAGE);
    expect(first.status, first.output).toBe(1);
    expect(first.output).toContain("tools/coverage.json was missing");
    const second = step(owned, steps.COVERAGE);
    expect(second.status, second.output).toBe(0);
    const map = path.join(owned, "tools/coverage.json");
    const written = JSON.parse(readFileSync(map, "utf8")) as unknown;
    expect(written).toEqual({
      "crates/one": ["cargo"],
      "packages/a": ["headless"],
      "packages/b": ["gap speed val-s4-map"],
      scripts: ["headless"],
    });
    writeFileSync(map, `${JSON.stringify(written)}\n`);
    const formatted = step(owned, steps.COVERAGE);
    expect(formatted.status, formatted.output).toBe(0);
    writeFileSync(map, JSON.stringify({ ...(written as object), scripts: [] }));
    const gained = step(owned, steps.COVERAGE);
    expect(gained.status, gained.output).toBe(0);
    expect(gained.output).toContain("the checks areas gained");
    expect(JSON.parse(readFileSync(map, "utf8"))).toEqual(written);
    writeFileSync(
      map,
      JSON.stringify({
        ...(written as object),
        scripts: ["headless", "oracle"],
      }),
    );
    const lost = step(owned, steps.COVERAGE);
    expect(lost.status, lost.output).toBe(1);
    expect(lost.output).toContain(
      "checks no longer exercise an area: scripts (oracle)",
    );
    const stale = step(
      covered({ "tools/coverage-gaps.json": PLANTED_GAP }),
      steps.COVERAGE,
    );
    expect(stale.status, stale.output).toBe(1);
    expect(stale.output).toContain("the gap for packages/b is stale");
  },
);

control(
  ["COVERAGE"],
  "coverage in a fast part fails without the test cache's reads, the mac and linux parts' lines, a rerun's included, together cover what any of them read, and a set missing a part ends with exit 2, naming the parts it got",
  () => {
    const part = { NATIVIUM_FAST_PART: "linux" };
    const missing = step(
      covered({ ".nativium/test-cache/reads.json": "" }),
      steps.COVERAGE,
      part,
    );
    expect(missing.status, missing.output).not.toBe(0);
    const root = covered({
      ...PLANTED_SOURCE,
      ".nativium/test-cache/reads.json": JSON.stringify({
        "packages/a/test/planted.test.ts": [
          ...COPIED,
          "packages/a/src/used.ts",
          "packages/b/src/planted.ts",
          "crates/one/npm/x.node",
        ],
      }),
    });
    const line = step(root, steps.COVERAGE, part);
    expect(line.status, line.output).toBe(0);
    const summary = steps.COVERAGE.summary?.(line.output) ?? "";
    expect(summary).toMatch(/^coverage linux [\da-f]{24} \S+ \S*$/);
    const other = path.join(root, "other.log");
    writeFileSync(
      other,
      summary
        .replace(/^coverage linux /, "coverage mac ")
        .replace(/ \S+ (\S*)$/, " AAA= $1"),
    );
    const first = path.join(root, "first.log");
    writeFileSync(
      first,
      `ok coverage 0.4 s: ${summary.replace(/ \S+ (\S*)$/, " AAA= $1")}\n`,
    );
    const mine = path.join(root, "mine.log");
    writeFileSync(mine, `flaky (passed when rerun): x\n${summary}\n`);
    const merged = step(root, {
      ...steps.COVERAGE,
      args: [...steps.COVERAGE.args, first, mine, other],
    });
    expect(merged.output).not.toContain("no check exercises");
    for (const [logs, from] of [
      [[first, mine], "the linux part"],
      [[path.join(root, "empty.log")], "no fast part"],
    ] as const) {
      writeFileSync(path.join(root, "empty.log"), "");
      const partial = step(root, {
        ...steps.COVERAGE,
        args: [...steps.COVERAGE.args, ...logs],
      });
      expect(partial.output).toContain(
        `infrastructure failure: the coverage lines came from ${from}, and a complete check needs the full part alone or the linux and mac parts together`,
      );
      expect(partial.status, partial.output).toBe(2);
    }
    expect(merged.output).toContain("tools/coverage.json was missing");
    expect(
      JSON.parse(readFileSync(path.join(root, "tools/coverage.json"), "utf8")),
    ).toEqual({
      "crates/one": ["cargo", "headless"],
      "packages/a": ["headless"],
      "packages/b": ["headless"],
      scripts: ["headless"],
    });
  },
);

function closureOf(entry: string): Array<string> {
  const { imports } = JSON.parse(
    readFileSync(path.join(repo, "package.json"), "utf8"),
  ) as { imports: Record<string, string> };
  const seen = new Set<string>();
  const pending = [entry];
  for (let file = pending.pop(); file != null; file = pending.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    const text = readFileSync(path.join(repo, file), "utf8");
    for (const [, specifier = ""] of text.matchAll(
      /(?:from|import)\s*(?:\(\s*)?"([^"]+)"/g,
    )) {
      if (specifier.startsWith("."))
        pending.push(path.join(path.dirname(file), specifier));
      for (const [key, target] of Object.entries(imports))
        if (specifier.startsWith(key.replace("*", "")))
          pending.push(
            path.normalize(
              target.replace("*", () => specifier.slice(key.length - 1)),
            ),
          );
    }
  }
  return [...seen];
}

control(
  ["COVERAGE"],
  "coverage runs in a checkout without node_modules, as the gate's worktree is, and ends anything but a found gap with exit 2",
  () => {
    const files = closureOf("scripts/coverage.ts");
    expect(files).toContain("scripts/device-suites.ts");
    const root = scratch({
      ...Object.fromEntries(
        [...files, "package.json"].map((file) => [
          file,
          readFileSync(path.join(repo, file), "utf8"),
        ]),
      ),
      "tools/coverage-gaps.json": "[]\n",
      "other.log": `ok coverage 0.4 s: coverage mac ${"0".repeat(24)} AAA= AAA=\nok coverage 0.2 s: coverage linux ${"0".repeat(24)} AAA= AAA=\n`,
    });
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["add", "-A"], { cwd: root });
    const loaded = step(root, {
      ...steps.COVERAGE,
      args: [...steps.COVERAGE.args, "other.log"],
    });
    expect(loaded.output).not.toContain("ERR_MODULE_NOT_FOUND");
    expect(loaded.output).toContain(
      "infrastructure failure: a fast part listed different source files",
    );
    expect(loaded.status, loaded.output).toBe(2);
    const crashed = step(root, {
      ...steps.COVERAGE,
      args: [...steps.COVERAGE.args, "missing.log"],
    });
    expect(crashed.output).toContain(
      "infrastructure failure: the coverage check could not finish: ENOENT",
    );
    expect(crashed.status, crashed.output).toBe(2);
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

function modules(entry: string, found: Record<string, string> = {}) {
  if (found[entry] != null) return found;
  found[entry] = readFileSync(path.join(repo, entry), "utf8");
  const names = found[entry].matchAll(/from "(\.[^"]+)"/g);
  for (const [, name = ""] of names)
    modules(path.join(path.dirname(entry), name), found);
  return found;
}

function binding(lib: string, extra: Record<string, string> = {}): string {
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
    "scripts/binding-targets.ts": readFileSync(
      path.join(repo, "scripts/binding-targets.ts"),
      "utf8",
    ),
    "scripts/local-paths.ts": readFileSync(
      path.join(repo, "scripts/local-paths.ts"),
      "utf8",
    ),
    "scripts/build-codecs.ts":
      "export function hostSlice(): null {\n  return null;\n}\n\nexport async function buildCodecs(): Promise<void> {}\n",
    "scripts/webrtc/unit.ts": "export function refreshHeadless(): void {}\n",
    ...addon("node", lib),
    ...addon("gpu-node", "pub fn two() -> i32 {\n    2\n}\n"),
    ...extra,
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

const COMPILES_C = {
  "Cargo.toml":
    '[workspace]\nresolver = "3"\nmembers = ["crates/node", "crates/gpu-node", "crates/codec", "crates/cc"]\n',
  "crates/node/Cargo.toml": `${addon("node", "")["crates/node/Cargo.toml"]}\n[dependencies]\ncodec = { path = "../codec" }\n`,
  "crates/cc/Cargo.toml":
    '[package]\nname = "cc"\nversion = "1.0.0"\nedition = "2024"\n',
  "crates/cc/src/lib.rs": `pub fn compile(file: &str) {
    let out = std::env::var("OUT_DIR").unwrap();
    let status = std::process::Command::new("cc")
        .args(["-c", file, "-o"])
        .arg(std::path::Path::new(&out).join("codec.o"))
        .status()
        .unwrap();
    assert!(status.success());
}
`,
  "crates/codec/Cargo.toml":
    '[package]\nname = "codec"\nversion = "1.0.0"\nedition = "2024"\nbuild = "build.rs"\n\n[build-dependencies]\ncc = { path = "../cc" }\n',
  "crates/codec/build.rs":
    'fn main() {\n    println!("cargo:rerun-if-changed=codec.c");\n    cc::compile("codec.c");\n}\n',
  "crates/codec/codec.c": "int codec(void) { return 1; }\n",
  "crates/codec/src/lib.rs": "",
};

function executable(file: string, body: string): void {
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

function pathWith(folder: string): { PATH: string } {
  return { PATH: `${folder}${path.delimiter}${process.env.PATH ?? ""}` };
}

control(
  ["CLEAN_COMPILED"],
  "compiler makes the next build compile the binding's C again after a compiler update, also when a build ran by itself in between, when a cleanup was cut off, and when the marker is missing or unreadable, and keeps it otherwise; red under the plants stale-objects (never cleans), marker-by-build (a build writes the marker), and marker-first (the marker is written before the cleanup)",
  () => {
    const root = binding("pub fn one() -> i32 {\n    1\n}\n", {
      ...COMPILES_C,
      ...modules("scripts/clean-compiled.ts"),
      "scripts/webrtc/unit.ts":
        'export const HEADLESS_LIBRARY = "";\n\nexport function hasWebRTC(): boolean {\n  return false;\n}\n\nexport function refreshHeadless(): void {}\n',
    });
    const marker = path.join(root, "target/debug/nativium-compiler");
    const log = path.join(root, "compiled");
    const compiler = (version: string): string => {
      const folder = path.join(root, version);
      mkdirSync(folder);
      for (const name of ["cc", "c++"]) {
        const real = execFileSync("sh", ["-c", `command -v ${name}`], {
          encoding: "utf8",
        }).trim();
        executable(
          path.join(folder, name),
          `[ "$1" = --version ] && { echo "${name} (GCC) ${version}"; exit 0; }\n[ "$1" = -c ] && echo "$2" >> "${log}"\nexec "${real}" "$@"`,
        );
      }
      return folder;
    };
    const build = (folder: string): number => {
      writeFileSync(log, "");
      const { status, output } = step(root, steps.BUILD_NODE, pathWith(folder));
      expect(status, output).toBe(0);
      return readFileSync(log, "utf8").split("\n").length - 1;
    };
    const fast = (folder: string): number => {
      const { status, output } = step(
        root,
        steps.CLEAN_COMPILED,
        pathWith(folder),
      );
      expect(status, output).toBe(0);
      return build(folder);
    };
    const old = compiler("16.2.1-3");
    const updated = compiler("16.2.1-4");
    const newest = compiler("16.2.1-5");
    expect(fast(old)).toBe(1);
    expect(fast(old)).toBe(0);
    expect(build(updated), "a build by itself keeps old objects").toBe(0);
    if (isPlanted("marker-by-build"))
      writeFileSync(
        marker,
        readFileSync(marker, "utf8").replaceAll("16.2.1-3", "16.2.1-4"),
      );
    expect(fast(updated), "after an update and a build by itself").toBe(1);
    expect(fast(updated)).toBe(0);
    const cargo = execFileSync("sh", ["-c", "command -v cargo"], {
      encoding: "utf8",
    }).trim();
    executable(
      path.join(newest, "cargo"),
      `[ "$1" = clean ] && exit 1\nexec "${cargo}" "$@"`,
    );
    const cutOff = step(root, steps.CLEAN_COMPILED, pathWith(newest));
    expect(cutOff.status, cutOff.output).not.toBe(0);
    rmSync(path.join(newest, "cargo"));
    expect(fast(newest), "after a cleanup that was cut off").toBe(1);
    rmSync(marker);
    expect(fast(newest), "without a marker").toBe(1);
    writeFileSync(marker, "");
    expect(fast(newest), "with an unreadable marker").toBe(1);
    executable(path.join(newest, "cc"), "exit 1");
    const unknown = step(root, steps.CLEAN_COMPILED, pathWith(newest));
    expect(unknown.status, unknown.output).toBe(75);
    expect(unknown.output).toContain(
      "infrastructure failure: can't tell which C compiler",
    );
  },
  300_000,
);

it("fast.ts ends the part before it builds or tests anything when the compiler step fails, and the control that runs the step beside the others tests anyway", () => {
  const source = modules("scripts/fast.ts");
  const ranWith = (
    fast: string,
    exit: number,
  ): { status: number | null; ran: Array<string> } => {
    const stubs = [
      NODE,
      RUST,
      CLEAN_COMPILED,
      BUILD_NODE,
      WPT_CHECKOUTS,
      HERMES_INSTALL,
      VITEST,
      COVERAGE,
    ].map(({ name, args }): [string, string] => [
      args[0] ?? "",
      `import { appendFileSync } from "node:fs";\nappendFileSync("ran", ${JSON.stringify(`${name}\n`)});\nprocess.exitCode = ${name === CLEAN_COMPILED.name ? exit : 0};\n`,
    ]);
    const root = scratch({
      ...source,
      "scripts/fast.ts": fast,
      ...Object.fromEntries(stubs),
      ran: "",
      "package.json": JSON.stringify({ type: "module" }),
      "bin/report": "",
    });
    executable(path.join(root, "bin/pnpm"), "exit 0");
    const { status } = step(
      root,
      { name: "fast", command: process.execPath, args: ["scripts/fast.ts"] },
      {
        ...pathWith(path.join(root, "bin")),
        NATIVIUM_FAST_PART: "mac",
        NATIVIUM_JOB_REPORT: path.join(root, "bin/report"),
      },
    );
    return {
      status,
      ran: readFileSync(path.join(root, "ran"), "utf8").trim().split("\n"),
    };
  };
  const real = source["scripts/fast.ts"] ?? "";
  const first = [NODE.name, RUST.name, CLEAN_COMPILED.name];
  expect(ranWith(real, 0)).toEqual({
    status: 0,
    ran: [
      ...first,
      BUILD_NODE.name,
      WPT_CHECKOUTS.name,
      HERMES_INSTALL.name,
      VITEST.name,
      COVERAGE.name,
    ],
  });
  expect(ranWith(real, 1)).toEqual({ status: 3, ran: first });
  const beside = real
    .replace("[NODE, RUST, CLEAN_COMPILED]", "[NODE, RUST]")
    .replace(
      "? await Promise.all([",
      "? await Promise.all([didPass(CLEAN_COMPILED),",
    );
  expect(ranWith(beside, 1).ran).toContain(VITEST.name);
});

control(
  ["KIT_SYNC"],
  "kit sync generates SvelteKit's types for both SvelteKit apps, regenerates them once a route is added, and fails on a config it can't load",
  () => {
    const apps = [
      ["apps/kit", "kit"],
      ["frameworks/sveltekit", "framework-sveltekit"],
    ];
    const { packageManager } = JSON.parse(
      readFileSync(path.join(repo, "package.json"), "utf8"),
    ) as { packageManager: string };
    const files: Record<string, string> = {
      "package.json": JSON.stringify({
        name: "root",
        private: true,
        packageManager,
      }),
      "pnpm-workspace.yaml": `packages:\n${apps.map(([folder]) => `  - ${folder}\n`).join("")}`,
    };
    for (const [folder, name] of apps) {
      files[`${folder}/package.json`] = JSON.stringify({
        name,
        private: true,
        type: "module",
      });
      files[`${folder}/vite.config.js`] =
        'import { sveltekit } from "@sveltejs/kit/vite";\nexport default { plugins: [sveltekit()] };\n';
      files[`${folder}/src/app.html`] =
        "<!doctype html><html><head>%sveltekit.head%</head><body>%sveltekit.body%</body></html>\n";
      files[`${folder}/src/routes/+page.svelte`] = "<p>planted</p>\n";
    }
    const root = scratch(files);
    for (const [folder = ""] of apps) {
      const modules = path.join(repo, folder, "node_modules");
      mkdirSync(path.join(root, folder, "node_modules"));
      for (const name of readdirSync(modules))
        if (name !== "$app")
          symlinkSync(
            path.join(modules, name),
            path.join(root, folder, "node_modules", name),
          );
    }
    const synced = step(root, steps.KIT_SYNC);
    expect(synced.status, synced.output).toBe(0);
    for (const [folder = ""] of apps)
      expect(
        existsSync(
          path.join(root, folder, ".svelte-kit/types/src/routes/$types.d.ts"),
        ),
        folder,
      ).toBe(true);
    const added = path.join(root, "apps/kit/src/routes/added");
    mkdirSync(added);
    writeFileSync(path.join(added, "+page.svelte"), "<p>added</p>\n");
    const resynced = step(root, steps.KIT_SYNC);
    expect(resynced.status, resynced.output).toBe(0);
    expect(
      existsSync(
        path.join(
          root,
          "apps/kit/.svelte-kit/types/src/routes/added/$types.d.ts",
        ),
      ),
    ).toBe(true);
    writeFileSync(
      path.join(root, "frameworks/sveltekit/vite.config.js"),
      "export default { plugins: [ };\n",
    );
    const broken = step(root, steps.KIT_SYNC);
    expect(broken.status, broken.output).not.toBe(0);
    expect(broken.output).toContain("vite.config.js");
  },
);

function git(cwd: string, args: Array<string>): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function plantedCommit(checkout: string, tree: string): string {
  return git(checkout, [
    "-c",
    "user.name=control",
    "-c",
    "user.email=control@localhost",
    "commit-tree",
    tree,
    "-m",
    "planted",
  ]);
}

control(
  ["WPT_CHECKOUTS"],
  "wpt checkouts restore each checkout's pinned commit, folders, and edited files, and fail when origin lacks the commit",
  () => {
    const root = scratch({});
    const roots = {
      SN_WPT: "wpt",
      SN_WEBAUDIO_WPT: "wpt-webaudio",
      SN_WEBRTC_WPT: "wpt-webrtc",
    };
    const env: Record<string, string> = {};
    const folders = new Map<string, string>();
    for (const [variable, name] of Object.entries(roots)) {
      const source = path.join(path.dirname(WPT_ROOT), name);
      const checkout = path.join(root, name);
      mkdirSync(checkout);
      git(checkout, ["init", "-q"]);
      writeFileSync(
        path.join(checkout, ".git/objects/info/alternates"),
        `${path.join(source, ".git/objects")}\n`,
      );
      copyFileSync(
        path.join(source, ".git/shallow"),
        path.join(checkout, ".git/shallow"),
      );
      for (const [key, value] of [
        ["core.repositoryformatversion", "1"],
        ["extensions.partialClone", "origin"],
        ["remote.origin.url", source],
        ["remote.origin.promisor", "true"],
        ["remote.origin.partialclonefilter", "blob:none"],
        ["gc.auto", "0"],
        ["maintenance.auto", "false"],
      ] as const)
        git(checkout, ["config", key, value]);
      git(checkout, ["sparse-checkout", "set", "resources"]);
      git(checkout, ["checkout", "-q", "--detach", WPT_COMMIT]);
      git(checkout, [
        "checkout",
        "-q",
        "--detach",
        plantedCommit(checkout, `${WPT_COMMIT}:`),
      ]);
      env[variable] = checkout;
      folders.set(checkout, git(source, ["sparse-checkout", "list"]));
    }
    const restored = step(repo, steps.WPT_CHECKOUTS, env);
    expect(restored.status, restored.output).toBe(0);
    for (const [checkout, list] of folders) {
      expect(git(checkout, ["rev-parse", "HEAD"]), checkout).toBe(WPT_COMMIT);
      expect(git(checkout, ["sparse-checkout", "list"]), checkout).toBe(list);
      for (const folder of list.split("\n"))
        expect(existsSync(path.join(checkout, folder)), folder).toBe(true);
    }
    const edited = path.join(root, "wpt/resources/testharness.js");
    const original = readFileSync(edited, "utf8");
    writeFileSync(edited, "planted\n");
    const cleaned = step(repo, steps.WPT_CHECKOUTS, env);
    expect(cleaned.status, cleaned.output).toBe(0);
    expect(readFileSync(edited, "utf8")).toBe(original);
    const empty = path.join(root, "empty.git");
    git(root, ["init", "-q", "--bare", empty]);
    const stranded = path.join(root, "stranded");
    env.SN_WEBRTC_WPT = stranded;
    mkdirSync(stranded);
    git(stranded, ["init", "-q"]);
    git(stranded, ["remote", "add", "origin", empty]);
    git(stranded, ["sparse-checkout", "set", "resources"]);
    git(stranded, [
      "checkout",
      "-q",
      "--detach",
      plantedCommit(
        stranded,
        git(stranded, ["hash-object", "-t", "tree", "-w", "/dev/null"]),
      ),
    ]);
    const missing = step(repo, steps.WPT_CHECKOUTS, env);
    expect(missing.status, missing.output).not.toBe(0);
    expect(missing.output).toContain(WPT_COMMIT);
  },
  180_000,
);

control(
  ["HERMES_INSTALL"],
  "hermes install replaces a stale install with the build its patches name, removes stale builds, which an install by the CLI never does, and fails when the build is missing",
  () => {
    const root = scratch({
      "hermes/patches/0001-planted.patch": "planted\n",
      "packages/cli/hermesc/KEY": "stale",
      "packages/cli/hermesc/osx-bin/hermesc": "stale",
    });
    git(root, ["init", "-q"]);
    mkdirSync(path.join(root, "scripts"));
    for (const script of [
      "scripts/hermes.ts",
      "scripts/hermes-licenses.ts",
      "scripts/depot-tools.ts",
      "scripts/local-paths.ts",
    ])
      copyFileSync(path.join(repo, script), path.join(root, script));
    const key = hermesKey(root);
    const home = scratch({});
    for (const file of [
      "DONE",
      "LICENSE",
      "ios/hermesvm.xcframework/Info.plist",
      "ios/include/hermes.h",
      "android/maven/hermes.pom",
      "macos/bin/hermesc",
      "linux/hermesc",
      "windows-x64/hermesc.exe",
      "windows-arm64/hermesc.exe",
    ]) {
      const target = path.join(home, ".cache/nativium/hermes", key, file);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, key);
    }
    const builds = path.join(home, ".cache/nativium/hermes");
    const old = path.join(builds, "1.0.0-000000000001");
    const symbols = path.join(old, DEVICE_SYMBOLS);
    mkdirSync(symbols, { recursive: true });
    writeFileSync(path.join(old, "DONE"), "");
    const unfinished = path.join(builds, "1.0.0-000000000002");
    mkdirSync(unfinished);
    utimesSync(unfinished, 0, 0);
    const compiler = path.join(root, "packages/cli/hermesc");
    const expectInstalled = (): void => {
      for (const file of ["KEY", "osx-bin/hermesc", "linux64-bin/hermesc"])
        expect(readFileSync(path.join(compiler, file), "utf8"), file).toBe(key);
    };
    vi.stubEnv("HOME", home);
    try {
      installHermes(root);
    } finally {
      vi.unstubAllEnvs();
    }
    expectInstalled();
    expect(existsSync(symbols)).toBe(true);
    expect(existsSync(unfinished)).toBe(true);

    writeFileSync(path.join(compiler, "KEY"), "stale");
    writeFileSync(path.join(compiler, "osx-bin/hermesc"), "stale");
    const installed = step(root, steps.HERMES_INSTALL, { HOME: home });
    expect(installed.status, installed.output).toBe(0);
    expectInstalled();
    expect(existsSync(symbols)).toBe(false);
    expect(existsSync(unfinished)).toBe(false);
    writeFileSync(
      path.join(root, "hermes/patches/0002-unbuilt.patch"),
      "unbuilt\n",
    );
    const unbuilt = step(root, steps.HERMES_INSTALL, { HOME: home });
    expect(unbuilt.status, unbuilt.output).not.toBe(0);
    expect(unbuilt.output).toContain(
      `Hermes ${hermesKey(root)} isn't built yet`,
    );
  },
);

async function coverAfter(
  didTest: boolean,
  hasReads: boolean,
): Promise<{ passed: boolean; ran: Array<string> }> {
  const ran: Array<string> = [];
  const isPassed = await didTestThenCover(
    async (step) => {
      ran.push(step.name);
      return step.name === VITEST.name ? didTest : hasReads;
    },
    () => hasReads,
  );
  return { passed: isPassed, ran };
}

it("fast runs its vitest step under the limit its planned makespan sets, so a part planned past 900 s isn't stopped at 900 s", async () => {
  const limits: Array<number | undefined> = [];
  const planned = process.env.NATIVIUM_FAST_PLANNED_MS;
  process.env.NATIVIUM_FAST_PLANNED_MS = "982000";
  try {
    await didTestThenCover(
      async (step) => {
        limits.push(step.limit);
        return true;
      },
      () => true,
    );
  } finally {
    if (planned == null) delete process.env.NATIVIUM_FAST_PLANNED_MS;
    else process.env.NATIVIUM_FAST_PLANNED_MS = planned;
  }
  expect(limits[0]).toBe(1473);
});

it("fast checks coverage after a failed test run that wrote its reads, so a part that passes on a rerun still has its coverage line, and never without the reads unless the tests passed", async () => {
  expect(await coverAfter(true, true)).toEqual({
    passed: true,
    ran: ["vitest", "coverage"],
  });
  expect(await coverAfter(false, true)).toEqual({
    passed: false,
    ran: ["vitest", "coverage"],
  });
  expect(await coverAfter(false, false)).toEqual({
    passed: false,
    ran: ["vitest"],
  });
  expect(await coverAfter(true, false)).toEqual({
    passed: false,
    ran: ["vitest", "coverage"],
  });
});

it("every step fast.ts runs comes from fast-steps.ts and has a control here", () => {
  const sources = {
    fast: readFileSync(path.join(repo, "scripts/fast.ts"), "utf8"),
    controls: readFileSync(path.join(repo, "scripts/controls.test.ts"), "utf8"),
  };
  expect(uncontrolledSteps(sources)).toEqual([]);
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
    planted(`${sources.fast}\nconst launch = runGroup;\nlaunch("true");\n`),
  ).toEqual([expect.stringMatching(/: uses runGroup outside didPass/)]);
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

it(
  "the commit hook refuses a staged conflict marker and a staged debugger statement, and passes clean code",
  { timeout: 120_000 },
  () => {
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
  },
);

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
