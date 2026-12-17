import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

export const AREAS = ["css", "html", "api"] as const;
export type Area = (typeof AREAS)[number];
type Exclusion = "PRINT" | "PREFIX" | "FLAG" | "PLATFORM" | "BEYOND";
type Status =
  | "supported"
  | "extra"
  | "gap"
  | "unshipped"
  | "disagree"
  | "unprobed"
  | Exclusion;
export type Item = {
  id: string;
  example?: string;
  examples?: Array<string>;
  bcd?: string;
  group?: string;
  parent?: string;
};
export type Entry = {
  chromium: boolean;
  bcd: boolean | null;
  core: boolean | null;
  status: Status;
} & Omit<Item, "id" | "bcd">;
export type Snapshot = {
  versions: Record<string, string>;
  items: Record<string, Entry>;
};
export type Scope = Record<
  string,
  { class: Exclusion; reason: string; fallback?: string }
>;
export type ChromiumSide = { items: Array<Item>; chromium: Array<boolean> };
type Settled = Record<
  string,
  { shipped: boolean; reason: string; example?: string }
>;

export const root = path.resolve(import.meta.dirname, "../../../..");
export const oracle = path.join(root, "tools", "oracle");
const cache = path.join(root, ".oracle", "web-gaps");
const require = createRequire(path.join(oracle, "package.json"));
const installed: { headless?: Promise<void> } = {};

const PACKAGES: Record<Area, Array<string>> = {
  css: ["@webref/css", "@mdn/browser-compat-data"],
  html: ["@webref/elements", "@mdn/browser-compat-data"],
  api: ["@webref/idl", "@mdn/browser-compat-data"],
};

function chromiumVersion(): string {
  const { browsers } = JSON.parse(
    readFileSync(
      path.join(root, "node_modules", "playwright-core", "browsers.json"),
      "utf8",
    ),
  ) as { browsers: Array<{ name: string; browserVersion: string }> };
  const found = browsers.find((browser) => browser.name === "chromium");
  if (found == null) throw new Error("playwright-core pins no Chromium");
  return found.browserVersion;
}

export function versions(area: Area): Record<string, string> {
  const out: Record<string, string> = { chromium: chromiumVersion() };
  const names = PACKAGES[area];
  for (const name of names) {
    const manifest = JSON.parse(
      readFileSync(
        path.join(oracle, "node_modules", name, "package.json"),
        "utf8",
      ),
    ) as { version: string };
    out[name] = manifest.version;
  }
  return out;
}

function major(): number {
  return Math.trunc(Number(chromiumVersion().split(".", 1)[0]));
}

export async function headless(): Promise<void> {
  installed.headless ??= (async () => {
    const host = await import("@nativium/core/headless");
    if (!Reflect.has(globalThis, "document")) host.installWindow();
    host.launch(() => {});
  })();
  return installed.headless;
}

export function load<T>(name: string): T {
  return require(name) as T;
}

function sourceHash(): string {
  const hash = createHash("sha256");
  const folder = import.meta.dirname;
  const files = readdirSync(folder).toSorted((a, b) => a.localeCompare(b));
  for (const file of files) hash.update(readFileSync(path.join(folder, file)));
  hash.update(readFileSync(path.join(folder, "..", "phone.ts")));
  return hash.digest("hex").slice(0, 12);
}

function cacheFile(area: Area): string {
  const key = createHash("sha256")
    .update(JSON.stringify(versions(area)))
    .update(sourceHash())
    .digest("hex")
    .slice(0, 16);
  return path.join(cache, `${area}-${key}.json`);
}

export function cachedChromium(area: Area): ChromiumSide | null {
  const file = cacheFile(area);
  return existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as ChromiumSide)
    : null;
}

export function storeChromium(area: Area, side: ChromiumSide): void {
  mkdirSync(cache, { recursive: true });
  writeFileSync(cacheFile(area), JSON.stringify(side));
}

export function snapshotFile(area: Area): string {
  return path.join(oracle, `${area}-support.json`);
}

function scopeFile(area: Area): string {
  return path.join(oracle, `${area}-scope.json`);
}

export function serialize(snapshot: Snapshot): string {
  const items = Object.entries(snapshot.items).map(
    ([id, entry]) => `    ${JSON.stringify(id)}: ${JSON.stringify(entry)}`,
  );
  return `{\n  "versions": ${JSON.stringify(snapshot.versions)},\n  "items": {\n${items.join(",\n")}\n  }\n}\n`;
}

export const warnedFile = path.join(
  root,
  "packages",
  "vite",
  "src",
  "web-support.json",
);

const WARNED =
  /^(?:selector|at-rule|media-feature|container-feature|element|attribute|attribute-value):/;
const SILENT = new Set<Status>([
  "supported",
  "extra",
  "unshipped",
  "disagree",
  "unprobed",
  "BEYOND",
]);

function byName(a: string, b: string): number {
  return a.localeCompare(b);
}

export function warned(snapshots: Iterable<Snapshot>): {
  unsupported: Array<string>;
  properties: Array<string>;
} {
  const unsupported: Array<string> = [];
  const properties: Array<string> = [];
  for (const snapshot of snapshots)
    for (const [id, entry] of Object.entries(snapshot.items)) {
      if (WARNED.test(id) && !SILENT.has(entry.status)) unsupported.push(id);
      if (id.startsWith("property:") && entry.chromium)
        properties.push(id.slice("property:".length));
    }
  return {
    unsupported: unsupported.toSorted(byName),
    properties: properties.toSorted(byName),
  };
}

export function readSnapshot(area: Area): Snapshot | null {
  const file = snapshotFile(area);
  return existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as Snapshot)
    : null;
}

function readSettled(area: Area): Settled {
  const file = path.join(oracle, "settled.json");
  const all = JSON.parse(readFileSync(file, "utf8")) as Partial<
    Record<Area, Settled>
  >;
  return all[area] ?? {};
}

export function settle(area: Area, side: ChromiumSide): ChromiumSide {
  const settled = readSettled(area);
  return {
    items: side.items.map((item) => {
      const example = settled[item.id]?.example;
      return example == null ? item : { ...item, example };
    }),
    chromium: side.items.map(
      (item, index) =>
        settled[item.id]?.shipped ?? side.chromium[index] ?? false,
    ),
  };
}

export function staleSettled(area: Area, raw: ChromiumSide): Array<string> {
  const settled = readSettled(area);
  const ids = new Set(Object.keys(settled));
  const stale: Array<string> = [];
  for (const [index, item] of raw.items.entries()) {
    if (!ids.delete(item.id)) continue;
    const isShipped = raw.chromium[index] ?? false;
    const entry = settled[item.id];
    if (
      bcdShipped(item.bcd) === isShipped &&
      entry?.shipped === isShipped &&
      entry.example == null
    )
      stale.push(`${item.id}: Chromium and BCD agree`);
  }
  for (const id of ids) stale.push(`${id}: not in the universe`);
  return stale;
}

export function readScope(area: Area): Scope {
  const file = scopeFile(area);
  return existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as Scope)
    : {};
}

type Statement = {
  version_added: string | boolean | null;
  version_removed?: string | boolean | null;
  flags?: Array<unknown>;
  prefix?: string;
  alternative_name?: string;
};
type Compat = {
  __compat?: { support: { chrome?: Statement | Array<Statement> } };
};

function released(version: string | boolean | null | undefined): number {
  if (version === true) return 0;
  if (typeof version !== "string" || version === "preview") return Infinity;
  return Number(version.replace("≤", ""));
}

export function bcdShipped(key: string | undefined): boolean | null {
  if (key == null) return null;
  let node: unknown = load("@mdn/browser-compat-data");
  for (const part of key.split("."))
    node =
      typeof node === "object" && node != null
        ? (node as Record<string, unknown>)[part]
        : undefined;
  const chrome = (node as Compat | undefined)?.__compat?.support.chrome;
  if (chrome == null) return null;
  const current = major();
  const statements = Array.isArray(chrome) ? chrome : [chrome];
  for (const statement of statements) {
    if (
      statement.flags != null ||
      statement.prefix != null ||
      statement.alternative_name != null
    )
      continue;
    if (
      released(statement.version_added) <= current &&
      released(statement.version_removed) > current
    )
      return true;
  }
  return false;
}

function classify(
  id: string,
  isShipped: boolean,
  bcd: boolean | null,
  core: boolean | null,
  scope: Scope,
): Status {
  if (core === true && isShipped) return "supported";
  if (bcd != null && bcd !== isShipped) return "disagree";
  if (core === true) return scope[id]?.class === "BEYOND" ? "BEYOND" : "extra";
  if (!isShipped) return "unshipped";
  if (core == null) return "unprobed";
  return scope[id]?.class ?? "gap";
}

export function build(
  area: Area,
  side: ChromiumSide,
  core: Record<string, boolean | null>,
): Snapshot {
  const scope = readScope(area);
  const settled = readSettled(area);
  const items: Record<string, Entry> = {};
  for (const [index, item] of side.items.entries()) {
    const isChromium = side.chromium[index] ?? false;
    const bcd = settled[item.id] == null ? bcdShipped(item.bcd) : null;
    const ours = core[item.id] ?? null;
    const { id, bcd: _, ...rest } = item;
    items[id] = {
      chromium: isChromium,
      bcd,
      core: ours,
      status: classify(id, isChromium, bcd, ours, scope),
      ...rest,
    };
  }
  for (const [id, entry] of Object.entries(items))
    if (entry.parent != null && items[entry.parent]?.status !== "supported")
      Reflect.deleteProperty(items, id);
  return { versions: versions(area), items };
}

export function staleScope(area: Area, snapshot: Snapshot): Array<string> {
  const stale: Array<string> = [];
  const entries = Object.entries(readScope(area));
  for (const [id, entry] of entries) {
    const item = snapshot.items[id];
    if (item?.status !== entry.class)
      stale.push(
        `${id}: ${item == null ? "not in the universe" : `is ${item.status}`}`,
      );
  }
  return stale;
}
