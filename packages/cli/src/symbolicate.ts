import type { SourceMapInput } from "@jridgewell/trace-mapping";
import { originalPositionFor, TraceMap } from "@jridgewell/trace-mapping";
import { NATIVE_OUT_DIR } from "@nativium/vite/internal/plugins";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const FRAME = /address at ([^\s()]+?):1:(\d+)/g;
const SCRIPT = /\.(?:m?js|hbc)$/;

function mapsIn(bundle: string): Array<string> {
  if (!existsSync(bundle)) return [];
  return readdirSync(bundle, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".hbc.map"))
    .map((file) => file.split(path.sep).join("/"));
}

function scriptPath(file: string): string {
  const pathname = URL.canParse(file) ? new URL(file).pathname : file;
  return pathname.replace(/^\/+/, "").replace(SCRIPT, "");
}

function mapFor(maps: Array<string>, file: string): string | undefined {
  const script = scriptPath(file);
  let best: string | undefined;
  for (const map of maps) {
    const name = map.slice(0, -".hbc.map".length);
    const isMatch =
      script === name ||
      script.endsWith(`/${name}`) ||
      name.endsWith(`/${script}`) ||
      path.posix.basename(script) === name;
    if (isMatch && (best == null || name.length > best.length)) best = map;
  }
  return best;
}

export function symbolicate(
  stack: string,
  root: string,
  bundle = path.join(root, NATIVE_OUT_DIR),
): string {
  const maps = mapsIn(bundle);
  const loaded = new Map<string, TraceMap>();
  return stack.replaceAll(FRAME, (frame, file: string, offset: string) => {
    const map = mapFor(maps, file);
    if (map == null) return frame;
    const mapFile = path.join(bundle, map);
    let traced = loaded.get(mapFile);
    if (traced == null) {
      traced = new TraceMap(
        JSON.parse(readFileSync(mapFile, "utf8")) as SourceMapInput,
      );
      loaded.set(mapFile, traced);
    }
    const found = originalPositionFor(traced, {
      line: 1,
      column: Number(offset),
    });
    if (found.source == null) return frame;
    const source = path.resolve(path.dirname(mapFile), found.source);
    return `${path.relative(root, source)}:${found.line}:${found.column + 1}`;
  });
}
