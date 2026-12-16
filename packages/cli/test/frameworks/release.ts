import type { TestProject } from "vitest/node";
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { inject } from "vitest";
import { isStaleLock } from "nativium/internal/hosts";

export const root = fileURLToPath(new URL("../../../../", import.meta.url));
export const cache = path.join(root, ".nativium/release");
const bundler = fileURLToPath(
  new URL("../fixtures/vm/bundle.ts", import.meta.url),
);
const stamp = path.join(root, "packages/cli/hermesc/KEY");
export const hermesKey = existsSync(stamp)
  ? readFileSync(stamp, "utf8").trim()
  : "";
export const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) => !/^(?:VITEST|NODE_ENV$|TEST$|MODE$)/.test(name),
  ),
);

function git(args: Array<string>): string {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
}

export function filesOf(paths: Array<string>): string {
  const hash = createHash("sha256");
  hash.update(git(["ls-files", "-s", "--", ...paths]));
  const changed = git([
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

declare module "vitest" {
  export interface ProvidedContext {
    releaseTooling: string;
  }
}

export function releaseTooling(): string {
  return (
    filesOf(["packages", "pnpm-lock.yaml", ":!packages/*/test/**"]) +
    filesOf(["packages/cli/test/fixtures/vm/bundle.ts"])
  );
}

export function setup(project: TestProject): void {
  project.provide("releaseTooling", releaseTooling());
}

export function inputHash(app: string): string {
  return createHash("sha256")
    .update(hermesKey)
    .update(inject("releaseTooling"))
    .update(filesOf([path.relative(root, app)]))
    .digest("hex")
    .slice(0, 16);
}

export function entryOf(app: string): string {
  const name = path.relative(root, app).split(path.sep).join("-");
  return path.join(cache, `${name}-${inputHash(app)}`);
}

export async function withLock<T>(
  target: string,
  run: () => Promise<T>,
): Promise<T> {
  const lock = `${target}.lock`;
  mkdirSync(path.dirname(target), { recursive: true });
  for (;;) {
    try {
      mkdirSync(lock);
      writeFileSync(path.join(lock, "pid"), String(process.pid));
      break;
    } catch {
      if (isStaleLock(lock)) rmSync(lock, { recursive: true, force: true });
      await delay(250);
    }
  }
  try {
    return await run();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

const slots = { free: 4, waiting: new Array<() => void>() };

async function bundle(app: string, outDir: string): Promise<void> {
  if (slots.free === 0) {
    await new Promise<void>((resolve) => {
      slots.waiting.push(resolve);
    });
  } else {
    slots.free -= 1;
  }
  try {
    await promisify(execFile)(process.execPath, [bundler, app, outDir], {
      cwd: app,
      env,
      maxBuffer: 64 * 1024 * 1024,
    });
  } finally {
    const next = slots.waiting.shift();
    if (next == null) slots.free += 1;
    else next();
  }
}

const GENERATED = new Set([
  "node_modules",
  "dist",
  "build",
  ".svelte-kit",
  ".next",
  ".vinext",
  ".nuxt",
  ".output",
  ".astro",
  ".nativium",
]);

export function holdWatchdog(timeout: number): void {
  (
    globalThis as { holdTestWatchdog?: (timeout: number) => void }
  ).holdTestWatchdog?.(timeout);
}

export async function releaseBuild(app: string): Promise<string> {
  const entry = entryOf(app);
  const done = path.join(entry, "done");
  if (existsSync(done)) return entry;
  holdWatchdog(900_000);
  return withLock(entry, async () => {
    if (existsSync(done)) return entry;
    rmSync(entry, { recursive: true, force: true });
    const copy = path.join(entry, "app");
    cpSync(app, copy, {
      recursive: true,
      filter: (source) =>
        source === app || !GENERATED.has(path.basename(source)),
    });
    symlinkSync(
      path.join(app, "node_modules"),
      path.join(copy, "node_modules"),
    );
    if (
      path.basename(path.dirname(app)) === "apps" &&
      !existsSync(path.join(copy, "tsconfig.json"))
    ) {
      writeFileSync(
        path.join(copy, "tsconfig.json"),
        JSON.stringify({
          extends: path.join(root, "tsconfig.json"),
          include: ["src", "*.ts"],
        }),
      );
    }
    try {
      await bundle(copy, entry);
    } catch (error) {
      rmSync(entry, { recursive: true, force: true });
      throw error;
    }
    const prefix = `${path.basename(entry).slice(0, -17)}-`;
    for (const old of readdirSync(cache)) {
      if (
        old !== path.basename(entry) &&
        old.startsWith(prefix) &&
        /^[\da-f]{16}$/.test(old.slice(prefix.length))
      )
        rmSync(path.join(cache, old), { recursive: true, force: true });
    }
    writeFileSync(done, "");
    return entry;
  });
}

export async function releaseCopy(app: string, into: string): Promise<string> {
  const native = path.join(into, "native");
  cpSync(path.join(await releaseBuild(app), "native"), native, {
    recursive: true,
  });
  return native;
}
