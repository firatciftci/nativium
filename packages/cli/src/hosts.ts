import { spawnSync } from "cross-spawn";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";

const SKIPPED = /^(?:main|intl)\.js$|\.map$|^\.vite(?:\/|$)/;

export function isShipped(bundle: string, relative: string): boolean {
  if (SKIPPED.test(relative)) return false;
  const compiled = relative.replace(/\.m?js$/, ".hbc");
  return compiled === relative || !existsSync(path.join(bundle, compiled));
}

export const DEV_APP = "dev.nativium.devapp";

export type NativePlatform = "ios" | "android";

export type Host = {
  directory: string;
  version: string;
  checkout: string | null;
};

export function host(platform: NativePlatform): Host {
  const manifest = createRequire(import.meta.url).resolve(
    `@nativium/${platform}/package.json`,
  );
  const directory = path.dirname(manifest);
  const checkout = path.resolve(directory, "..", "..");
  return {
    directory,
    version: (JSON.parse(readFileSync(manifest, "utf8")) as { version: string })
      .version,
    checkout: existsSync(path.join(checkout, "crates", "core"))
      ? checkout
      : null,
  };
}

const LOCK = ".build-lock";
const LOCK_WAIT = 250;
const UNOWNED_LOCK_AGE = 10_000;

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function ownerOf(lock: string): number {
  try {
    return Number(readFileSync(path.join(lock, "pid"), "utf8"));
  } catch {
    return 0;
  }
}

function isStale(lock: string): boolean {
  const owner = ownerOf(lock);
  if (owner > 0) return !isAlive(owner);
  const created = statSync(lock, { throwIfNoEntry: false })?.mtimeMs;
  return created != null && Date.now() - created > UNOWNED_LOCK_AGE;
}

export function lockDirectory(directory: string): () => void {
  const lock = path.join(directory, LOCK);
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    try {
      mkdirSync(lock);
      writeFileSync(path.join(lock, "pid"), String(process.pid));
      return () => rmSync(lock, { recursive: true, force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (isStale(lock)) rmSync(lock, { recursive: true, force: true });
      else Atomics.wait(pause, 0, 0, LOCK_WAIT);
    }
  }
}

export function lockHost(platform: NativePlatform): () => void {
  return lockDirectory(host(platform).directory);
}

export function run(command: string, args: Array<string>, cwd: string): void {
  const { status, error } = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (error != null) throw error;
  if (status !== 0) throw new Error(`${command} exited with ${status}`);
}

export function installHermes(checkout: string): void {
  run(process.execPath, ["scripts/hermes.ts", "install"], checkout);
}

export function write(file: string, text: string | Uint8Array): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

export function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function stage(
  bundle: string,
  target: string,
  platform: NativePlatform,
): void {
  const other = `intl/${platform === "ios" ? "android" : "ios"}.gaps`;
  rmSync(target, { recursive: true, force: true });
  cpSync(bundle, target, {
    recursive: true,
    filter: (file) => {
      const relative = path.relative(bundle, file).replaceAll("\\", "/");
      return isShipped(bundle, relative) && relative !== other;
    },
  });
}
