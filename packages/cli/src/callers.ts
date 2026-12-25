import type { SourceMapInput } from "@jridgewell/trace-mapping";
import { decodedMappings, TraceMap } from "@jridgewell/trace-mapping";
import { CODE_IDS } from "@nativium/core/internal/build";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HERMESC_FLAGS } from "./engine.ts";

const KEY = fileURLToPath(new URL("../hermesc/KEY", import.meta.url));

export const CODE_IDS_SETUP = `Object.defineProperty(globalThis, Symbol.for(${JSON.stringify(CODE_IDS)}), { value: (function (ids) { return function (file, id) { return id == null ? ids[file] : (ids[file] ??= id); }; })(Object.create(null)) });`;

export function codeId(source: string): string {
  return createHash("sha256")
    .update(existsSync(KEY) ? readFileSync(KEY, "utf8") : "")
    .update(JSON.stringify(HERMESC_FLAGS))
    .update(source)
    .digest("hex")
    .slice(0, 16);
}

export function registerCode(file: string, id: string): string {
  return `globalThis[Symbol.for(${JSON.stringify(CODE_IDS)})](${JSON.stringify(file)}, ${JSON.stringify(id)});`;
}

export function appStarts(
  compiled: string,
  composed: string,
  directory: string,
  appFiles: Set<string>,
): Array<number> {
  const { x_hermes_function_offsets: offsets } = JSON.parse(compiled) as {
    x_hermes_function_offsets: Record<string, Array<number>>;
  };
  const functions = Object.values(offsets)
    .flat()
    .toSorted((a, b) => a - b);
  const map = new TraceMap(JSON.parse(composed) as SourceMapInput);
  const fromApp = map.sources.map(
    (source) =>
      source != null &&
      appFiles.has(path.resolve(directory, source).replaceAll("\\", "/")),
  );
  const segments = decodedMappings(map)[0] ?? [];
  const starts: Array<number> = [];
  let isDefinedByApp = false;
  let index = 0;
  const mark = (offset: number, isAppHere: boolean): void => {
    if ((starts.length % 2 === 1) !== isAppHere) starts.push(offset);
  };
  for (const [offset, source] of segments) {
    let isStart = false;
    while ((functions[index] ?? Infinity) <= offset) {
      const start = functions[index] ?? offset;
      isDefinedByApp = false;
      isStart = start === offset;
      if (!isStart) mark(start, false);
      index += 1;
    }
    const isAppHere = source != null && fromApp[source] === true;
    if (isStart) isDefinedByApp = isAppHere;
    mark(offset, isAppHere || isDefinedByApp);
  }
  return starts;
}
