import type { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import type { Host } from "./host-versions.ts";
import {
  compilerPrint,
  HOST,
  platformPrint,
  unreadIn,
} from "./host-versions.ts";
import { declaredLines, declaredPrint } from "./test-environment.ts";

export type Stored = {
  file: string;
  keys: Array<string>;
  prints?: Record<string, string>;
  variables?: Record<string, string>;
  ms: number;
};

export type Named = { file: string; name: string };
export type Kept = Named & { text: string };

const VERSION = 4;
const KEPT = 16;
const LATEST = "latest";
const REQUIRED = ["env:platform", "env:declared", "read:pnpm-lock.yaml"];
export const GLOBAL = [
  "env:platform",
  "env:declared",
  "read:tools/test-environment.json",
  "read:tools/test-programs.json",
  "read:pnpm-lock.yaml",
  "read:vitest.config.ts",
  "read:scripts/test-cache.ts",
  "read:scripts/disk-full.ts",
  "read:scripts/host-versions.ts",
  "read:scripts/scheduler/plant.ts",
  "read:scripts/test-empty-run.ts",
  "read:scripts/test-environment.ts",
  "read:scripts/test-outcome.ts",
  "read:scripts/test-sandbox.ts",
  "read:scripts/test-store.ts",
  "read:scripts/test-trace.ts",
  "read:scripts/test-trace-setup.ts",
];
export const TOOLING = "tooling:";
export const SCHEDULER_INPUTS = [
  "package.json",
  "packages/cli/src/leases.ts",
  "scripts/fast*",
  "scripts/host-versions.ts",
  "scripts/infra.ts",
  "scripts/probe.ts",
  "scripts/scheduler*",
  "scripts/simctl.ts",
  "scripts/test-*",
];
export const SCHEDULING = [
  "scripts/test-schedule.ts",
  "scripts/test-recording.ts",
];
const BUILT = /^crates\/node\/npm\/[^/]+\/[^/]+\.(?:node|dylib|so|dll)$/;
const byName = (left: string, right: string) => left.localeCompare(right);

export function digest(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex").slice(0, 24);
}

function git(root: string, args: Array<string>, input?: string): string {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    input,
    maxBuffer: 256 * 1024 * 1024,
  });
}

function entryAt(full: string): { type: string; content: string | Buffer } {
  const stat = lstatSync(full, { throwIfNoEntry: false });
  if (stat == null) return { type: "deleted", content: "" };
  if (stat.isSymbolicLink())
    return { type: "link", content: readlinkSync(full) };
  if (!stat.isFile()) return { type: "other", content: "" };
  return {
    type: (stat.mode & 0o111) === 0 ? "file" : "program",
    content: readFileSync(full),
  };
}

export function treeHash(root: string, paths: Array<string>): string {
  const hash = createHash("sha256");
  hash.update(git(root, ["ls-files", "-s", "-z", "--", ...paths]));
  const changed = git(root, [
    "ls-files",
    "-m",
    "-o",
    "-z",
    "--exclude-standard",
    "--",
    ...paths,
  ]);
  for (const file of changed.split("\0")) {
    if (file === "") continue;
    const { type, content } = entryAt(path.join(root, file));
    hash.update(`${type} ${content.length}\0${file}\0`).update(content);
  }
  return hash.digest("hex");
}

function outsidePrint(kind: string, name: string): string {
  try {
    const stat = statSync(name, { throwIfNoEntry: false });
    if (stat == null) return "absent";
    if (!stat.isDirectory())
      return `${stat.isFile() ? "file" : "other"} ${stat.size} ${stat.mtimeMs}`;
    return kind === "tree"
      ? `dir ${digest(readdirSync(name).toSorted(byName).join("\n"))}`
      : "dir";
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EACCES" || code === "EPERM") return `unreadable ${code}`;
    throw error;
  }
}

function manifestPrint(file: string): string {
  if (!existsSync(file)) return "absent";
  const text = readFileSync(file, "utf8");
  try {
    const { scripts: _, ...rest } = JSON.parse(text) as Record<string, unknown>;
    return digest(JSON.stringify(rest));
  } catch {
    return digest(text);
  }
}

function ignoredOf(root: string, names: Array<string>): Set<string> {
  try {
    return new Set(
      git(root, ["check-ignore", "--stdin"], names.join("\n")).split("\n"),
    );
  } catch {
    return new Set();
  }
}

function listing(root: string, name: string): string {
  const names = readdirSync(path.join(root, name), { withFileTypes: true }).map(
    (entry) => `${entry.name}${entry.isDirectory() ? "/" : ""}`,
  );
  const skipped = ignoredOf(
    root,
    names.map((entry) => path.posix.join(name, entry)),
  );
  const kept = names.filter(
    (entry) => !skipped.has(path.posix.join(name, entry)),
  );
  return `dir ${digest(kept.toSorted(byName).join("\n"))}`;
}

function isComplete(file: string, keys: Array<string>): boolean {
  return (
    keys.includes(`read:${file}`) && REQUIRED.every((key) => keys.includes(key))
  );
}

export function fingerprints(
  root: string,
  provided: Record<string, (() => string) | null>,
  host: Host = HOST,
): (key: string) => string {
  const memo = new Map<string, string>();
  const built = () => {
    const compiler = compilerPrint();
    return unreadIn(compiler) == null
      ? digest(
          treeHash(root, [
            "crates",
            "vendor",
            "Cargo.toml",
            "Cargo.lock",
            "scripts/build-node.ts",
            "scripts/clean-compiled.ts",
            "scripts/webrtc",
          ]) +
            execFileSync("rustc", ["-V"], { cwd: root, encoding: "utf8" }) +
            compiler,
        )
      : compiler;
  };
  const pathPrint = (name: string): string => {
    const full = path.join(root, name);
    const stat = statSync(full, { throwIfNoEntry: false });
    if (stat == null) return "absent";
    if (stat.isDirectory()) return listing(root, name);
    if (!stat.isFile()) return "other";
    return BUILT.test(name)
      ? `built ${fingerprint("built:")}`
      : digest(readFileSync(full));
  };
  const compute = (kind: string, name: string): string => {
    switch (kind) {
      case "env": {
        return name === "declared"
          ? digest(declaredPrint(root))
          : platformPrint(host);
      }
      case "built": {
        return built();
      }
      case "manifest": {
        return manifestPrint(path.join(root, name));
      }
      case "tooling": {
        return treeHash(root, SCHEDULER_INPUTS);
      }
      case "provide": {
        return provided[name]?.() ?? `unknown ${randomUUID()}`;
      }
      default: {
        if (path.isAbsolute(name)) return outsidePrint(kind, name);
        return kind === "tree" ? treeHash(root, [name]) : pathPrint(name);
      }
    }
  };
  function fingerprint(key: string): string {
    const known = memo.get(key);
    if (known != null) return known;
    const colon = key.indexOf(":");
    const kind = key.slice(0, colon);
    const name = key.slice(colon + 1);
    const value = compute(kind, name);
    memo.set(key, value);
    return value;
  }
  return fingerprint;
}

export function folderOf(directory: string, file: string): string {
  return path.join(directory, `v${VERSION}`, digest(file));
}

export function variablePrints(root: string): Record<string, string> {
  return Object.fromEntries(
    declaredLines(root).map(([name, line]) => [name, digest(line)]),
  );
}

function namedOf(
  keys: Array<string>,
  stored: Record<string, string> | undefined,
  current: Record<string, string>,
): Array<string> {
  if (stored == null || !keys.includes("env:declared")) return keys;
  const changed = [
    ...new Set([...Object.keys(stored), ...Object.keys(current)]),
  ]
    .filter((name) => stored[name] !== current[name])
    .map((name) => `env:${name}`);
  if (changed.length === 0) return keys;
  const named: Array<string> = [];
  for (const key of keys)
    if (key === "env:declared") named.push(...changed);
    else named.push(key);
  return named;
}

function entriesOf(
  directory: string,
  file: string,
): Array<{ name: string; at: number }> {
  const folder = folderOf(directory, file);
  let names: Array<string>;
  try {
    names = readdirSync(folder).filter((name) => name.endsWith(".json"));
  } catch {
    return [];
  }
  const found: Array<{ name: string; at: number }> = [];
  for (const name of names) {
    const at = statSync(path.join(folder, name), {
      throwIfNoEntry: false,
    })?.mtimeMs;
    if (at != null) found.push({ name, at });
  }
  return found.toSorted((left, right) => right.at - left.at);
}

export function keep(directory: string, { file, name, text }: Kept): void {
  const folder = folderOf(directory, file);
  mkdirSync(folder, { recursive: true });
  for (const [target, content] of [
    [name, text],
    [LATEST, name],
  ] as const) {
    const written = path.join(folder, `.${process.pid}-${randomUUID()}.tmp`);
    writeFileSync(written, content);
    renameSync(written, path.join(folder, target));
  }
  for (const { name } of entriesOf(directory, file).slice(KEPT))
    rmSync(path.join(folder, name), { force: true });
}

export function markUsed(directory: string, { file, name }: Named): void {
  const now = new Date();
  try {
    utimesSync(path.join(folderOf(directory, file), name), now, now);
  } catch {}
}

export function openStore(
  directory: string,
  fingerprint: (key: string) => string,
  variables: () => Record<string, string> = () => ({}),
) {
  let current: Record<string, string> | undefined;
  const variablesNow = () => (current ??= variables());
  const unread = new Set<string>();
  const combined = (file: string, keys: Array<string>) =>
    digest(
      [
        `${VERSION}`,
        file,
        ...keys.map((key) => `${key}=${fingerprint(key)}`),
      ].join("\n"),
    );
  const latestOf = (file: string): string | undefined => {
    try {
      return readFileSync(path.join(folderOf(directory, file), LATEST), "utf8");
    } catch {
      return undefined;
    }
  };
  const isHit = (file: string, name: string, stored: Stored): boolean =>
    isComplete(file, stored.keys) &&
    `${combined(file, stored.keys)}.json` === name;
  const read = (file: string, name: string): Stored | undefined => {
    try {
      const stored = JSON.parse(
        readFileSync(path.join(folderOf(directory, file), name), "utf8"),
      ) as Stored;
      return stored.file === file && Array.isArray(stored.keys)
        ? stored
        : undefined;
    } catch {
      return undefined;
    }
  };
  return {
    unread,
    find(file: string): {
      hit?: Stored & { name: string };
      ms?: number | undefined;
      misses: Array<Array<string>>;
    } {
      const latest = latestOf(file);
      const pointed = latest == null ? undefined : read(file, latest);
      if (latest != null && pointed != null && isHit(file, latest, pointed))
        return {
          hit: { ...pointed, name: latest },
          ms: pointed.ms,
          misses: [],
        };
      let ms: number | undefined;
      const misses: Array<Array<string>> = [];
      for (const { name } of entriesOf(directory, file)) {
        const stored = read(file, name);
        if (stored == null) continue;
        ms ??= stored.ms;
        if (isHit(file, name, stored))
          return { hit: { ...stored, name }, ms: stored.ms, misses };
        misses.push(
          namedOf(
            Object.entries(stored.prints ?? {})
              .filter(([key, value]) => fingerprint(key) !== value)
              .map(([key]) => key),
            stored.variables,
            variablesNow(),
          ),
        );
      }
      return { ms, misses };
    },
    entryOf(file: string, keys: Array<string>, ms: number): Kept | null {
      if (!isComplete(file, keys)) return null;
      const sorted = [...new Set(keys)].toSorted(byName);
      const missing = sorted.flatMap((key) => unreadIn(fingerprint(key)) ?? []);
      for (const reason of missing) unread.add(reason);
      if (missing.length > 0) return null;
      const prints = Object.fromEntries(
        sorted.map((key) => [key, fingerprint(key)]),
      );
      return {
        file,
        name: `${combined(file, sorted)}.json`,
        text: JSON.stringify({
          file,
          keys: sorted,
          prints,
          variables: variablesNow(),
          ms,
        }),
      };
    },
  };
}
