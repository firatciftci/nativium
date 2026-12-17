import type { SourceMapInput } from "@jridgewell/trace-mapping";
import type { DevEnvironment } from "vite";
import {
  originalPositionFor,
  sourceContentFor,
  TraceMap,
} from "@jridgewell/trace-mapping";
import { MODULE_PREFIX } from "@nativium/core/internal/build";
import { readFile } from "node:fs/promises";
import path from "node:path";

export type Mapped = { text: string; frame?: string };

type Position = { source: string; file: string; line: number; column: number };

const LOCATION = /(https?:\/\/[^\s()]+?):(\d+):(\d+)/g;
const CONTEXT_LINES = 2;

async function traced(
  environment: DevEnvironment,
  address: string,
  line: number,
  column: number,
): Promise<{ position: Position; map: TraceMap } | null> {
  const { pathname, search } = new URL(address);
  const node = await environment.moduleGraph.getModuleByUrl(pathname + search);
  const raw = node?.transformResult?.map;
  if (node == null || raw == null) return null;
  const map = new TraceMap(raw as SourceMapInput);
  const offset = line === 1 ? MODULE_PREFIX.length : 0;
  const found = originalPositionFor(map, {
    line,
    column: Math.max(0, column - 1 - offset),
  });
  if (found.source == null) return null;
  return {
    map,
    position: {
      source: found.source,
      file: path.resolve(path.dirname(node.file ?? ""), found.source),
      line: found.line,
      column: found.column + 1,
    },
  };
}

async function sourceOf(
  map: TraceMap,
  { source, file }: Position,
): Promise<string | null> {
  const content = sourceContentFor(map, source);
  if (content != null) return content;
  try {
    return await readFile(file, "utf8");
  } catch {
    return null;
  }
}

export function codeFrame(
  source: string,
  line: number,
  column: number,
): string {
  const lines = source.split(/\r?\n/);
  const first = Math.max(1, line - CONTEXT_LINES);
  const last = Math.min(lines.length, line + CONTEXT_LINES);
  const width = String(last).length;
  const rows: Array<string> = [];
  for (let number = first; number <= last; number++) {
    const marker = number === line ? ">" : " ";
    rows.push(
      `${marker} ${String(number).padStart(width)} | ${lines[number - 1] ?? ""}`,
    );
    if (number === line)
      rows.push(`  ${" ".repeat(width)} | ${" ".repeat(column - 1)}^`);
  }
  return rows.join("\n");
}

export async function mapStack(
  environment: DevEnvironment,
  text: string,
): Promise<Mapped> {
  const { root } = environment.config;
  const replacements = new Map<string, string>();
  let frame: string | undefined;
  for (const match of text.matchAll(LOCATION)) {
    const [whole, address = "", line = "0", column = "0"] = match;
    if (replacements.has(whole)) continue;
    const found = await traced(
      environment,
      address,
      Number(line),
      Number(column),
    );
    if (found == null) continue;
    const { position, map } = found;
    replacements.set(
      whole,
      `${path.relative(root, position.file)}:${position.line}:${position.column}`,
    );
    if (frame != null) continue;
    const source = await sourceOf(map, position);
    if (source != null)
      frame = codeFrame(source, position.line, position.column);
  }
  let mapped = text;
  for (const [from, to] of replacements) mapped = mapped.split(from).join(to);
  return frame == null ? { text: mapped } : { text: mapped, frame };
}
