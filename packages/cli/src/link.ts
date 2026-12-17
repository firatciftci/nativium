import type { Capabilities } from "@nativium/core/internal/build";
import type {
  AppConfig,
  KotlinView,
  Spec,
  SwiftView,
} from "@nativium/core/internal/specs";
import {
  FAMILIES,
  generateKotlin,
  generateSwift,
  KOTLIN_PACKAGE,
  parseSpec,
  pascal,
} from "@nativium/core/internal/specs";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { Merged, Source } from "./config.ts";
import { mergeConfig, nativeConfig } from "./config.ts";

type Implementers = { ios: string | null; android: string | null };

export type LinkedSpec = Implementers & {
  spec: Spec;
  file: string;
  classes: Record<string, Implementers>;
  views: { ios: SwiftView | null; android: KotlinView | null };
};

export type Linked = Merged & {
  families: Array<string>;
  specs: Array<LinkedSpec>;
  files: Array<string>;
  excluded: Array<string>;
};

const SKIPPED = new Set(["node_modules", "dist", "build", "test", "tests"]);

function specFiles(directory: string): Array<string> {
  if (!existsSync(directory)) return [];
  const out: Array<string> = [];
  const entries = readdirSync(directory).toSorted((a, b) => a.localeCompare(b));
  for (const entry of entries) {
    if (entry.startsWith(".") || SKIPPED.has(entry)) continue;
    const file = path.join(directory, entry);
    if (statSync(file).isDirectory()) out.push(...specFiles(file));
    else if (entry.endsWith(".native.ts")) out.push(file);
  }
  return out;
}

function implementer(
  files: Array<string>,
  extension: string,
  pattern: (type: string) => RegExp,
  type: string,
): string | null {
  const found: Array<string> = [];
  for (const file of files) {
    if (!file.endsWith(extension)) continue;
    const text = readFileSync(file, "utf8");
    const match = pattern(type).exec(text);
    if (match == null) continue;
    const owner = /^package\s+([\w.]+)/m.exec(text)?.[1];
    found.push(owner == null ? (match[1] ?? "") : `${owner}.${match[1] ?? ""}`);
  }
  if (found.length > 1)
    throw new Error(`${found.join(" and ")} both implement ${type}; keep one`);
  return found[0] ?? null;
}

const SWIFT_CLASS = (type: string): RegExp =>
  new RegExp(String.raw`class\s+(\w+)\s*:[^{]*\b${type}\b`);
const KOTLIN_CLASS = (type: string): RegExp =>
  new RegExp(String.raw`class\s+(\w+)[^:{]*:\s*${type}\s*\(\s*\)`);
const SWIFT_OBJECT = (name: string): RegExp =>
  new RegExp(String.raw`class\s+(${name})\s*:[^{]*\b${name}Spec\b`);
const KOTLIN_OBJECT = (name: string): RegExp =>
  new RegExp(String.raw`class\s+(${name})\b[^{]*:\s*${name}Spec\s*\(\s*\)`);

function viewImplementers(
  type: string,
  swift: Array<string>,
  kotlin: Array<string>,
): LinkedSpec["views"] {
  const uikit = implementer(
    swift,
    ".swift",
    (name) => new RegExp(String.raw`class\s+(\w+)\s*:[^{]*\b${name}\b`),
    `${type}ViewSpec`,
  );
  const swiftui = implementer(
    swift,
    ".swift",
    (name) => new RegExp(String.raw`struct\s+(\w+)\s*:[^{]*\b${name}\b`),
    `${type}ContentSpec`,
  );
  const view = implementer(
    kotlin,
    ".kt",
    (name) => new RegExp(String.raw`class\s+(\w+)\b[^{]*\b${name}\b`),
    `${type}ViewSpec`,
  );
  const composeObject = implementer(
    kotlin,
    ".kt",
    (name) => new RegExp(String.raw`object\s+(\w+)\s*:\s*${name}\b`),
    `${type}ContentSpec`,
  );
  const composeClass = implementer(
    kotlin,
    ".kt",
    (name) =>
      new RegExp(String.raw`class\s+(\w+)\s*(?:\(\s*\))?\s*:\s*${name}\b`),
    `${type}ContentSpec`,
  );
  if (uikit != null && swiftui != null)
    throw new Error(
      `${uikit} and ${swiftui} both implement the ${type} view; keep one`,
    );
  if (view != null && (composeObject ?? composeClass) != null)
    throw new Error(
      `${view} and ${composeObject ?? composeClass} both implement the ${type} view; keep one`,
    );
  const compose = composeObject ?? composeClass;
  return {
    ios:
      uikit == null
        ? swiftui == null
          ? null
          : { kind: "swiftui", type: swiftui }
        : { kind: "uikit", type: uikit },
    android:
      view == null
        ? compose == null
          ? null
          : { kind: "compose", type: compose, isObject: composeObject != null }
        : { kind: "view", type: view, isObject: false },
  };
}

function missing(spec: LinkedSpec, platform: "ios" | "android"): Error | null {
  const label = platform === "ios" ? "iOS" : "Android";
  const language = platform === "ios" ? "Swift" : "Kotlin";
  const where = `to the package's ${platform} sources`;
  if (spec.spec.kind === "view") {
    if (spec.views[platform] != null) return null;
    const type = pascal(spec.spec.name);
    const kinds =
      platform === "ios"
        ? `a UIView subclass that implements ${type}ViewSpec, or a SwiftUI view that implements ${type}ContentSpec`
        : `a View subclass that implements ${type}ViewSpec, or a Compose object that implements ${type}ContentSpec`;
    return new Error(
      `the native view ${spec.spec.name} (${spec.file}) has no ${label} implementation; add ${kinds} ${where}`,
    );
  }
  if (spec[platform] == null)
    return new Error(
      `the native module ${spec.spec.name} (${spec.file}) has no ${label} implementation; add a ${language} class that implements ${pascal(spec.spec.name)}Spec ${where}`,
    );
  for (const [name, found] of Object.entries(spec.classes))
    if (found[platform] == null)
      return new Error(
        `the native class ${name} (${spec.file}) has no ${label} implementation; add a ${language} class named ${name} that implements ${name}Spec ${where}`,
      );
  return null;
}

export function swiftSpecs(
  linked: Linked,
): Array<{ name: string; text: string; type: string; workers: boolean }> {
  return linked.specs.map((entry) => {
    const problem = missing(entry, "ios");
    if (problem != null) throw problem;
    return {
      name: `${pascal(entry.spec.name)}Spec.swift`,
      text: generateSwift(
        entry.spec,
        path.basename(entry.file),
        entry.views.ios ?? undefined,
      ),
      type: entry.ios ?? "",
      workers: entry.spec.workers,
    };
  });
}

export function kotlinSpecs(
  linked: Linked,
): Array<{ name: string; text: string; type: string; module: string }> {
  return linked.specs.map((entry) => {
    const problem = missing(entry, "android");
    if (problem != null) throw problem;
    const implementers: Record<string, string> = {};
    for (const [name, found] of Object.entries(entry.classes))
      implementers[name] = found.android ?? name;
    return {
      name: `${KOTLIN_PACKAGE.replaceAll(".", "/")}/${pascal(entry.spec.name)}Spec.kt`,
      text: generateKotlin(
        entry.spec,
        path.basename(entry.file),
        implementers,
        entry.views.android ?? undefined,
      ),
      type: entry.android ?? "",
      module: entry.spec.name,
    };
  });
}

export function hasNativeCode(linked: Linked): boolean {
  return linked.specs.length > 0;
}

type Manifest = {
  name?: string;
  dependencies?: Record<string, string>;
  nativium?: unknown;
};

function read(file: string): Manifest {
  return JSON.parse(readFileSync(file, "utf8")) as Manifest;
}

function packageDirectory(root: string, name: string): string | null {
  let current = root;
  for (;;) {
    const candidate = path.join(current, "node_modules", name);
    if (existsSync(path.join(candidate, "package.json"))) return candidate;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function filesIn(directory: string): Array<string> {
  if (!existsSync(directory)) return [];
  const out: Array<string> = [];
  const entries = readdirSync(directory).toSorted((a, b) => a.localeCompare(b));
  for (const entry of entries) {
    const file = path.join(directory, entry);
    if (statSync(file).isDirectory()) out.push(...filesIn(file));
    else out.push(file);
  }
  return out;
}

function sourcesOf(
  directory: string,
  configured: string | undefined,
  fallback: string,
): string {
  const sources = path.resolve(directory, configured ?? fallback);
  if (!existsSync(sources))
    throw new Error(
      `${path.join(directory, "package.json")} links native sources from ${sources}, which doesn't exist`,
    );
  return sources;
}

function moduleSpecs(directory: string): Array<{ file: string; spec: Spec }> {
  const out: Array<{ file: string; spec: Spec }> = [];
  const files = specFiles(path.join(directory, "src"));
  for (const file of files) {
    const spec = parseSpec(file, readFileSync(file, "utf8"));
    if (spec != null) out.push({ file, spec });
  }
  return out;
}

function nativeFiles(
  directory: string,
  configured: string | undefined,
  platform: "ios" | "android",
): { sources: string; files: Array<string> } {
  const sources = sourcesOf(directory, configured, platform);
  return { sources, files: filesIn(sources) };
}

function addSpecs(
  linked: Linked,
  specs: Array<{ file: string; spec: Spec }>,
  swift: Array<string>,
  kotlin: Array<string>,
): void {
  for (const { file, spec } of specs) {
    const type = `${pascal(spec.name)}Spec`;
    if (linked.specs.some((entry) => entry.spec.name === spec.name))
      throw new Error(
        `two native modules are named ${spec.name}; ${file} is the second`,
      );
    const classes: Record<string, Implementers> = {};
    for (const owner of spec.classes)
      if (owner.isView !== true)
        classes[owner.name] = {
          ios: implementer(swift, ".swift", SWIFT_OBJECT, owner.name),
          android: implementer(kotlin, ".kt", KOTLIN_OBJECT, owner.name),
        };
    if (spec.kind === "view") {
      const views = viewImplementers(pascal(spec.name), swift, kotlin);
      if (views.android?.kind === "compose") linked.android.compose = true;
      linked.specs.push({
        spec,
        file,
        ios: `${pascal(spec.name)}ViewModule`,
        android: `${KOTLIN_PACKAGE}.${pascal(spec.name)}ViewModule`,
        classes,
        views,
      });
      continue;
    }
    linked.specs.push({
      spec,
      file,
      ios: implementer(swift, ".swift", SWIFT_CLASS, type),
      android: implementer(kotlin, ".kt", KOTLIN_CLASS, type),
      classes,
      views: { ios: null, android: null },
    });
  }
}

function specTypes(spec: Spec): RegExp {
  const type = pascal(spec.name);
  const names = [
    `${type}Spec`,
    `${type}ViewSpec`,
    `${type}ContentSpec`,
    ...spec.classes.map((owner) => `${owner.name}Spec`),
  ];
  return new RegExp(String.raw`\b(?:${names.join("|")})\b`);
}

function unusedFiles(
  files: Array<string>,
  used: Array<Spec>,
  unused: Array<Spec>,
): Array<string> {
  if (unused.length === 0) return [];
  const usedTypes = used.map((spec) => specTypes(spec));
  const unusedTypes = unused.map((spec) => specTypes(spec));
  return files.filter((file) => {
    if (!file.endsWith(".swift") && !file.endsWith(".kt")) return false;
    const text = readFileSync(file, "utf8");
    return (
      unusedTypes.some((pattern) => pattern.test(text)) &&
      usedTypes.every((pattern) => !pattern.test(text))
    );
  });
}

type LinkedPackage = {
  source: Source;
  specs: Array<{ file: string; spec: Spec }>;
  excluded: Array<string>;
  ios: { sources: string; files: Array<string> } | null;
  android: { sources: string; files: Array<string> } | null;
};

function linkPackage(
  directory: string,
  isRoot: boolean,
  capabilities: Capabilities | null,
): LinkedPackage | null {
  const file = path.join(directory, "package.json");
  const own = read(file);
  const native =
    own.nativium == null ? undefined : nativeConfig(own.nativium, file);
  if (native == null && !isRoot) return null;
  const specs = moduleSpecs(directory);
  if (native == null && specs.length === 0) return null;
  const isUsed =
    capabilities == null ||
    isRoot ||
    specs.length === 0 ||
    specs.some(({ spec }) => capabilities.specs.includes(spec.name));
  if (!isUsed) return null;
  const hasSpecs = specs.length > 0;
  const isKept = (spec: Spec): boolean =>
    capabilities == null || isRoot || capabilities.specs.includes(spec.name);
  const kept = specs.filter(({ spec }) => isKept(spec));
  const dropped = specs.filter(({ spec }) => !isKept(spec));
  const ios = hasSpecs
    ? nativeFiles(directory, native?.ios?.sources, "ios")
    : null;
  const android = hasSpecs
    ? nativeFiles(directory, native?.android?.sources, "android")
    : null;
  const excluded = unusedFiles(
    [...(ios?.files ?? []), ...(android?.files ?? [])],
    kept.map(({ spec }) => spec),
    dropped.map(({ spec }) => spec),
  );
  const keep = (
    found: { sources: string; files: Array<string> } | null,
  ): { sources: string; files: Array<string> } | null =>
    found == null
      ? null
      : {
          ...found,
          files: found.files.filter((file) => !excluded.includes(file)),
        };
  return {
    source: {
      origin: `${own.name ?? directory}'s package.json`,
      directory,
      config: native ?? {},
    },
    specs: kept,
    excluded,
    ios: keep(ios),
    android: keep(android),
  };
}

export function link(
  root: string,
  {
    config = {},
    capabilities = null,
    extra = [],
  }: {
    config?: AppConfig;
    capabilities?: Capabilities | null;
    extra?: Array<Source>;
  } = {},
): Linked {
  const manifest = read(path.join(root, "package.json"));
  const directories = new Set([
    root,
    ...Object.keys(manifest.dependencies ?? {})
      .map((name) => packageDirectory(root, name))
      .filter((directory) => directory != null),
  ]);
  const packages = [...directories]
    .map((directory) =>
      linkPackage(directory, directory === root, capabilities),
    )
    .filter((linked) => linked != null);
  const sources: Array<Source> = [
    { origin: "vite.config.ts", directory: root, config: config.native ?? {} },
    ...extra,
    ...packages.map((item) => item.source),
  ];
  const files = packages.flatMap((item) => [
    path.join(item.source.directory, "package.json"),
    ...item.specs.map((entry) => entry.file),
    ...(item.ios?.files ?? []),
    ...(item.android?.files ?? []),
  ]);
  const families =
    capabilities?.linked ?? FAMILIES.map((family) => family.name);
  const declared: Record<string, string> = {};
  for (const item of packages)
    for (const { spec } of item.specs)
      for (const { name, purpose } of spec.permissions)
        declared[name] = purpose;
  const merged = mergeConfig(sources, config, families, capabilities, declared);
  const linked: Linked = {
    ...merged,
    ios: {
      ...merged.ios,
      sources: packages.flatMap((item) => item.ios?.sources ?? []),
    },
    android: {
      ...merged.android,
      sources: packages.flatMap((item) => item.android?.sources ?? []),
    },
    families,
    specs: [],
    files,
    excluded: packages.flatMap((item) => item.excluded),
  };
  for (const item of packages)
    addSpecs(
      linked,
      item.specs,
      item.ios?.files ?? [],
      item.android?.files ?? [],
    );
  return linked;
}
