import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { parse } from "yaml";

const KINDS = [
  "skip",
  "todo",
  "expected failure",
  "environment guard",
  "ignored",
  "known difference",
  "dropped WPT file",
  "fixture filter",
  "tolerance",
  "upstream",
  "oracle unstable",
] as const;

type Kind = (typeof KINDS)[number];
type Entry = {
  file?: string;
  match: string;
  kind: Kind;
  reason: string;
  track: string;
  evidence?: string;
};
type Found = { file: string; line: number; context: string; kind: Kind };

const root = path.resolve(import.meta.dirname, "..");
const LIST = path.join(root, "tools/exclusions.yaml");
const TRACKS = new Set([
  "a11y",
  "corpus",
  "css",
  "devx",
  "docs",
  "frameworks",
  "gpu",
  "hermes",
  "intl",
  "media",
  "native",
  "perf",
  "platform",
  "release",
  "scheduler",
  "speed",
  "ui",
  "wasm",
  "webapi",
  "webrtc",
]);
const TEST_FILE =
  /^(?:packages\/[^/]+\/test\/|tools\/[^/]+\/(?:test|src)\/|apps\/[^/]+\/src\/.*\.test\.|frameworks\/[^/]+\/.*\.test\.|scripts\/).*\.(?:[cm]?[jt]sx?|svelte)$/;
const RUST_FILE = /^crates\/.*\.rs$/;
const MARKER =
  /\b(?:it|test|describe)(?:\.concurrent)?\.(skip|todo|fails|skipIf|runIf)\b|(?<![.\w])fails\(/g;
const LISTED =
  /\bconst ((?:[A-Z][A-Z\d_]*_)?(?:SKIPPED|DIFFERENT|KNOWN|DROPPED|OMITTED|IGNORED|EXCLUDED|TOLERATED|UNSTABLE)[A-Z\d_]*)\b[^=\n]*=/g;
const STRING = /(["'`])(.*?)\1/g;
const OBJECT_KEY = /(?:^|[{,])\s*(["'`])(.+?)\1\s*:/gm;
const UNTESTED = new Set(["scripts/exclusions.ts", "scripts/pack.ts"]);

function markerKind(name: string | undefined): Kind {
  if (name === "skip") return "skip";
  if (name === "todo") return "todo";
  if (name === "skipIf" || name === "runIf") return "environment guard";
  return "expected failure";
}

function listKind(name: string): Kind {
  if (name.includes("SKIPPED") || name.includes("DROPPED"))
    return "dropped WPT file";
  if (name.includes("TOLERATED")) return "tolerance";
  if (name.includes("UPSTREAM")) return "upstream";
  if (name.includes("UNSTABLE")) return "oracle unstable";
  return "known difference";
}

function initializer(source: string, start: number): string {
  let depth = 0;
  for (let index = start; index < source.length; index += 1) {
    const character = source[index] ?? "";
    if ("([{".includes(character)) depth += 1;
    else if (")]}".includes(character)) {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  return source.slice(start);
}

function listItems(source: string, start: number): Array<string> {
  const text = initializer(source, start).trim();
  const pattern = text.startsWith("{") ? OBJECT_KEY : STRING;
  return Array.from(text.matchAll(pattern), (match) => match[2] ?? "");
}

function lineOf(source: string, index: number): number {
  return source.slice(0, index).split("\n").length;
}

function scan(file: string): Array<Found> {
  const source = readFileSync(path.join(root, file), "utf8");
  const found: Array<Found> = [];
  if (RUST_FILE.test(file)) {
    for (const match of source.matchAll(/#\[ignore\b[^\]]*\]/g)) {
      const end = source.indexOf("\n", source.indexOf("fn ", match.index));
      found.push({
        file,
        line: lineOf(source, match.index),
        context: source.slice(match.index, end),
        kind: "ignored",
      });
    }
    return found;
  }
  for (const match of source.matchAll(MARKER)) {
    const lines = source
      .slice(source.lastIndexOf("\n", match.index) + 1)
      .split("\n", 4)
      .join("\n");
    found.push({
      file,
      line: lineOf(source, match.index),
      context: lines,
      kind: markerKind(match[1]),
    });
  }
  for (const match of source.matchAll(LISTED)) {
    const name = match[1] ?? "";
    const items = listItems(source, match.index + match[0].length);
    for (const item of items)
      found.push({
        file,
        line: lineOf(source, match.index),
        context: item,
        kind: listKind(name),
      });
  }
  return found;
}

const EXACT = new Set<Kind>([
  "known difference",
  "dropped WPT file",
  "tolerance",
  "upstream",
  "oracle unstable",
]);

function isCovering(entry: Entry, found: Found): boolean {
  return (
    (entry.file == null || entry.file === found.file) &&
    entry.kind === found.kind &&
    (EXACT.has(found.kind)
      ? found.context === entry.match
      : found.context.includes(entry.match))
  );
}

function isSubset(file: string): boolean {
  return file.endsWith(".json");
}

function problemsOf(entry: Entry, index: number): Array<string> {
  const where = `entry ${index + 1} (${entry.match})`;
  const problems: Array<string> = [];
  if (!KINDS.includes(entry.kind))
    problems.push(`${where}: kind must be one of ${KINDS.join(", ")}`);
  if (!TRACKS.has(entry.track))
    problems.push(`${where}: track ${entry.track} isn't a track`);
  if (typeof entry.reason !== "string" || entry.reason.trim() === "")
    problems.push(`${where}: needs a reason`);
  if (
    entry.kind === "oracle unstable" &&
    (typeof entry.evidence !== "string" || entry.evidence.trim() === "")
  )
    problems.push(`${where}: needs the measured evidence`);
  if (typeof entry.match !== "string" || entry.match === "")
    problems.push(`${where}: needs a match`);
  if (entry.file != null && !existsSync(path.join(root, entry.file)))
    problems.push(`${where}: ${entry.file} doesn't exist`);
  return problems;
}

const entries = parse(readFileSync(LIST, "utf8")) as Array<Entry>;
const files = execFileSync(
  "git",
  ["ls-files", "--cached", "--others", "--exclude-standard"],
  { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
)
  .split("\n")
  .filter(
    (file) =>
      !UNTESTED.has(file) &&
      (TEST_FILE.test(file) || RUST_FILE.test(file)) &&
      existsSync(path.join(root, file)),
  );
const found = files.flatMap((file) => scan(file));
const problems = entries.flatMap((entry, index) => problemsOf(entry, index));
for (const item of found)
  if (entries.every((entry) => !isCovering(entry, item)))
    problems.push(
      `${item.file}:${item.line}: ${item.kind} without an entry in tools/exclusions.yaml: ${item.context.split("\n", 1)[0]?.trim()}`,
    );
for (const [index, entry] of entries.entries()) {
  const where = `entry ${index + 1} (${entry.match})`;
  if (entry.kind === "fixture filter" || entry.kind === "dropped WPT file") {
    if (entry.file == null) {
      problems.push(`${where}: needs a file`);
      continue;
    }
    const source = readFileSync(path.join(root, entry.file), "utf8");
    if (isSubset(entry.file)) {
      if (source.includes(`"${entry.match}"`))
        problems.push(`${where}: ${entry.file} still runs it`);
      continue;
    }
    if (entry.kind === "fixture filter" && !source.includes(entry.match))
      problems.push(`${where}: ${entry.file} no longer has it`);
    if (entry.kind === "fixture filter") continue;
  }
  if (found.every((item) => !isCovering(entry, item)))
    problems.push(`${where}: matches nothing; remove it`);
}
if (problems.length > 0) {
  process.stderr.write(`${problems.join("\n")}\n`);
  process.exitCode = 1;
} else {
  const counts = new Map<string, number>();
  for (const entry of entries)
    counts.set(entry.kind, (counts.get(entry.kind) ?? 0) + 1);
  const unstable = entries
    .filter((entry) => entry.kind === "oracle unstable")
    .map((entry) => `; oracle unstable: ${entry.match}`);
  process.stdout.write(
    `${entries.length} exclusions: ${[...counts].map(([kind, count]) => `${count} ${kind}`).join(", ")}${unstable.join("")}\n`,
  );
}
