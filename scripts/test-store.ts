import type { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { declaredPrint } from "./test-environment.ts";

export type Stored = {
  file: string;
  keys: Array<string>;
  prints?: Record<string, string>;
  ms: number;
};

const VERSION = 4;
const KEPT = 16;
const REQUIRED = ["env:platform", "env:declared", "read:pnpm-lock.yaml"];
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

export function treeHash(root: string, paths: Array<string>): string {
  const hash = createHash("sha256");
  hash.update(git(root, ["ls-files", "-s", "--", ...paths]));
  const changed = git(root, [
    "ls-files",
    "-m",
    "-o",
    "--exclude-standard",
    "--",
    ...paths,
  ]);
  for (const file of changed.split("\n")) {
    const full = path.join(root, file);
    if (file === "" || !existsSync(full)) continue;
    hash.update(file).update(readFileSync(full));
  }
  return hash.digest("hex");
}

function outsidePrint(kind: string, name: string): string {
  const stat = statSync(name, { throwIfNoEntry: false });
  if (stat == null) return "absent";
  if (!stat.isDirectory())
    return `${stat.isFile() ? "file" : "other"} ${stat.size} ${stat.mtimeMs}`;
  return kind === "tree"
    ? `dir ${digest(readdirSync(name).toSorted(byName).join("\n"))}`
    : "dir";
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
): (key: string) => string {
  const memo = new Map<string, string>();
  const built = () =>
    digest(
      treeHash(root, [
        "crates",
        "vendor",
        "Cargo.toml",
        "Cargo.lock",
        "scripts/build-node.ts",
        "scripts/webrtc",
      ]) + execFileSync("rustc", ["-V"], { cwd: root, encoding: "utf8" }),
    );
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
          : `${process.version} ${process.platform} ${process.arch} ${os.release()}`;
      }
      case "built": {
        return built();
      }
      case "manifest": {
        return manifestPrint(path.join(root, name));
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

export function openStore(
  directory: string,
  fingerprint: (key: string) => string,
) {
  const folderOf = (file: string) =>
    path.join(directory, `v${VERSION}`, digest(file));
  const combined = (file: string, keys: Array<string>) =>
    digest(
      [
        `${VERSION}`,
        file,
        ...keys.map((key) => `${key}=${fingerprint(key)}`),
      ].join("\n"),
    );
  const entries = (file: string): Array<{ name: string; at: number }> => {
    const folder = folderOf(file);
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
  };
  const read = (file: string, name: string): Stored | undefined => {
    try {
      const stored = JSON.parse(
        readFileSync(path.join(folderOf(file), name), "utf8"),
      ) as Stored;
      return stored.file === file && Array.isArray(stored.keys)
        ? stored
        : undefined;
    } catch {
      return undefined;
    }
  };
  return {
    find(file: string): {
      hit?: Stored;
      ms?: number | undefined;
      why?: string | undefined;
    } {
      let ms: number | undefined;
      let why: string | undefined;
      for (const { name } of entries(file)) {
        const stored = read(file, name);
        if (stored == null) continue;
        ms ??= stored.ms;
        why ??= Object.entries(stored.prints ?? {}).find(
          ([key, value]) => fingerprint(key) !== value,
        )?.[0];
        if (
          !isComplete(file, stored.keys) ||
          `${combined(file, stored.keys)}.json` !== name
        )
          continue;
        const now = new Date();
        try {
          utimesSync(path.join(folderOf(file), name), now, now);
        } catch {}
        return { hit: stored, ms: stored.ms };
      }
      return { ms, why };
    },
    record(file: string, keys: Array<string>, ms: number): boolean {
      if (!isComplete(file, keys)) return false;
      const folder = folderOf(file);
      mkdirSync(folder, { recursive: true });
      const sorted = [...new Set(keys)].toSorted(byName);
      const temporary = path.join(
        folder,
        `.${process.pid}-${randomUUID()}.tmp`,
      );
      const prints = Object.fromEntries(
        sorted.map((key) => [key, fingerprint(key)]),
      );
      writeFileSync(
        temporary,
        JSON.stringify({ file, keys: sorted, prints, ms }),
      );
      renameSync(
        temporary,
        path.join(folder, `${combined(file, sorted)}.json`),
      );
      for (const { name } of entries(file).slice(KEPT))
        rmSync(path.join(folder, name), { force: true });
      return true;
    },
    auditedAt(file: string): number {
      return (
        statSync(path.join(folderOf(file), "audited"), {
          throwIfNoEntry: false,
        })?.mtimeMs ?? 0
      );
    },
    wall(file: string): number | undefined {
      try {
        const ms = Number(
          readFileSync(path.join(folderOf(file), "wall"), "utf8"),
        );
        return Number.isFinite(ms) && ms > 0 ? ms : undefined;
      } catch {
        return undefined;
      }
    },
    recordWall(file: string, ms: number): void {
      const folder = folderOf(file);
      mkdirSync(folder, { recursive: true });
      const temporary = path.join(
        folder,
        `.${process.pid}-${randomUUID()}.tmp`,
      );
      writeFileSync(temporary, String(Math.round(ms)));
      renameSync(temporary, path.join(folder, "wall"));
    },
    markAudited(file: string): void {
      const folder = folderOf(file);
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, "audited"), "");
    },
  };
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
