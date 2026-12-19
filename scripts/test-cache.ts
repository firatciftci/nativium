#!/usr/bin/env node
import type { TestSpecification } from "vitest/node";
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { configDefaults } from "vitest/config";
import { createVitest } from "vitest/node";
import { releaseTooling } from "#cli-test/frameworks/release";
import type { Entry } from "./test-trace.ts";
import { diskFullMessage, fullPathIn, isDiskFull } from "./disk-full.ts";
import { fingerprints, openStore, pickAudits } from "./test-store.ts";

type Recorded = {
  modules: Array<string>;
  config?: { deps: Array<number> };
  globalSetup?: { deps: Array<number> };
  files: Record<string, { deps: Array<number> }>;
};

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
  "read:scripts/test-store.ts",
  "read:scripts/test-trace.ts",
  "read:scripts/test-trace-setup.ts",
];
const MAC = [
  "tools/oracle/**",
  "**/*-chromium.test.ts",
  "**/*-chromium.*.test.ts",
  "packages/core/test/editing.test.ts",
  "packages/core/test/editor.test.ts",
  "packages/core/test/dom.test.ts",
  "packages/cli/test/build.*.test.ts",
  "packages/cli/test/head.test.ts",
  "packages/cli/test/computed-worker.test.ts",
  "packages/cli/test/discard.test.ts",
  "packages/cli/test/navigation-documents.test.ts",
  "packages/cli/test/navigation-transitions.test.ts",
  "packages/cli/test/xcode-project.test.ts",
  "packages/cli/test/ios-package.test.ts",
  "packages/cli/test/licenses.test.ts",
  "packages/cli/test/vm.test.ts",
  "packages/cli/test/symbolicate.test.ts",
  "scripts/disk-full.test.ts",
  "packages/core/test/stack.test.ts",
  "packages/core/test/resource-management.test.ts",
  "packages/core/test/reference-error.test.ts",
  "packages/core/test/webaudio-wpt.test.ts",
  "packages/core/test/webrtc-wpt.*.test.ts",
  "packages/core/test/webrtc-encoded-wpt.*.test.ts",
];
const OPT_IN = new Map([
  [
    "packages/core/test/khronos.test.ts",
    "runs only when SN_KHRONOS names a Khronos WebGL conformance checkout (pnpm gpu:khronos)",
  ],
  [
    "packages/core/test/cts.test.ts",
    "runs only when SN_CTS names a WebGPU CTS checkout (pnpm gpu:cts)",
  ],
]);
const root = process.cwd();
const traces = path.join(root, ".nativium", "test-cache", "trace");
const storeRoot =
  process.env.NATIVIUM_TEST_STORE ??
  path.join(os.homedir(), ".cache", "nativium", "test-results");
const store = openStore(storeRoot, fingerprints(root, PROVIDED));
const workers = Number(
  process.env.NATIVIUM_TEST_WORKERS ??
    Math.max(1, os.availableParallelism() - 1),
);
const byName = (left: string, right: string) => left.localeCompare(right);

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
    .map((line) =>
      line.endsWith("package.json") ? `manifest:${line}` : `read:${line}`,
    );
}

function inputsOf(
  modules: Array<string>,
  entries: Array<Entry>,
  isOutput: (name: string) => boolean,
): Array<string> | undefined {
  if (entries.every((entry) => entry.kind !== "begin")) return undefined;
  const keys = new Set(modules.filter((key) => !isOutput(key.slice(5))));
  for (const entry of entries) {
    if (entry.kind === "opaque") return undefined;
    if (entry.kind === "begin") continue;
    if (entry.kind === "provide") {
      if (PROVIDED[entry.key] !== null) keys.add(`provide:${entry.key}`);
    } else if (entry.kind === "var") keys.add(`var:${entry.name}`);
    else if (entry.kind !== "write" && !isOutput(entry.path))
      keys.add(`${entry.kind}:${entry.path}`);
  }
  return [...keys].toSorted(byName);
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

rmSync(traces, { recursive: true, force: true });
mkdirSync(traces, { recursive: true });
const pnpmBin =
  process.env.npm_execpath == null
    ? undefined
    : path.dirname(process.env.npm_execpath);
for (const key of Object.keys(process.env))
  if (
    /^(?:npm_|pnpm_config_|PNPM_PACKAGE_NAME$|PNPM_SCRIPT_SRC_DIR$)/i.test(key)
  )
    Reflect.deleteProperty(process.env, key);
process.env.PATH = (process.env.PATH ?? "")
  .split(path.delimiter)
  .filter(
    (entry) =>
      entry !== pnpmBin &&
      !entry.endsWith(`${path.sep}node_modules${path.sep}.bin`),
  )
  .join(path.delimiter);
const preload = `--import=${pathToFileURL(path.join(import.meta.dirname, "test-trace.ts")).href}`;
process.env.NODE_OPTIONS =
  `${process.env.NODE_OPTIONS ?? ""} ${preload}`.trim();
process.env.NATIVIUM_TEST_TRACE = traces;
process.env.NATIVIUM_TEST_ROOT = root;

function namesIn(folder: string): string {
  return existsSync(folder)
    ? readdirSync(folder).toSorted(byName).join(",")
    : "";
}

function textOf(file: string): string {
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

function dependencyPrint(): string {
  const modules = path.join(root, "node_modules");
  return [
    namesIn(modules),
    namesIn(path.join(modules, ".bin")),
    textOf(path.join(modules, ".modules.yaml")),
    textOf(path.join(modules, ".pnpm", "lock.yaml")),
  ].join("\n");
}

const atStart = new Map<string, string>();
const changedDependencies = new Set<string>();
const beforeRun = dependencyPrint();
const vitest = await createVitest({
  watch: false,
  experimental: { recordDependencies: true },
  reporters: [
    ...configDefaults.reporters,
    {
      onTestModuleQueued: (testModule) => {
        atStart.set(testModule.moduleId, dependencyPrint());
      },
      onTestModuleEnd: (testModule) => {
        if (atStart.get(testModule.moduleId) !== dependencyPrint())
          changedDependencies.add(
            relative(testModule.moduleId) ?? testModule.moduleId,
          );
      },
    },
  ],
});
await vitest.standalone();
const fileOf = (specification: TestSpecification) =>
  relative(specification.moduleId) ?? specification.moduleId;
const part = process.env.NATIVIUM_FAST_PART;
const globbed = await vitest.globTestSpecifications(process.argv.slice(2));
const specifications = globbed.filter(
  (specification) =>
    part == null ||
    MAC.some((pattern) => path.matchesGlob(fileOf(specification), pattern)) ===
      (part === "mac"),
);
const hits = new Map<string, number>();
const expected = new Map<string, number>();
const reasons = new Map<string, number>();
for (const specification of specifications) {
  const file = fileOf(specification);
  const { hit, ms, why } = store.find(file);
  if (hit != null) {
    hits.set(file, hit.ms);
    continue;
  }
  expected.set(file, ms ?? 5000);
  const reason =
    why ?? (ms == null ? "no result yet" : "no recorded fingerprints");
  reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
}
const share = process.env.NATIVIUM_TEST_AUDIT;
const audited =
  share == null
    ? pickAudits(
        [...hits].map(([file, ms]) => ({
          file,
          ms,
          auditedAt: store.auditedAt(file),
        })),
        [...expected.values()],
        workers,
      )
    : new Set([...hits.keys()].filter(() => Math.random() < Number(share)));
const selected = specifications.filter((specification) => {
  const file = fileOf(specification);
  return !hits.has(file) || audited.has(file);
});
writeFileSync(
  path.join(root, ".nativium", "test-cache", "last-run.json"),
  JSON.stringify({
    ran: selected.map((specification) => fileOf(specification)),
    audited: [...audited],
  }),
);
const result =
  selected.length > 0
    ? await vitest.runTestSpecifications(selected)
    : { testModules: [], unhandledErrors: [] };
const passed = new Map<string, number>();
const failed = new Set<string>();
const skipped: Array<string> = [];
for (const testModule of result.testModules) {
  const file = relative(testModule.moduleId) ?? testModule.moduleId;
  const state = testModule.state();
  if (changedDependencies.has(file)) failed.add(file);
  else if (state === "passed")
    passed.set(file, Math.round(testModule.diagnostic().duration));
  else if (state === "skipped") skipped.push(file);
  else failed.add(file);
}
const recorded = readModules(vitest.viteConfig.cacheDir);
await vitest.close();

const traced = readTraces();
const writes = new Set<string>();
for (const entries of traced.values())
  for (const entry of entries)
    if (entry.kind === "write") writes.add(entry.path);
const outputs = ignored([...writes].filter((name) => !path.isAbsolute(name)));
const isOutput = (name: string) =>
  name.startsWith(`.nativium${path.sep}test-cache`) ||
  (path.isAbsolute(name) &&
    [...writes].some(
      (output) =>
        path.isAbsolute(output) &&
        (name === output ||
          name.startsWith(`${output}${path.sep}`) ||
          output.startsWith(`${name}${path.sep}`)),
    )) ||
  outputs.some(
    (output) => name === output || name.startsWith(`${output}${path.sep}`),
  );

let count = 0;
const disagreements: Array<string> = [];
const full: { path: string | null } = { path: null };
try {
  if (result.unhandledErrors.length === 0 && recorded.global.length > 0) {
    const global = [...GLOBAL, ...configFiles(), ...recorded.global];
    for (const [file, ms] of passed) {
      const modules = recorded.files.get(file);
      const keys =
        modules == null
          ? undefined
          : inputsOf(modules, traced.get(file) ?? [], isOutput);
      if (keys != null && store.record(file, [...global, ...keys], ms)) count++;
    }
  }
  for (const file of audited) {
    if (failed.has(file)) disagreements.push(file);
    else store.markAudited(file);
  }
  appendFileSync(
    path.join(root, ".nativium", "test-cache", "audit.jsonl"),
    `${JSON.stringify({ at: new Date().toISOString(), reused: hits.size - audited.size, audited: audited.size, failed: disagreements })}\n`,
  );
} catch (error) {
  if (!isDiskFull(error)) throw error;
  full.path = error.path ?? storeRoot;
}
const failures =
  disagreements.length > 0 ? ` (${disagreements.join(", ")} failed)` : "";
const slowest = [...passed]
  .toSorted(([, left], [, right]) => right - left)
  .slice(0, 5)
  .map(([file, ms]) => `${file} ${seconds(ms)}`)
  .join(", ");
process.stdout.write(
  `test cache: reused ${hits.size - audited.size} of ${specifications.length} files, audited ${audited.size}${failures}, recorded ${count}\n`,
);
if (slowest !== "") process.stdout.write(`slowest: ${slowest}\n`);
const why = [...reasons]
  .toSorted(([, left], [, right]) => right - left)
  .slice(0, 5)
  .map(([reason, count]) => `${reason} (${count})`)
  .join(", ");
if (why !== "") process.stdout.write(`rerun because: ${why}\n`);
const unrun =
  part == null
    ? []
    : skipped.filter((file) => !OPT_IN.has(file)).toSorted(byName);
for (const file of unrun)
  process.stdout.write(
    `skipped file: ${file} skipped every test in the ${part} part, so no part runs it; move it to the part that can (MAC in scripts/test-cache.ts) or make the part able to run it\n`,
  );
for (const error of result.unhandledErrors)
  full.path ??= fullPathIn(
    error instanceof Error
      ? `${error.message}\n${error.stack ?? ""}`
      : String(error),
  );
const isChanged = dependencyPrint() !== beforeRun;
for (const file of changedDependencies)
  process.stdout.write(
    `node_modules changed while ${file} ran: a test must never install, prune, or write into the checkout's node_modules; run a binary directly from node_modules/.bin instead of through pnpm in a linked project, then reinstall with pnpm install\n`,
  );
if (isChanged && changedDependencies.size === 0)
  process.stdout.write(
    "node_modules changed during this run, outside any one test file: reinstall with pnpm install and find the global setup or process that wrote there\n",
  );
const isRed =
  failed.size > 0 ||
  unrun.length > 0 ||
  isChanged ||
  result.unhandledErrors.length > 0;
if (full.path != null) process.stdout.write(`${diskFullMessage(full.path)}\n`);
process.exit(full.path != null ? 75 : isRed ? 1 : 0);
