import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { parse } from "yaml";
import { run } from "#cli/hosts";
import { SPEC_SOURCES } from "#core/native/spec";

export type Manifest = {
  name: string;
  version: string;
  private?: boolean;
  files?: Array<string>;
  dependencies?: Record<string, string>;
  [field: string]: unknown;
};

export const root = path.resolve(import.meta.dirname, "..");
export const BINDINGS = [
  "darwin-arm64",
  "darwin-x64",
  "linux-arm64-gnu",
  "linux-arm64-musl",
  "linux-x64-gnu",
  "linux-x64-musl",
  "win32-arm64-msvc",
  "win32-x64-msvc",
];
export const SOURCES = readdirSync(path.join(root, "packages"))
  .map((name) => path.join(root, "packages", name))
  .filter(
    (directory) =>
      existsSync(path.join(directory, "package.json")) &&
      read(directory).private !== true,
  );
export const HOSTS = [
  path.join(root, "hosts", "ios"),
  path.join(root, "hosts", "android"),
];
export const NATIVE = [
  ...HOSTS,
  ...BINDINGS.map((name) => bindingPackage(name)),
];
const RELEASE = path.join(root, "dist", "packages");
const DEPENDENCIES = new Set([
  "dependencies",
  "peerDependencies",
  "optionalDependencies",
  "devDependencies",
]);
const SOURCE_ONLY = new Set([
  "publishConfig",
  "scripts",
  "imports",
  "exports",
  "bin",
]);
const REACHED = /new URL\(\s*["']([^"']+)["'],\s*import\.meta\.url,?\s*\)/g;

export function bindingPackage(name: string): string {
  return path.join(root, "crates", "node", "npm", name);
}

function realPath(folder: string): string {
  const stat = lstatSync(folder, { throwIfNoEntry: false });
  if (stat == null) {
    const parent = path.dirname(folder);
    return parent === folder
      ? folder
      : path.join(realPath(parent), path.basename(folder));
  }
  return stat.isSymbolicLink() && !existsSync(folder)
    ? realPath(path.resolve(path.dirname(folder), readlinkSync(folder)))
    : realpathSync(folder);
}

function comparable(folder: string): string {
  return process.platform === "linux"
    ? folder
    : folder.normalize().toLowerCase();
}

function isWithin(outer: string, inner: string): boolean {
  const between = path.relative(comparable(outer), comparable(inner));
  return (
    between !== ".." &&
    !between.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(between)
  );
}

function earlierPack(out: string): Array<string> {
  if (!existsSync(out)) return [];
  const entries = readdirSync(out, { withFileTypes: true });
  const other = entries.find(
    (entry) => !entry.isFile() || !entry.name.endsWith(".tgz"),
  );
  if (other != null)
    throw new Error(
      `packing empties its folder first, and ${out} holds ${other.name}, which no earlier pack wrote; name an empty folder`,
    );
  return entries.map((entry) => path.join(out, entry.name));
}

export function packPlan(args: Array<string>): {
  out: string;
  only: "mac" | "windows" | null;
} {
  const flags = args.filter((arg) => arg.startsWith("-"));
  const [folder, ...others] = args.filter((arg) => !arg.startsWith("-"));
  const [flag] = flags;
  if (
    flags.length > 1 ||
    others.length > 0 ||
    (flag != null && flag !== "--for=mac" && flag !== "--for=windows")
  )
    throw new Error(
      "usage: node scripts/pack.ts [folder] | <folder> <--for=mac|--for=windows>",
    );
  const out = realPath(path.resolve(folder ?? RELEASE));
  const release = realPath(RELEASE);
  if (flag != null && (folder == null || isWithin(release, out)))
    throw new Error(
      `${flag} leaves packages out, so it needs a folder of its own, not ${RELEASE}, which holds what gets published`,
    );
  if (
    isWithin(out, realPath(root)) ||
    (isWithin(out, release) && !isWithin(release, out))
  )
    throw new Error(
      `packing empties its folder first, and ${out} holds more than packages; name another folder`,
    );
  earlierPack(out);
  return {
    out,
    only: flag == null ? null : flag === "--for=mac" ? "mac" : "windows",
  };
}

export function emptyPack(out: string): void {
  for (const tarball of earlierPack(out)) rmSync(tarball);
  mkdirSync(out, { recursive: true });
}

export function read(directory: string): Manifest {
  return JSON.parse(
    readFileSync(path.join(directory, "package.json"), "utf8"),
  ) as Manifest;
}

export function versionsOf(directories: Array<string>): Map<string, string> {
  return new Map(
    directories.map((directory) => {
      const { name, version } = read(directory);
      return [name, version];
    }),
  );
}

function patched(): Map<string, string> {
  const workspace = parse(
    readFileSync(path.join(root, "pnpm-workspace.yaml"), "utf8"),
  ) as { patchedDependencies?: Record<string, string> };
  const out = new Map<string, string>();
  const keys = Object.keys(workspace.patchedDependencies ?? {});
  for (const key of keys) {
    const at = key.lastIndexOf("@");
    out.set(key.slice(0, at), key.slice(at + 1));
  }
  return out;
}

function compiled(value: unknown): unknown {
  if (typeof value === "string")
    return value.endsWith(".d.ts") ? value : value.replace(/\.ts$/, ".js");
  if (value == null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, compiled(entry)]),
  );
}

function resolved(
  dependencies: Record<string, string>,
  versions: Map<string, string>,
  isDev: boolean,
): Record<string, string> {
  const entries: Array<[string, string]> = [];
  for (const [name, range] of Object.entries(dependencies)) {
    const version = range.startsWith("workspace:") ? versions.get(name) : range;
    if (version != null) entries.push([name, version]);
    else if (!isDev) throw new Error(`${name} is not a packed package`);
  }
  return Object.fromEntries(entries);
}

function publishable(
  source: Manifest,
  versions: Map<string, string>,
): Manifest {
  const manifest: Manifest = { name: source.name, version: source.version };
  for (const [field, value] of Object.entries(source)) {
    if (SOURCE_ONLY.has(field)) continue;
    manifest[field] = DEPENDENCIES.has(field)
      ? resolved(
          value as Record<string, string>,
          versions,
          field === "devDependencies",
        )
      : value;
  }
  for (const field of ["exports", "imports", "bin"])
    if (source[field] != null) manifest[field] = compiled(source[field]);
  return manifest;
}

function vendor(directory: string, dist: string, manifest: Manifest): void {
  const dependencies = { ...manifest.dependencies };
  const bundled: Array<string> = [];
  for (const [name, version] of patched()) {
    const range = manifest.dependencies?.[name];
    if (range == null) continue;
    if (range !== version)
      throw new Error(
        `${manifest.name} depends on ${name}@${range}, but the patch is for ${version}`,
      );
    const vendored = path.join(dist, "node_modules", name);
    cpSync(realpathSync(path.join(directory, "node_modules", name)), vendored, {
      recursive: true,
    });
    const { dependencies: moved = {}, ...rest } = read(vendored);
    writeFileSync(
      path.join(vendored, "package.json"),
      `${JSON.stringify(rest, null, 2)}\n`,
    );
    const needed = Object.entries(moved);
    for (const [dependency, wanted] of needed) {
      const held = dependencies[dependency];
      if (held != null && held !== wanted)
        throw new Error(
          `${name} needs ${dependency}@${wanted}, but ${manifest.name} already has ${held}`,
        );
      dependencies[dependency] = wanted;
    }
    bundled.push(name);
  }
  if (bundled.length === 0) return;
  manifest.dependencies = dependencies;
  manifest.bundleDependencies = bundled;
}

function specEntries(directory: string): Array<string> {
  const entries = readdirSync(path.join(directory, "src"), {
    recursive: true,
    encoding: "utf8",
  });
  return entries.filter((entry) => entry.endsWith(".native.ts"));
}

function targets(value: unknown): Array<string> {
  if (typeof value === "string") return value.includes("*") ? [] : [value];
  if (value == null || typeof value !== "object") return [];
  return Object.values(value).flatMap((entry) => targets(entry));
}

function checkPaths(dist: string, manifest: Manifest): void {
  const named = [manifest.exports, manifest.imports]
    .flatMap((field) => targets(field))
    .filter((target) => target.startsWith("./"));
  const files = [...named, ...targets(manifest.bin)].map(
    (target): [string, string] => ["package.json", path.join(dist, target)],
  );
  const sources = readdirSync(path.join(dist, "src"), {
    recursive: true,
    encoding: "utf8",
  }).filter((entry) => entry.endsWith(".js"));
  for (const entry of sources) {
    const source = path.join(dist, "src", entry);
    for (const [, reached = ""] of readFileSync(source, "utf8").matchAll(
      REACHED,
    ))
      files.push([
        path.join("src", entry),
        path.resolve(path.dirname(source), reached),
      ]);
  }
  for (const [from, file] of files)
    if (!existsSync(file))
      throw new Error(
        `${manifest.name}'s ${from} names ${path.relative(dist, file)}, which the package doesn't contain`,
      );
}

export function buildSource(
  directory: string,
  dist: string,
  versions: Map<string, string>,
): void {
  rmSync(dist, { recursive: true, force: true });
  run(
    path.join(root, "node_modules", ".bin", "svelte-package"),
    [
      "-i",
      "src",
      "-o",
      path.join(dist, "src"),
      "--tsconfig",
      path.join(root, "tsconfig.json"),
    ],
    directory,
  );
  const source = read(directory);
  const extra = (source.files ?? []).filter(
    (entry) => entry !== "src" && existsSync(path.join(directory, entry)),
  );
  for (const entry of extra)
    cpSync(path.join(directory, entry), path.join(dist, entry), {
      recursive: true,
    });
  cpSync(path.join(root, "LICENSE"), path.join(dist, "LICENSE"));
  const manifest = publishable(source, versions);
  const specs = specEntries(directory);
  for (const entry of specs)
    cpSync(
      path.join(directory, "src", entry),
      path.join(dist, SPEC_SOURCES, "src", entry),
    );
  if (specs.length > 0)
    manifest.files = [...(manifest.files ?? []), SPEC_SOURCES];
  vendor(directory, dist, manifest);
  writeFileSync(
    path.join(dist, "package.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  checkPaths(dist, manifest);
}
