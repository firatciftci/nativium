import {
  closeSync,
  copyFileSync,
  existsSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { isMainThread, threadId, workerData } from "node:worker_threads";
import type { HeadlessStub } from "./headless-web-natives.ts";
import { checkFormat } from "./headless-data.ts";

const root = { path: "" };

export function fileSystemRoot(): string {
  if (root.path !== "") return root.path;
  const inherited: unknown = isMainThread
    ? null
    : Reflect.get(new Object(workerData), "fileSystem");
  if (typeof inherited === "string") root.path = inherited;
  else {
    const created = mkdtempSync(path.join(tmpdir(), "nativium-fs-"));
    root.path = created;
    process.on("exit", () => {
      rmSync(created, { recursive: true, force: true });
    });
  }
  return root.path;
}

function resolve(origin: string, file: string): string {
  const folder = path.join(fileSystemRoot(), "origins");
  const format = path.join(folder, "format");
  if (origin !== "nativium-launch" && existsSync(format))
    checkFormat(Number(readFileSync(format, "utf8")));
  return path.join(folder, encodeURIComponent(origin), file);
}

function lockKey(origin: string, file: string): string {
  return encodeURIComponent(`${origin}\n${file}`);
}

type Opened = { files: Map<number, number>; tokens: Map<number, string> };

const owners = new Map<string, Opened>();
const ids = { next: 1, windows: 0 };

function lockFolder(): string {
  const target = path.join(fileSystemRoot(), "locks");
  mkdirSync(target, { recursive: true });
  return target;
}

export function workerOwner(thread: number): string {
  return `t${thread}`;
}

export function windowOwner(): string {
  ids.windows += 1;
  return `t${threadId}w${ids.windows}`;
}

export function unlockFileSystem(owner: string): void {
  const locks = path.join(root.path, "locks");
  if (root.path === "" || !existsSync(locks)) return;
  for (const name of readdirSync(locks))
    if (name.endsWith(` ${owner}`))
      rmSync(path.join(locks, name), { force: true });
}

export function closeFileSystem(owner: string): void {
  const opened = owners.get(owner);
  owners.delete(owner);
  if (opened != null) {
    for (const found of opened.files.values()) closeSync(found);
    opened.files.clear();
    opened.tokens.clear();
  }
  unlockFileSystem(owner);
}

export function fileSystemStub(owner: string): HeadlessStub {
  const opened: Opened = { files: new Map(), tokens: new Map() };
  owners.set(owner, opened);
  const { files, tokens } = opened;
  const locks = lockFolder();
  const descriptor = (file: number): number => {
    const found = files.get(file);
    if (found == null)
      throw new DOMException(
        "the file was already closed",
        "InvalidStateError",
      );
    return found;
  };
  return {
    kind: (origin: string, file: string) => {
      const target = resolve(origin, file);
      if (!existsSync(target)) return null;
      return statSync(target).isDirectory() ? "directory" : "file";
    },
    list: (origin: string, file: string) =>
      readdirSync(resolve(origin, file), { withFileTypes: true })
        .map((entry) => ({
          name: entry.name,
          isDirectory: entry.isDirectory(),
        }))
        .toSorted((a, b) => a.name.localeCompare(b.name)),
    createDirectory: (origin: string, file: string) => {
      mkdirSync(resolve(origin, file), { recursive: true });
    },
    createFile: (origin: string, file: string) => {
      const target = resolve(origin, file);
      if (existsSync(target)) return;
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, new Uint8Array());
    },
    remove: (origin: string, file: string) => {
      rmSync(resolve(origin, file), { recursive: true });
    },
    move: (origin: string, from: string, to: string) => {
      renameSync(resolve(origin, from), resolve(origin, to));
    },
    copy: (origin: string, from: string, to: string) => {
      const target = resolve(origin, to);
      mkdirSync(path.dirname(target), { recursive: true });
      copyFileSync(resolve(origin, from), target);
    },
    modified: (origin: string, file: string) =>
      statSync(resolve(origin, file)).mtimeMs,
    open: (origin: string, file: string) => {
      const found = openSync(resolve(origin, file), "r+");
      const id = ids.next;
      ids.next += 1;
      files.set(id, found);
      return id;
    },
    close: (file: number) => {
      const found = files.get(file);
      if (found == null) return;
      files.delete(file);
      closeSync(found);
    },
    read: (file: number, offset: number, length: number) => {
      const bytes = new Uint8Array(length);
      const count = readSync(descriptor(file), bytes, 0, length, offset);
      return bytes.slice(0, count).buffer;
    },
    write: (file: number, offset: number, data: ArrayBuffer) => {
      writeSync(
        descriptor(file),
        new Uint8Array(data),
        0,
        data.byteLength,
        offset,
      );
    },
    truncate: (file: number, size: number) => {
      ftruncateSync(descriptor(file), size);
    },
    size: (file: number) => fstatSync(descriptor(file)).size,
    flush: (file: number) => {
      fsyncSync(descriptor(file));
    },
    lock: (origin: string, file: string, mode: string) => {
      const key = lockKey(origin, file);
      for (const name of readdirSync(locks)) {
        const [held, heldMode] = name.split(" ", 2);
        if (held === key && (heldMode !== mode || mode === "exclusive"))
          return 0;
      }
      const token = 1 + Math.floor(Math.random() * 0x7f_ff_ff_ff);
      const name = `${key} ${mode} ${token} ${owner}`;
      writeFileSync(path.join(locks, name), "");
      tokens.set(token, name);
      return token;
    },
    unlock: (token: number) => {
      const name = tokens.get(token);
      if (name == null) return;
      tokens.delete(token);
      rmSync(path.join(locks, name), { force: true });
    },
    isLocked: (origin: string, file: string) => {
      const key = lockKey(origin, file);
      const inside = lockKey(origin, `${file}/`);
      return readdirSync(locks).some((name) => {
        const [held = ""] = name.split(" ", 2);
        return held === key || held.startsWith(inside);
      });
    },
  };
}
