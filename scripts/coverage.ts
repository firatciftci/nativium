import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { isDeepStrictEqual } from "node:util";
import { PACKAGED } from "./areas.ts";
import { TRACKS } from "./tracks.ts";

const root = path.resolve(import.meta.dirname, "..");
const SOURCE = /\.(?:[cm]?[jt]sx?|svelte|vue|astro|rs|swift|kt|kts)$/;
const NOT_SOURCE =
  /(?:^|\/)(?:test|tests|fixtures|__tests__)\/|\.(?:test|spec)\.[^/]+$|\.d\.ts$/;
const ORACLE = [
  "tools/oracle/**",
  "**/*-chromium.test.ts",
  "**/*-chromium.*.test.ts",
];
const BINDING = /^(crates\/[^/]+)\/npm\//;
export const COMPILED = [
  "hosts/ios/**/*.swift",
  "hosts/android/**/*.{kt,kts}",
  "apps/native/**/*.{swift,kt}",
];
const digest = (list: Array<string>) =>
  createHash("sha256").update(list.join("\n")).digest("hex").slice(0, 24);
const byName = (left: string, right: string) => left.localeCompare(right);
export const READS = ".nativium/test-cache/reads.json";
export const MAP = "tools/coverage.json";
export const GAPS = "tools/coverage-gaps.json";

type Traced = "headless" | "oracle";
const COMPLETE = [["full"], ["linux", "mac"]];
type Line = { part: string; sources: string } & Record<Traced, string>;
type Gap = { area: string; track: string; item: string; reason: string };
type Suites = Record<string, { covers: Array<string> }>;

export function sources(checkout: string): Array<string> {
  return execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard"],
    { cwd: checkout, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  )
    .split("\n")
    .filter(
      (file) =>
        SOURCE.test(file) &&
        !NOT_SOURCE.test(file) &&
        existsSync(path.join(checkout, file)),
    )
    .toSorted(byName);
}

export function areaOf(file: string): string {
  const [top = "", second] = file.split("/", 2);
  if (
    second != null &&
    file.includes("/", top.length + 1) &&
    PACKAGED.includes(top)
  )
    return `${top}/${second}`;
  return file.includes("/") ? top : "root";
}

function crateFolders(checkout: string): {
  members: Array<string>;
  bindings: Map<string, Array<string>>;
} {
  const metadata = JSON.parse(
    execFileSync(
      "cargo",
      ["metadata", "--quiet", "--format-version", "1", "--offline"],
      { cwd: checkout, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
    ),
  ) as {
    packages: Array<{
      id: string;
      source: string | null;
      manifest_path: string;
    }>;
    resolve: { nodes: Array<{ id: string; dependencies: Array<string> }> };
  };
  const local = new Map<string, string>();
  for (const { id, source, manifest_path: manifest } of metadata.packages)
    if (source == null)
      local.set(id, path.relative(checkout, path.dirname(manifest)));
  const deps = new Map(
    metadata.resolve.nodes.map((node) => [node.id, node.dependencies]),
  );
  const bindings = new Map<string, Array<string>>();
  for (const [id, folder] of local) {
    const seen = new Set<string>();
    const pending = [id];
    while (pending.length > 0) {
      const next = pending.pop() ?? "";
      if (seen.has(next) || !local.has(next)) continue;
      seen.add(next);
      pending.push(...(deps.get(next) ?? []));
    }
    bindings.set(
      folder,
      [...seen].map((found) => local.get(found) ?? ""),
    );
  }
  return { members: [...local.values()], bindings };
}

function isInside(file: string, folders: Array<string>): boolean {
  return folders.some((folder) => file.startsWith(`${folder}/`));
}

export function tracedFiles(
  checkout: string,
  list: Array<string>,
  reads: Map<string, Array<string>>,
): Record<Traced, Set<string>> {
  const { bindings } = crateFolders(checkout);
  const known = new Set(list);
  const rust = list.filter((file) => file.endsWith(".rs"));
  const found = { headless: new Set<string>(), oracle: new Set<string>() };
  for (const [test, files] of reads) {
    const isOracle = ORACLE.some((glob) => path.matchesGlob(test, glob));
    const into = isOracle ? found.oracle : found.headless;
    const crates = files.flatMap(
      (file) => bindings.get(BINDING.exec(file)?.[1] ?? "") ?? [],
    );
    for (const file of files) if (known.has(file)) into.add(file);
    for (const file of rust) if (isInside(file, crates)) into.add(file);
  }
  return found;
}

function encode(list: Array<string>, chosen: Set<string>): string {
  const bytes = Buffer.alloc(Math.ceil(list.length / 8));
  for (const [index, file] of list.entries())
    if (chosen.has(file))
      bytes.writeUInt8(
        bytes.readUInt8(index >> 3) | (1 << (index & 7)),
        index >> 3,
      );
  return bytes.toString("base64");
}

function decode(list: Array<string>, encoded: string): Array<string> {
  const bytes = Buffer.from(encoded, "base64");
  return list.filter(
    (_, index) => ((bytes[index >> 3] ?? 0) >> (index & 7)) % 2 === 1,
  );
}

export function coverageLine(checkout: string): string {
  const reads = JSON.parse(
    readFileSync(path.join(checkout, READS), "utf8"),
  ) as Record<string, Array<string>>;
  const list = sources(checkout);
  const { headless, oracle } = tracedFiles(
    checkout,
    list,
    new Map(Object.entries(reads)),
  );
  return `coverage ${process.env.NATIVIUM_FAST_PART ?? "full"} ${digest(list)} ${encode(list, headless)} ${encode(list, oracle)}`;
}

export function parseLines(text: string): Array<Line> {
  return [
    ...text.matchAll(/coverage (mac|linux|full) ([\da-f]{24}) (\S*) (\S*)$/gm),
  ].map((match) => ({
    part: match[1] ?? "",
    sources: match[2] ?? "",
    headless: match[3] ?? "",
    oracle: match[4] ?? "",
  }));
}

function kindsOf(
  checkout: string,
  list: Array<string>,
  lines: Array<Line>,
  suites: Suites,
): Map<string, Set<string>> {
  const { members } = crateFolders(checkout);
  const globs: Array<[string, Array<string>]> = [
    ["compile-hosts", COMPILED],
    ...Object.entries(suites).map(
      ([name, { covers }]): [string, Array<string>] => [
        `device ${name}`,
        covers,
      ],
    ),
  ];
  const kinds = new Map(list.map((file) => [file, new Set<string>()]));
  const add = (file: string, kind: string) => kinds.get(file)?.add(kind);
  for (const file of list) {
    if (file.endsWith(".rs") && isInside(file, members)) add(file, "cargo");
    for (const [kind, patterns] of globs)
      if (patterns.some((glob) => path.matchesGlob(file, glob)))
        add(file, kind);
  }
  for (const line of lines)
    for (const kind of ["headless", "oracle"] as const) {
      const files = decode(list, line[kind]);
      for (const file of files) add(file, kind);
    }
  return kinds;
}

function readGaps(checkout: string): Array<Gap> {
  const file = path.join(checkout, GAPS);
  if (!existsSync(file)) return [];
  return JSON.parse(readFileSync(file, "utf8")) as Array<Gap>;
}

function lineErrors(list: Array<string>, lines: Array<Line>): Array<string> {
  const expected = digest(list);
  const errors: Array<string> = [];
  const parts = [...new Set(lines.map((line) => line.part))].toSorted(byName);
  if (COMPLETE.every((complete) => !isDeepStrictEqual(complete, parts)))
    errors.push(
      `infrastructure failure: the coverage lines came from ${parts.length === 0 ? "no fast part" : `the ${parts.join(" and ")} ${parts.length === 1 ? "part" : "parts"}`}, and a complete check needs the full part alone or the linux and mac parts together`,
    );
  if (lines.some((line) => line.sources !== expected))
    errors.push(
      "infrastructure failure: a fast part listed different source files than this checkout, so its coverage line can't be compared",
    );
  return errors;
}

export function report(
  checkout: string,
  lines: Array<Line>,
  suites: Suites,
): { errors: Array<string>; map: Record<string, Array<string>> } {
  const list = sources(checkout);
  const errors = lineErrors(list, lines);
  if (errors.length > 0) return { errors, map: {} };
  const kinds = kindsOf(checkout, list, lines, suites);
  const map = new Map<string, Set<string>>();
  for (const file of list) {
    const found = kinds.get(file) ?? new Set();
    map.set(
      areaOf(file),
      new Set([...(map.get(areaOf(file)) ?? []), ...found]),
    );
  }
  const gaps = readGaps(checkout);
  for (const gap of gaps) {
    const area = map.get(gap.area);
    if (gap.item === "" || gap.reason === "" || !TRACKS.has(gap.track))
      errors.push(
        `${GAPS}: the gap for ${gap.area} needs a known track, an item id, and a reason`,
      );
    else if (area == null || area.size > 0)
      errors.push(
        `${GAPS}: the gap for ${gap.area} is stale, since ${area == null ? "no source area has that name" : "a check exercises it"}; remove it`,
      );
    else area.add(`gap ${gap.track} ${gap.item}`);
  }
  for (const [area, found] of map)
    if (found.size === 0)
      errors.push(
        `${area}: no check exercises any of its source files; add a test that reads one, or list the area in ${GAPS} with its track and item`,
      );
  return {
    errors,
    map: Object.fromEntries(
      [...map]
        .toSorted(([left], [right]) => byName(left, right))
        .map(([area, found]) => [area, [...found].toSorted(byName)]),
    ),
  };
}

async function check(lines: Array<Line>): Promise<number> {
  const loaded = existsSync(path.join(import.meta.dirname, "device-suites.ts"))
    ? await import("./device-suites.ts")
    : null;
  const suites = loaded?.SUITES ?? {};
  const { errors, map } = report(root, lines, suites);
  const target = path.join(root, MAP);
  const recorded = existsSync(target)
    ? (JSON.parse(readFileSync(target, "utf8")) as Record<
        string,
        Array<string>
      >)
    : null;
  if (errors.length === 0 && !isDeepStrictEqual(recorded, map)) {
    writeFileSync(target, `${JSON.stringify(map, null, 2)}\n`);
    const lost = Object.entries(map).flatMap(([area, found]) =>
      (recorded?.[area] ?? [])
        .filter((kind) => !kind.startsWith("gap ") && !found.includes(kind))
        .map((kind) => `${area} (${kind})`),
    );
    if (recorded == null)
      errors.push(`${MAP} was missing; it was written, so commit it`);
    else if (lost.length > 0)
      errors.push(
        `${MAP} was rewritten, since checks no longer exercise an area: ${lost.join(", ")}; restore them, or commit it if that's meant`,
      );
    else
      process.stdout.write(
        `${MAP} was rewritten with the checks areas gained; commit it with your next change\n`,
      );
  }
  for (const error of errors) process.stdout.write(`${error}\n`);
  process.stdout.write(
    errors.length === 0
      ? `coverage: every source area has a check or an owned gap, across ${Object.keys(map).length} areas\n`
      : `coverage: ${errors.length} problems\n`,
  );
  if (errors.some((error) => error.startsWith("infrastructure failure")))
    return 2;
  return errors.length === 0 ? 0 : 1;
}

async function main(logs: Array<string>): Promise<number> {
  if (logs.length > 0)
    return check(logs.flatMap((log) => parseLines(readFileSync(log, "utf8"))));
  if (process.env.NATIVIUM_FAST_PART == null)
    return check(parseLines(coverageLine(root)));
  process.stdout.write(`${coverageLine(root)}\n`);
  return 0;
}

if (import.meta.main) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    process.stdout.write(
      `infrastructure failure: the coverage check could not finish: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 2;
  }
}
