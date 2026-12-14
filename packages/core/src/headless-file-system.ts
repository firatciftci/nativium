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
import { isMainThread, workerData } from "node:worker_threads";
import type { HeadlessStub } from "./headless-web-natives.ts";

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
  return path.join(
    fileSystemRoot(),
    "origins",
    encodeURIComponent(origin),
    file,
  );
}

function lockKey(origin: string, file: string): string {
  return encodeURIComponent(`${origin}\n${file}`);
}

export function fileSystemStub(): HeadlessStub {
  const files = new Map<number, number>();
  const tokens = new Map<number, string>();
  const locks = path.join(fileSystemRoot(), "locks");
  mkdirSync(locks, { recursive: true });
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
      const opened = openSync(resolve(origin, file), "r+");
      files.set(opened, opened);
      return opened;
    },
    close: (file: number) => {
      closeSync(descriptor(file));
      files.delete(file);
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
      const name = `${key} ${mode} ${token}`;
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
