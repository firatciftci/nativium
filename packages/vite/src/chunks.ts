import type { Plugin, Rolldown } from "vite";
import { SOURCE_ROOT } from "@nativium/core/internal/build";
import path from "node:path";
import { normalizePath } from "vite";

export const CHUNK_FILES = "__nativium/chunks/[name]-[hash].js";
export const APP_FILES = "__nativium/app-files.json";
const DEFINE = "__nativiumChunk";
const SOURCE_MAP_URL = /\n\/\/# sourceMappingURL=[^\n]*\n?$/u;

const RUNTIME = String.raw`var chunks = Object.create(null);
var loaded = Object.create(null);
Object.defineProperty(globalThis, "${DEFINE}", { configurable: true, value: function (file, factory) { chunks[file] = factory; } });
function namespace() {
  return Object.create(null, { [Symbol.toStringTag]: { value: "Module" } });
}
function resolve(directory, id) {
  var parts = directory === "" ? [] : directory.split("/");
  for (var part of id.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== ".") parts.push(part);
  }
  return parts.join("/");
}
function requireFrom(directory) {
  return function require(id) {
    if (!id.startsWith(".")) throw new ReferenceError("require is not defined");
    var file = resolve(directory, id);
    if (file in loaded) return loaded[file];
    if (!(file in chunks)) {
      var host = globalThis.__nativium;
      var origin = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i.exec(host?.scriptBase ?? host?.baseURL ?? globalThis.location?.href ?? "");
      var url = (origin == null ? "" : origin[0]) + "/" + file;
      if (host?.load?.(url) !== true || !(file in chunks)) throw new TypeError("Failed to fetch dynamically imported module: " + url);
    }
    var exports = (loaded[file] = namespace());
    var factory = chunks[file];
    delete chunks[file];
    factory(exports, requireFrom(file.slice(0, Math.max(0, file.lastIndexOf("/")))));
    return exports;
  };
}
`;

type Graph = {
  getModuleIds: () => Iterable<string>;
  getModuleInfo: (
    id: string,
  ) => {
    importedIds: ReadonlyArray<string>;
    dynamicallyImportedIds: ReadonlyArray<string>;
  } | null;
};

function fileOf(id: string): string {
  return normalizePath(id.split("?", 1)[0] ?? id);
}

function appFiles(graph: Graph): Array<string> {
  const files = new Set<string>();
  const pending: Array<string> = [];
  for (const id of graph.getModuleIds()) {
    if (!path.isAbsolute(id)) continue;
    const file = fileOf(id);
    files.add(file);
    if (file.startsWith(SOURCE_ROOT)) pending.push(id);
  }
  const engine = new Set<string>();
  while (pending.length > 0) {
    const id = pending.pop();
    if (id == null || engine.has(id) || !path.isAbsolute(id)) continue;
    engine.add(id);
    files.delete(fileOf(id));
    const info = graph.getModuleInfo(id);
    if (info != null)
      pending.push(...info.importedIds, ...info.dynamicallyImportedIds);
  }
  return [...files];
}

export function wrapChunk(
  bundle: Rolldown.OutputBundle,
  chunk: Rolldown.OutputChunk,
  before: string,
  after: string,
): void {
  const { code, fileName } = chunk;
  const ending = SOURCE_MAP_URL.exec(code)?.[0] ?? "";
  chunk.code = `${before}${code.slice(0, code.length - ending.length)}${after}${ending}`;
  const added = ";".repeat(before.split("\n").length - 1);
  if (chunk.map != null) chunk.map.mappings = added + chunk.map.mappings;
  const map = bundle[`${fileName}.map`];
  if (map?.type !== "asset") return;
  const json = JSON.parse(String(map.source)) as { mappings: string };
  map.source = JSON.stringify({ ...json, mappings: added + json.mappings });
}

export function nativeChunks(): Plugin {
  return {
    name: "nativium:chunks",
    apply: "build",
    outputOptions: (options) =>
      options.format === "cjs"
        ? { ...options, codeSplitting: { groups: [] } }
        : null,
    generateBundle({ format }, bundle) {
      if (format === "cjs")
        for (const item of Object.values(bundle)) {
          if (item.type !== "chunk") continue;
          const file = JSON.stringify(item.fileName);
          if (item.isEntry)
            wrapChunk(
              bundle,
              item,
              `"use strict";(function () {\n${RUNTIME}(function (exports, require) {\n`,
              `\n})((loaded[${file}] = namespace()), requireFrom(""));\n})();`,
            );
          else
            wrapChunk(
              bundle,
              item,
              `"use strict";${DEFINE}(${file}, function (exports, require) {\n`,
              "\n});",
            );
        }
      this.emitFile({
        type: "asset",
        fileName: APP_FILES,
        source: JSON.stringify(appFiles(this)),
      });
    },
  };
}
