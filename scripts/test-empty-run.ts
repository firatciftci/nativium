import type { TestProject } from "vitest/node";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { parse } from "yaml";
import { OPT_IN } from "./test-schedule.ts";

export const TEST_CACHE_RUN = "NATIVIUM_TEST_CACHE_RUN";

type Task = { result?: { state?: string }; tasks?: Array<Task> };

function didRun(task: Task): boolean {
  const state = task.result?.state;
  if (state === "pass" || state === "fail") return true;
  const children = task.tasks ?? [];
  for (const child of children) if (didRun(child)) return true;
  return false;
}

export function guardedOf(skipped: Array<string>): Array<string> {
  return skipped.filter((file) => !OPT_IN.has(file));
}

export function emptyRun(root: string, files: Array<string>): string {
  const listed = path.join(root, "tools/exclusions.yaml");
  const entries = existsSync(listed)
    ? ((parse(readFileSync(listed, "utf8")) as Array<{
        file?: string;
        match: string;
        kind: string;
      }> | null) ?? [])
    : [];
  const lines = [
    `no test ran: every test in the ${files.length === 1 ? "file" : `${files.length} files`} that ran was skipped, so this run fails instead of passing on nothing`,
  ];
  const sorted = files.toSorted((left, right) => left.localeCompare(right));
  for (const file of sorted) {
    const source = readFileSync(path.join(root, file), "utf8");
    const guards = entries.filter(
      (entry) =>
        (entry.file == null || entry.file === file) &&
        source.includes(entry.match),
    );
    lines.push(
      guards.length === 0
        ? `  ${file}: no entry in tools/exclusions.yaml names its guard`
        : `  ${file}: skipped by ${guards.map((entry) => `${entry.match} (${entry.kind})`).join(", ")}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

export default function setup(project: TestProject): () => void {
  return () => {
    if (process.env[TEST_CACHE_RUN] != null) return;
    const files = project.vitest.state.getFiles() as Array<
      Task & { filepath: string }
    >;
    if (files.some((file) => didRun(file))) return;
    const root = project.config.root;
    const skipped = guardedOf(
      files.map((file) => path.relative(root, file.filepath)),
    );
    if (skipped.length === 0) return;
    process.stdout.write(emptyRun(root, skipped));
    process.exitCode = 1;
  };
}
