import type { TestModule } from "vitest/node";
import { spawnSync } from "node:child_process";
import { randomInt, randomUUID } from "node:crypto";
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { folderOf } from "./test-store.ts";

const MAC = [
  "tools/oracle/**",
  "**/*-chromium.test.ts",
  "**/*-chromium.*.test.ts",
  "packages/core/test/editing.test.ts",
  "packages/core/test/editor.test.ts",
  "packages/core/test/dom.test.ts",
  "packages/cli/test/build.*.test.ts",
  "packages/cli/test/head.test.ts",
  "packages/cli/test/token.test.ts",
  "packages/cli/test/computed-worker.test.ts",
  "packages/cli/test/discard.test.ts",
  "packages/cli/test/navigation-documents.test.ts",
  "packages/cli/test/navigation-transitions.test.ts",
  "packages/cli/test/xcode-project.test.ts",
  "packages/cli/test/ios-package.test.ts",
  "packages/cli/test/swift-packages.test.ts",
  "packages/cli/test/licenses.test.ts",
  "packages/cli/test/vm.test.ts",
  "packages/cli/test/symbolicate.test.ts",
  "scripts/disk-full.test.ts",
  "scripts/test-cache-audio.test.ts",
  "scripts/test-store-seal-mac.test.ts",
  "scripts/scheduler-disk.test.ts",
  "scripts/scheduler-mount-boundary.test.ts",
  "scripts/scheduler-mac.test.ts",
  "scripts/scheduler-escaped*.test.ts",
  "scripts/scheduler-held-mac.test.ts",
  "packages/core/test/stack.test.ts",
  "packages/core/test/resource-management.test.ts",
  "packages/core/test/reference-error.test.ts",
  "packages/core/test/webaudio-wpt.test.ts",
  "packages/core/test/webrtc-wpt.*.test.ts",
  "packages/core/test/webrtc-encoded-wpt.*.test.ts",
  "packages/core/test/webrtc-state-order.test.ts",
  "packages/core/test/webrtc-close-release.test.ts",
  "packages/core/test/runtime-teardown.test.ts",
  "scripts/worker-port.test.ts",
];
export const OPT_IN = new Map([
  [
    "packages/core/test/khronos.test.ts",
    "runs only when SN_KHRONOS names a Khronos WebGL conformance checkout (pnpm gpu:khronos)",
  ],
  [
    "packages/core/test/cts.test.ts",
    "runs only when SN_CTS names a WebGPU CTS checkout (pnpm gpu:cts)",
  ],
]);
const byName = (left: string, right: string) => left.localeCompare(right);
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export function isInPart(file: string, part: string | undefined): boolean {
  return (
    part == null ||
    MAC.some((pattern) => path.matchesGlob(file, pattern)) === (part === "mac")
  );
}

export function wall(store: string, file: string): number | undefined {
  try {
    const ms = Number(
      readFileSync(path.join(folderOf(store, file), "wall"), "utf8"),
    );
    return Number.isFinite(ms) && ms > 0 ? ms : undefined;
  } catch {
    return undefined;
  }
}

function auditedAt(store: string, file: string): number {
  return (
    statSync(path.join(folderOf(store, file), "audited"), {
      throwIfNoEntry: false,
    })?.mtimeMs ?? 0
  );
}

export function longestFirst<T>(
  items: Array<T>,
  msOf: (item: T) => number | undefined,
): Array<T> {
  const orderOf = (item: T) => msOf(item) ?? Number.MAX_SAFE_INTEGER;
  return items.toSorted((left, right) => orderOf(right) - orderOf(left));
}

export function isSchedulerTest(file: string): boolean {
  return path.matchesGlob(file, "scripts/scheduler*.test.ts");
}

export function phasesOf<T>(
  items: Array<T>,
  fileOf: (item: T) => string,
  workers: number,
  isBeside = false,
): Array<{ items: Array<T>; workers: number }> {
  const isLast = (item: T) => !isBeside && isSchedulerTest(fileOf(item));
  return [
    { items: items.filter((item) => !isLast(item)), workers },
    {
      items: items.filter((item) => isLast(item)),
      workers: Math.min(workers, Math.ceil(os.availableParallelism() / 4)),
    },
  ].filter((phase) => phase.items.length > 0);
}

export function pickAudits(
  hits: Array<{ file: string; ms: number; auditedAt: number }>,
  selected: Array<number>,
  workers: number,
  floor = 10_000,
): Set<string> {
  const ceiling = Math.max(floor, ...selected);
  let room = workers * ceiling;
  for (const ms of selected) room -= ms;
  const picked = new Set<string>();
  const oldest = hits.toSorted(
    (left, right) => left.auditedAt - right.auditedAt,
  );
  for (const hit of oldest) {
    if (hit.ms > ceiling || hit.ms > room) continue;
    picked.add(hit.file);
    room -= hit.ms;
  }
  return picked;
}

export function auditsOf(
  store: string,
  hits: Map<string, number>,
  expected: Array<number>,
  unaudited: Set<string>,
): Set<string> {
  const share = process.env.NATIVIUM_TEST_AUDIT;
  if (share != null)
    return new Set(
      [...hits.keys()].filter(() => Math.random() < Number(share)),
    );
  const workers = Number(
    process.env.NATIVIUM_TEST_WORKERS ??
      Math.max(1, os.availableParallelism() - 1),
  );
  return pickAudits(
    [...hits]
      .filter(([file]) => !unaudited.has(file))
      .map(([file, ms]) => ({ file, ms, auditedAt: auditedAt(store, file) })),
    expected,
    workers,
  );
}

function auditFailure(
  root: string,
  file: string,
  at: string,
  testModule: TestModule | undefined,
): string {
  const lines = [
    `${file} failed an audit rerun at ${at} in ${root}`,
    `head: ${spawnSync("git", ["rev-parse", "-q", "--verify", "HEAD"], { cwd: root, encoding: "utf8" }).stdout.trim() || "none"}`,
    `part: ${process.env.NATIVIUM_FAST_PART ?? "whole"}`,
    `load average: ${os
      .loadavg()
      .map((load) => load.toFixed(2))
      .join(" ")}`,
  ];
  const errors = (
    title: string,
    list: ReadonlyArray<{ message?: string; stack?: string; diff?: unknown }>,
  ) => {
    for (const error of list)
      lines.push(
        "",
        title,
        error.stack ?? error.message ?? "",
        ...(typeof error.diff === "string" ? [error.diff] : []),
      );
  };
  if (testModule == null)
    lines.push("", "no module result: the file never reported");
  else {
    errors("module", testModule.errors());
    for (const test of testModule.children.allTests("failed"))
      errors(test.fullName, test.result().errors ?? []);
  }
  return `${lines.join("\n")}\n`;
}

function writeAtomically(folder: string, name: string, text: string): void {
  mkdirSync(folder, { recursive: true });
  const temporary = path.join(folder, `.${process.pid}-${randomUUID()}.tmp`);
  writeFileSync(temporary, text);
  renameSync(temporary, path.join(folder, name));
}

export function disagreementsOf(
  root: string,
  at: string,
  audited: Set<string>,
  failed: Set<string>,
  modules: Map<string, TestModule>,
): Map<string, string> {
  return new Map(
    [...audited]
      .filter((file) => failed.has(file))
      .map((file) => [file, auditFailure(root, file, at, modules.get(file))]),
  );
}

export function recordUpkeep({
  root,
  store,
  at,
  walls,
  audited,
  disagreements,
  reused,
}: {
  root: string;
  store: string;
  at: string;
  walls: Map<string, number>;
  audited: Set<string>;
  disagreements: Map<string, string>;
  reused: number;
}): void {
  for (const [file, ms] of walls)
    writeAtomically(folderOf(store, file), "wall", String(Math.round(ms)));
  for (const file of audited)
    if (!disagreements.has(file))
      writeAtomically(folderOf(store, file), "audited", "");
  const kept: Record<string, string> = {};
  const folder = path.join(store, "audits");
  mkdirSync(folder, { recursive: true });
  for (const [index, [file, text]] of [...disagreements].entries()) {
    const name = path.join(
      folder,
      `${at.replaceAll(":", "-")}-${process.pid}-${index}.txt`,
    );
    writeFileSync(name, text);
    kept[file] = name;
  }
  appendFileSync(
    path.join(store, "audits.jsonl"),
    `${JSON.stringify({ at, checkout: root, reused, audited: audited.size, failed: [...disagreements.keys()], outputs: kept })}\n`,
  );
}

export function unrunOf(
  skipped: Array<string>,
  part: string | undefined,
): Array<string> {
  return part == null
    ? []
    : skipped.filter((file) => !OPT_IN.has(file)).toSorted(byName);
}

export function report({
  reused,
  audited,
  disagreements,
  total,
  count,
  passed,
  reasons,
  unrun,
  part,
  shuffle,
}: {
  reused: number;
  audited: number;
  disagreements: Array<string>;
  total: number;
  count: number;
  passed: Map<string, number>;
  reasons: Map<string, number>;
  unrun: Array<string>;
  part: string | undefined;
  shuffle: Shuffle | null;
}): string {
  const failures =
    disagreements.length > 0 ? ` (${disagreements.join(", ")} failed)` : "";
  const lines = [
    `test cache: reused ${reused} of ${total} files, audited ${audited}${failures}, recorded ${count}`,
  ];
  const slowest = [...passed]
    .toSorted(([, left], [, right]) => right - left)
    .slice(0, 5)
    .map(([file, ms]) => `${file} ${seconds(ms)}`)
    .join(", ");
  if (slowest !== "") lines.push(`slowest: ${slowest}`);
  const why = [...reasons]
    .toSorted(([, left], [, right]) => right - left)
    .slice(0, 5)
    .map(([reason, times]) => `${reason} (${times})`)
    .join(", ");
  if (why !== "") lines.push(`rerun because: ${why}`);
  if (shuffle != null)
    lines.push(
      shuffle.files
        ? `shuffled: files ran in the order of seed ${shuffle.seed}, tests in declared order; NATIVIUM_TEST_SHUFFLE=files:${shuffle.seed} repeats it`
        : `shuffled: files and tests ran in the order of seed ${shuffle.seed}; NATIVIUM_TEST_SHUFFLE=${shuffle.seed} repeats it`,
    );
  for (const file of unrun)
    lines.push(
      `skipped file: ${file} skipped every test in the ${part} part, so no part runs it; move it to the part that can (MAC in scripts/test-schedule.ts) or make the part able to run it`,
    );
  return `${lines.join("\n")}\n`;
}

export type Shuffle = { seed: number; files: boolean };

export function shuffleOf(value: string | undefined): Shuffle | null {
  if (value == null || value === "") return null;
  const isFiles = value.startsWith("files:");
  const given = isFiles ? value.slice("files:".length) : value;
  return {
    seed: /^\d+$/.test(given) ? Number(given) : randomInt(1, 2 ** 31),
    files: isFiles,
  };
}

export function reasonsOf(
  misses: Array<Array<string>>,
  ms: number | undefined,
): Array<string> {
  let closest: Array<string> | undefined;
  for (const keys of misses)
    if (keys.length > 0 && (closest == null || keys.length < closest.length))
      closest = keys;
  if (closest != null) return closest;
  return [ms == null ? "no result yet" : "no recorded fingerprints"];
}

export function planLine(expected: Array<number>): string {
  return `test cache plan: ${JSON.stringify(expected)}\n`;
}

export function writeLastRun(
  root: string,
  ran: Array<string>,
  audited: Set<string>,
): void {
  writeFileSync(
    path.join(root, ".nativium", "test-cache", "last-run.json"),
    JSON.stringify({ ran, audited: [...audited] }),
  );
}
