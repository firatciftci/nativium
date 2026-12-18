import type { Buffer } from "node:buffer";
import type { TestSpecification } from "vitest/node";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { createVitest } from "vitest/node";
import { filesOf, releaseTooling } from "#cli-test/frameworks/release";
import type { Entry } from "./test-trace.ts";

type Cache = {
  version: number;
  hashes: Record<string, string>;
  global: Array<string>;
  files: Record<string, Array<string>>;
};

type Recorded = {
  modules: Array<string>;
  config?: { deps: Array<number> };
  globalSetup?: { deps: Array<number> };
  files: Record<string, { deps: Array<number> }>;
};

const VERSION = 2;
const BUILT = /^crates\/node\/npm\/[^/]+\/[^/]+\.(?:node|dylib|so|dll)$/;
const PROVIDED: Record<string, (() => string) | null> = {
  chromium: null,
  chromiumLauncher: null,
  phone: null,
  releaseTooling: () => JSON.stringify(releaseTooling()),
};
const GLOBAL = [
  "env:platform",
  "read:pnpm-lock.yaml",
  "read:vitest.config.ts",
  "read:scripts/test-cache.ts",
  "read:scripts/test-trace.ts",
  "read:scripts/test-trace-setup.ts",
];
const root = path.resolve(import.meta.dirname, "..");
const store = path.join(root, ".nativium", "test-cache");
const traces = path.join(store, "trace");
const saved = path.join(store, "cache.json");
const auditShare = Number(process.env.NATIVIUM_TEST_AUDIT ?? "0.1");
const memo = new Map<string, string>();
const byName = (left: string, right: string) => left.localeCompare(right);

function digest(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex").slice(0, 24);
}

function sourcesOfBuilt(): string {
  const known = memo.get("built");
  if (known != null) return known;
  const value = digest(
    filesOf([
      "crates",
      "vendor",
      "Cargo.toml",
      "Cargo.lock",
      "scripts/build-node.ts",
      "scripts/webrtc",
    ]) + execFileSync("rustc", ["-V"], { cwd: root, encoding: "utf8" }),
  );
  memo.set("built", value);
  return value;
}

function ignoredOf(names: Array<string>): Set<string> {
  try {
    return new Set(
      execFileSync("git", ["check-ignore", "--stdin"], {
        cwd: root,
        encoding: "utf8",
        input: names.join("\n"),
      }).split("\n"),
    );
  } catch {
    return new Set();
  }
}

function pathPrint(name: string): string {
  const full = path.join(root, name);
  const stat = statSync(full, { throwIfNoEntry: false });
  if (stat == null) return "absent";
  if (!stat.isFile() && !stat.isDirectory()) return "other";
  if (stat.isFile())
    return BUILT.test(name)
      ? `built ${sourcesOfBuilt()}`
      : digest(readFileSync(full));
  const names = readdirSync(full, { withFileTypes: true }).map(
    (entry) => `${entry.name}${entry.isDirectory() ? "/" : ""}`,
  );
  const skipped = ignoredOf(names.map((entry) => path.posix.join(name, entry)));
  const kept = names.filter(
    (entry) => !skipped.has(path.posix.join(name, entry)),
  );
  return `dir ${digest(kept.toSorted(byName).join("\n"))}`;
}

function fingerprint(key: string): string {
  const known = memo.get(key);
  if (known != null) return known;
  const colon = key.indexOf(":");
  const kind = key.slice(0, colon);
  const name = key.slice(colon + 1);
  const value =
    kind === "env"
      ? `${process.version} ${process.platform} ${process.arch} ${os.release()}`
      : kind === "provide"
        ? (PROVIDED[name]?.() ?? "unknown")
        : kind === "tree"
          ? filesOf([name])
          : pathPrint(name);
  memo.set(key, value);
  return value;
}

function isCurrent(cache: Cache, keys: Array<string>): boolean {
  return keys.every((key) => fingerprint(key) === cache.hashes[key]);
}

function load(): Cache {
  const empty = { version: VERSION, hashes: {}, global: [], files: {} };
  if (!existsSync(saved)) return empty;
  const cache = JSON.parse(readFileSync(saved, "utf8")) as Cache;
  return cache.version === VERSION && isCurrent(cache, cache.global)
    ? cache
    : empty;
}

function relative(file: string): string | undefined {
  if (file.includes("\0")) return undefined;
  const name = path.relative(root, file.split("?", 1)[0] ?? file);
  return name.startsWith("..") || path.isAbsolute(name) ? undefined : name;
}

function readTraces(): Map<string, Array<Entry>> {
  const entries = new Map<string, Array<Entry>>();
  for (const name of readdirSync(traces)) {
    const lines = readFileSync(path.join(traces, name), "utf8").split("\n");
    for (const line of lines) {
      if (line === "") continue;
      const { file, ...entry } = JSON.parse(line) as Entry & { file: string };
      entries.set(file, [...(entries.get(file) ?? []), entry]);
    }
  }
  return entries;
}

function ignored(paths: Array<string>): Array<string> {
  if (paths.length === 0) return [];
  let output: string;
  try {
    output = execFileSync("git", ["check-ignore", "--no-index", "--stdin"], {
      cwd: root,
      input: paths.join("\n"),
      encoding: "utf8",
    });
  } catch (error) {
    output = String((error as { stdout?: unknown }).stdout ?? "");
  }
  return output.split("\n").filter((line) => line !== "");
}

function moduleKeys(project: Recorded, indexes: Array<number>): Array<string> {
  const keys: Array<string> = [];
  for (const index of indexes) {
    const module = project.modules[index];
    const name =
      module == null ? undefined : relative(path.resolve(root, module));
    if (name != null) keys.push(`read:${name}`);
  }
  return keys;
}

function readModules(cacheDir: string): {
  global: Array<string>;
  files: Map<string, Array<string>>;
} {
  const files = new Map<string, Array<string>>();
  const source = path.join(cacheDir, "dependencies.json");
  if (!existsSync(source)) return { global: [], files };
  const { version, projects } = JSON.parse(readFileSync(source, "utf8")) as {
    version: number;
    projects: Record<string, Recorded>;
  };
  if (version !== 2) return { global: [], files };
  const global = new Set<string>();
  for (const project of Object.values(projects)) {
    const shared = [
      ...(project.config?.deps ?? []),
      ...(project.globalSetup?.deps ?? []),
    ];
    for (const key of moduleKeys(project, shared)) global.add(key);
    for (const [file, record] of Object.entries(project.files))
      files.set(file, moduleKeys(project, record.deps));
  }
  return { global: [...global], files };
}

function configFiles(): Array<string> {
  return execFileSync(
    "git",
    ["ls-files", "--", "*package.json", "*tsconfig*.json"],
    { cwd: root, encoding: "utf8" },
  )
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => `read:${line}`);
}

function inputsOf(
  modules: Array<string>,
  entries: Array<Entry>,
  isOutput: (name: string) => boolean,
): Array<string> | undefined {
  const keys = new Set(modules.filter((key) => !isOutput(key.slice(5))));
  for (const entry of entries) {
    if (entry.kind === "opaque") return undefined;
    if (entry.kind === "provide") {
      if (PROVIDED[entry.key] !== null) keys.add(`provide:${entry.key}`);
    } else if (entry.kind !== "write" && !isOutput(entry.path))
      keys.add(`${entry.kind}:${entry.path}`);
  }
  return [...keys].toSorted(byName);
}

const cache = load();
rmSync(traces, { recursive: true, force: true });
mkdirSync(traces, { recursive: true });
const preload = `--import=${pathToFileURL(path.join(root, "scripts/test-trace.ts")).href}`;
process.env.NODE_OPTIONS =
  `${process.env.NODE_OPTIONS ?? ""} ${preload}`.trim();
process.env.NATIVIUM_TEST_TRACE = traces;

const vitest = await createVitest({
  watch: false,
  experimental: { recordDependencies: true },
});
await vitest.standalone();
const fileOf = (specification: TestSpecification) =>
  relative(specification.moduleId) ?? specification.moduleId;
const MAC = [
  "tools/oracle/**",
  "**/*-chromium.test.ts",
  "packages/core/test/editing.test.ts",
  "packages/core/test/editor.test.ts",
  "packages/core/test/dom.test.ts",
  "packages/cli/test/build.test.ts",
  "packages/cli/test/head.test.ts",
  "packages/cli/test/computed-worker.test.ts",
  "packages/cli/test/discard.test.ts",
  "packages/cli/test/navigation-documents.test.ts",
  "packages/cli/test/navigation-transitions.test.ts",
  "packages/cli/test/xcode-project.test.ts",
  "packages/cli/test/ios-package.test.ts",
  "packages/cli/test/licenses.test.ts",
];
const part = process.env.NATIVIUM_FAST_PART;
const globbed = await vitest.globTestSpecifications();
const specifications = globbed.filter(
  (specification) =>
    part == null ||
    MAC.some((pattern) => path.matchesGlob(fileOf(specification), pattern)) ===
      (part === "mac"),
);
const reusable = new Set<string>();
for (const specification of specifications) {
  const file = fileOf(specification);
  const keys = cache.files[file];
  if (keys != null && isCurrent(cache, keys)) reusable.add(file);
}
const audited = new Set<string>();
for (const file of reusable) if (Math.random() < auditShare) audited.add(file);
const selected = specifications.filter((specification) => {
  const file = fileOf(specification);
  return !reusable.has(file) || audited.has(file);
});
const result =
  selected.length > 0
    ? await vitest.runTestSpecifications(selected)
    : { testModules: [], unhandledErrors: [] };
const passed = new Set<string>();
const failed = new Set<string>();
for (const testModule of result.testModules) {
  const state = testModule.state();
  (state === "passed" || state === "skipped" ? passed : failed).add(
    relative(testModule.moduleId) ?? testModule.moduleId,
  );
}
const recorded = readModules(vitest.viteConfig.cacheDir);
await vitest.close();

const traced = readTraces();
const writes = new Set<string>();
for (const entries of traced.values())
  for (const entry of entries)
    if (entry.kind === "write") writes.add(entry.path);
const outputs = ignored([...writes]);
const isOutput = (name: string) =>
  name.startsWith(`.nativium${path.sep}test-cache`) ||
  outputs.some(
    (output) => name === output || name.startsWith(`${output}${path.sep}`),
  );

const next: Cache = { version: VERSION, hashes: {}, global: [], files: {} };
function save(): void {
  next.global = [...GLOBAL, ...configFiles(), ...recorded.global];
  for (const file of reusable)
    if (!audited.has(file)) next.files[file] = cache.files[file] ?? [];
  for (const file of passed) {
    const modules = recorded.files.get(file);
    const keys =
      modules == null
        ? undefined
        : inputsOf(modules, traced.get(file) ?? [], isOutput);
    if (keys != null) next.files[file] = keys;
  }
  for (const keys of [next.global, ...Object.values(next.files)])
    for (const key of keys) next.hashes[key] = fingerprint(key);
  writeFileSync(saved, JSON.stringify(next));
}

if (result.unhandledErrors.length === 0 && recorded.global.length > 0) {
  try {
    save();
  } catch (error) {
    next.files = {};
    rmSync(saved, { force: true });
    process.stdout.write(`test cache: not saved: ${String(error)}\n`);
  }
}

const recordedCount = Object.keys(next.files).length;
const disagreements: Array<string> = [];
for (const file of failed) if (audited.has(file)) disagreements.push(file);
appendFileSync(
  path.join(store, "audit.jsonl"),
  `${JSON.stringify({ at: new Date().toISOString(), reused: reusable.size - audited.size, audited: audited.size, failed: disagreements })}\n`,
);
const failures =
  disagreements.length > 0 ? ` (${disagreements.join(", ")} failed)` : "";
process.stdout.write(
  `test cache: reused ${reusable.size - audited.size} of ${specifications.length} files, audited ${audited.size}${failures}, recorded ${recordedCount}\n`,
);
process.exitCode = failed.size > 0 || result.unhandledErrors.length > 0 ? 1 : 0;
