import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const ADVICE =
  "a test must never install, prune, or write into a node_modules folder; run a binary from node_modules/.bin directly instead of through pnpm in a linked project, then reinstall with pnpm install";

type Change = {
  from: number;
  to: number;
  files: Array<string>;
  isAlone: boolean;
  what: string;
};

function byName(left: string, right: string): number {
  return left.localeCompare(right);
}

const EXPECTED_WRITES = new Set([
  ".cache",
  ".vite",
  ".vite-temp",
  ".vitest-cache",
]);

function namesIn(folder: string): Array<string> {
  return existsSync(folder)
    ? readdirSync(folder).filter((name) => !EXPECTED_WRITES.has(name))
    : [];
}

function difference(
  before: Map<string, Array<string>>,
  after: Map<string, Array<string>>,
  root: string,
): string {
  const parts: Array<string> = [];
  for (const [key, now] of after) {
    const was = before.get(key) ?? [];
    const added = now.filter((entry) => !was.includes(entry));
    const removed = was.filter((entry) => !now.includes(entry));
    if (added.length > 0 || removed.length > 0)
      parts.push(
        `${path.relative(root, key)} ${[
          ...added.map((entry) => `+${entry}`),
          ...removed.map((entry) => `-${entry}`),
        ]
          .slice(0, 8)
          .join(" ")}`,
      );
  }
  return parts.join("; ");
}

function stamp(file: string): string {
  if (!existsSync(file)) return "";
  const { size, mtimeMs } = statSync(file);
  return `${size}:${mtimeMs}`;
}

function workspaceModules(root: string): Array<string> {
  const manifests = execFileSync(
    "git",
    ["ls-files", "--", "package.json", "*/package.json"],
    { cwd: root, encoding: "utf8" },
  )
    .split("\n")
    .filter((line) => line !== "");
  const folders = new Set([path.join(root, "node_modules")]);
  for (const manifest of manifests) {
    const folder = path.join(root, path.dirname(manifest), "node_modules");
    if (existsSync(folder)) folders.add(folder);
  }
  return [...folders];
}

function at(time: number): string {
  return new Date(time).toISOString().slice(11, 23);
}

export function dependencyGuard(root: string): {
  queued: (file: string) => void;
  ended: (file: string) => void;
  finished: () => void;
  settle: (ms: number) => Promise<void>;
  report: () => { blamed: Set<string>; messages: Array<string> };
} {
  const folders = workspaceModules(root);
  const store = path.join(root, "node_modules");
  const print = () => {
    const entries = new Map<string, Array<string>>();
    for (const folder of folders) {
      entries.set(folder, namesIn(folder));
      entries.set(
        path.join(folder, ".bin"),
        namesIn(path.join(folder, ".bin")),
      );
    }
    for (const file of [
      path.join(store, ".pnpm"),
      path.join(store, ".modules.yaml"),
      path.join(store, ".pnpm", "lock.yaml"),
    ])
      entries.set(file, [stamp(file)]);
    return entries;
  };
  const spans = new Map<string, { start: number; end?: number }>();
  const changes: Array<Change> = [];
  let last = print();
  let lastAt = Date.now();
  const check = (now: number) => {
    const current = print();
    const what = difference(last, current, root);
    if (what !== "") {
      const files: Array<string> = [];
      const within: Array<string> = [];
      for (const [file, { start, end = now }] of spans) {
        if (start <= now && end >= lastAt) files.push(file);
        if (start <= lastAt && end >= now) within.push(file);
      }
      changes.push({
        from: lastAt,
        to: now,
        files: files.toSorted(byName),
        isAlone: files.length === 1 && within.length === 1,
        what,
      });
      last = current;
    }
    lastAt = now;
  };
  return {
    queued: (file) => {
      const now = Date.now();
      check(now);
      spans.set(file, { start: now });
    },
    ended: (file) => {
      const now = Date.now();
      check(now);
      const span = spans.get(file);
      if (span != null) span.end = now;
    },
    finished: () => {
      const now = Date.now();
      check(now);
      for (const span of spans.values()) span.end ??= now;
    },
    settle: async (ms) => {
      await delay(ms);
      check(Date.now());
    },
    report: () => {
      const blamed = new Set<string>();
      const messages: Array<string> = [];
      for (const { from, to, files, isAlone, what } of changes) {
        for (const file of files) blamed.add(file);
        const window = `node_modules changed (${what}) between ${at(from)} and ${at(to)}`;
        if (isAlone)
          messages.push(
            `node_modules changed (${what}) while ${files.join("")} ran: ${ADVICE}`,
          );
        else if (files.length === 0)
          messages.push(`${window}, after the last test file ended: ${ADVICE}`);
        else
          messages.push(
            `${window}, while these files ran: ${files.join(", ")}; ${ADVICE}`,
          );
      }
      return { blamed, messages };
    },
  };
}
