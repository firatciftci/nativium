import type { Int } from "#native/types";
import { defineHostModule as defineModule } from "#native/module";

export interface FileEntry {
  name: string;
  isDirectory: boolean;
}

export interface FileSystemHost {
  kind(origin: string, path: string): string | null;
  list(origin: string, path: string): Array<FileEntry>;
  createDirectory(origin: string, path: string): void;
  createFile(origin: string, path: string): void;
  remove(origin: string, path: string): void;
  move(origin: string, from: string, to: string): void;
  copy(origin: string, from: string, to: string): void;
  modified(origin: string, path: string): number;
  open(origin: string, path: string): Int;
  close(file: Int): void;
  read(file: Int, offset: number, length: Int): ArrayBuffer;
  write(file: Int, offset: number, data: ArrayBuffer): void;
  truncate(file: Int, size: number): void;
  size(file: Int): number;
  flush(file: Int): void;
  lock(origin: string, path: string, mode: string): Int;
  unlock(token: Int): void;
  isLocked(origin: string, path: string): boolean;
}

export default defineModule<FileSystemHost>("sn.fs", { workers: true });
