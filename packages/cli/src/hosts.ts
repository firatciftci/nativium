import type { License } from "@nativium/core/internal/output";
import { LICENSES } from "@nativium/core/internal/output";
import { spawnSync } from "cross-spawn";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { gzipSync } from "node:zlib";

const SKIPPED = /^(?:main|intl)\.js$|^nativium\.json$|\.map$|^\.vite(?:\/|$)/;

const OUTPUT_LIMIT = 512 * 1024 * 1024;

export function isShipped(bundle: string, relative: string): boolean {
  if (SKIPPED.test(relative)) return false;
  const compiled = relative.replace(/\.m?js$/, ".hbc");
  return compiled === relative || !existsSync(path.join(bundle, compiled));
}

export const DEV_APP = "dev.nativium.devapp";
export const DEV_ACTIVITY = `${DEV_APP}.DevActivity`;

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
const LOCK_POLL = 250;
const LOCK_LIMIT = 1_800_000;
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

export function isStaleLock(lock: string): boolean {
  const owner = ownerOf(lock);
  if (owner > 0) return !isAlive(owner);
  const created = statSync(lock, { throwIfNoEntry: false })?.mtimeMs;
  return created != null && Date.now() - created > UNOWNED_LOCK_AGE;
}

function holderOf(lock: string): string {
  const pid = ownerOf(lock);
  if (pid <= 0) return "a process that hasn't written its pid";
  const { status, stdout } = spawnSync(
    "ps",
    ["-o", "command=", "-p", String(pid)],
    { encoding: "utf8" },
  );
  return `pid ${pid} (${status === 0 ? stdout.trim() : "command unknown"})`;
}

export function lockDirectory(
  directory: string,
  limit = LOCK_LIMIT,
): () => void {
  const lock = path.join(directory, LOCK);
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const deadline = Date.now() + limit;
  let isWaiting = false;
  for (;;) {
    try {
      mkdirSync(lock);
      writeFileSync(path.join(lock, "pid"), String(process.pid));
      return () => rmSync(lock, { recursive: true, force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (isStaleLock(lock)) {
        rmSync(lock, { recursive: true, force: true });
        continue;
      }
      if (Date.now() >= deadline)
        throw new Error(
          `${lock} is still held after ${limit / 1000} s by ${holderOf(lock)}`,
          { cause: error },
        );
      if (!isWaiting)
        process.stderr.write(
          `Waiting for ${lock}, held by ${holderOf(lock)}\n`,
        );
      isWaiting = true;
      Atomics.wait(pause, 0, 0, LOCK_POLL);
    }
  }
}

export function xcodeCache(roots: Array<string>): Array<string> {
  const outer = roots.filter((root) =>
    roots.every(
      (other) => other === root || !root.startsWith(`${other}${path.sep}`),
    ),
  );
  const mappings = outer
    .map((root, index) => `"${root}=/^nativium${index}"`)
    .join(" ");
  return [
    "COMPILATION_CACHE_ENABLE_CACHING=YES",
    `COMPILATION_CACHE_CAS_PATH=${path.join(os.homedir(), "Library", "Developer", "Xcode", "DerivedData", "CompilationCache.noindex")}`,
    "SWIFT_ENABLE_PREFIX_MAPPING=YES",
    "SWIFT_ENABLE_PROJECT_PREFIX_MAPPING=YES",
    "CLANG_ENABLE_PREFIX_MAPPING=YES",
    "CLANG_ENABLE_PROJECT_PREFIX_MAPPING=YES",
    `SWIFT_OTHER_PREFIX_MAPPINGS=${mappings}`,
    `CLANG_OTHER_PREFIX_MAPPINGS=${mappings}`,
    "COMPILER_INDEX_STORE_ENABLE=NO",
    "INDEX_ENABLE_DATA_STORE=NO",
  ];
}

export function lockHost(platform: NativePlatform): () => void {
  return lockDirectory(host(platform).directory);
}

type Explain = (output: string) => Array<string>;

const COMPILER_ERROR =
  /^(?:e: (?:file:\/\/(?:\/(?=[A-Z]:))?)?(\S.*?:\d+(?::\d+)?):? (.+)|(\S.*?:\d+(?::\d+)?): (?:fatal )?error: (.+)|(?:xcodebuild: )?error: (.+))$/gm;

function compilerErrors(output: string): Array<string> {
  return [
    ...new Set(
      [...withoutXcodeNoise(output).matchAll(COMPILER_ERROR)].map(
        ([, kotlin, kotlinText, place, text, alone]) =>
          alone != null
            ? `error: ${alone}`
            : `${kotlin ?? place}: error: ${kotlinText ?? text}`,
      ),
    ),
  ];
}

function check(
  command: string,
  status: number | null,
  problems: Array<string>,
  errors: Array<string>,
): void {
  if (status === 0) return;
  const exited = `${command} exited with ${status}`;
  throw new Error(
    errors.length > 0
      ? [...problems, errors.join("\n"), exited].join("\n\n")
      : problems.length > 0
        ? problems.join("\n\n")
        : exited,
  );
}

export function run(command: string, args: Array<string>, cwd: string): void {
  const { status, error } = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (error != null) throw error;
  check(command, status, [], []);
}

export function runExplained(
  command: string,
  args: Array<string>,
  cwd: string,
  explain: Explain,
): void {
  const { status, error, stderr } = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio: ["inherit", "inherit", "pipe"],
    maxBuffer: OUTPUT_LIMIT,
  });
  if (error != null) throw error;
  process.stderr.write(stderr);
  check(command, status, explain(stderr), compilerErrors(stderr));
}

const XCODE_QUIET_WARNING =
  "error: the following command failed with exit code 0 but produced no further output";

export function withoutXcodeNoise(text: string): string {
  return text
    .split("\n")
    .filter((line) => line !== XCODE_QUIET_WARNING)
    .join("\n");
}

function iosLayout(): string {
  try {
    const { directory } = host("ios");
    const frameworks = path.join(directory, "Frameworks");
    return [
      ...readdirSync(directory),
      ...(existsSync(frameworks) ? readdirSync(frameworks) : []),
    ]
      .toSorted((a, b) => a.localeCompare(b, "en"))
      .join(",");
  } catch {
    return "";
  }
}

export function runXcode(
  args: Array<string>,
  cwd: string,
  explain: Explain = () => [],
): string {
  const { status, error, stdout, stderr } = spawnSync(
    "/usr/bin/env",
    [`NATIVIUM_IOS_LAYOUT=${iosLayout()}`, "xcodebuild", ...args],
    {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: OUTPUT_LIMIT,
    },
  );
  if (error != null) throw error;
  (status === 0 ? process.stdout : process.stderr).write(
    withoutXcodeNoise(stdout),
  );
  process.stderr.write(stderr);
  const output = `${stdout}\n${stderr}`;
  check("xcodebuild", status, explain(output), compilerErrors(output));
  return stdout;
}

export function installHermes(checkout: string): void {
  if (process.platform === "win32") return;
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

function hostLicenses(
  platform: NativePlatform,
): Record<string, Array<License>> {
  const native = host(platform);
  if (native.checkout != null)
    run(process.execPath, ["scripts/licenses.ts", platform], native.checkout);
  return JSON.parse(
    readFileSync(path.join(native.directory, LICENSES), "utf8"),
  ) as Record<string, Array<License>>;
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

const IDENTIFIERS: Array<[string, RegExp]> = [
  [
    "Apache-2.0",
    /apache(?:[\s-]|(?: software)? license,?\s+)(?:version\s+)?2/i,
  ],
  ["MIT", /\bmit\b|permission is hereby granted, free of charge/i],
  ["BSD-3-Clause", /bsd.?3|3-clause|neither the name/i],
  [
    "BSD-2-Clause",
    /bsd.?2|2-clause|redistribution and use in source and binary/i,
  ],
  ["ISC", /\bisc\b|permission to use, copy, modify, and\/or distribute/i],
  ["MPL-2.0", /mozilla public license,?\s+(?:version\s+)?2/i],
];

export function licenseIdentifier(text: string): string | null {
  return IDENTIFIERS.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}

export function sourceLicense(
  name: string,
  version: string,
  directory: string,
): License {
  const files = readdirSync(directory)
    .filter((file) => /^(?:licen[cs]e|copying|notice)/i.test(file))
    .toSorted((a, b) => a.localeCompare(b));
  const text = files
    .map((file) => readFileSync(path.join(directory, file), "utf8").trim())
    .join("\n\n");
  return {
    name,
    version,
    identifier: licenseIdentifier(text) ?? "NOASSERTION",
    text,
  };
}

export function stageLicenses(
  bundle: string,
  target: string,
  platform: NativePlatform,
  units: Array<string>,
  native: Array<License> = [],
): void {
  const licenses = hostLicenses(platform);
  const bundled = path.join(bundle, LICENSES);
  const listed = [
    ...(licenses[""] ?? []),
    ...units.flatMap((unit) => licenses[unit] ?? []),
    ...native,
    ...(existsSync(bundled)
      ? (JSON.parse(readFileSync(bundled, "utf8")) as Array<License>)
      : []),
  ];
  const unique = new Map(
    listed.map((license) => [JSON.stringify(license), license]),
  );
  rmSync(path.join(target, LICENSES), { force: true });
  write(
    path.join(target, `${LICENSES}.gz`),
    gzipSync(JSON.stringify([...unique.values()]), { level: 9 }),
  );
}
