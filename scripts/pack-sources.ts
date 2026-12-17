import {
  cpSync,
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { run } from "#cli/hosts";
import { SPEC_SOURCES } from "#core/native/spec";

export type Manifest = {
  name: string;
  version: string;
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
export const NATIVE = [
  path.join(root, "hosts", "ios"),
  path.join(root, "hosts", "android"),
  ...BINDINGS.map((name) => path.join(root, "crates", "node", "npm", name)),
];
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
    const needed = Object.entries(read(vendored).dependencies ?? {});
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
}
