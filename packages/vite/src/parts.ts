import type { Plugin } from "vite";
import {
  modulePath,
  PARTS_GLOBAL,
  PARTS_PATH,
  SHARED_GLOBAL,
  SOURCE_ROOT,
} from "@nativium/core/internal/build";
import path from "node:path";
import { build } from "vite";
import { WORKER_ENTRY } from "./workers.ts";

const PARTS_MODULE = modulePath("web/parts");
const LOADER = modulePath("web/part-loader");
const DOM_PARTS_MODULE = modulePath("web/dom-parts");
const PART_NAMES = [
  "canvas",
  "capture",
  "domains",
  "eventsource",
  "indexeddb",
  "mse",
  "recorder",
  "streams",
  "subtle",
  "timing",
  "urlpattern",
  "wasm",
  "webaudio",
  "webgl",
  "webgpu",
  "webrtc",
  "xpath",
];
const ENTRY = "\0nativium:part";

const PAGE_PARTS = new Set(["indexeddb", "xpath"]);

type Built = {
  code: Map<string, string>;
  shared: Array<string>;
  workerShared: Array<string>;
};

const sharedName = (id: string): string =>
  path.relative(SOURCE_ROOT, id).replaceAll(/\W/g, "_");

function isOwnModule(name: string, id: string): boolean {
  return (
    id === modulePath(`web/parts/${name}`) ||
    id.startsWith(`${SOURCE_ROOT}web/parts/${name}/`)
  );
}

function checkReach(
  bundle: Record<string, { type: string; moduleIds?: Array<string> }>,
): void {
  const ids = Object.values(bundle).flatMap((output) => output.moduleIds ?? []);
  for (const id of ids) {
    const name = PART_NAMES.find((candidate) => isOwnModule(candidate, id));
    if (name != null)
      throw new Error(
        `${path.relative(SOURCE_ROOT, id)} belongs to the ${name} part, so the bundle has to reach it through part("${name}")`,
      );
  }
}

async function buildPart(
  name: string,
  target: string,
  shared: Set<string>,
): Promise<string> {
  const entry = `import * as part from ${JSON.stringify(modulePath(`web/parts/${name}`))};\n(globalThis.${PARTS_GLOBAL} ??= {})[${JSON.stringify(name)}] = part;`;
  const output = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [
      {
        name: "nativium:part-entry",
        resolveId: (id) => (id === ENTRY ? id : null),
        load: (id) => (id === ENTRY ? entry : null),
      },
      {
        name: "nativium:part-shared",
        enforce: "pre",
        async resolveId(id, importer, options) {
          if (importer == null || id === ENTRY) return null;
          const resolved = await this.resolve(id, importer, {
            ...options,
            skipSelf: true,
          });
          if (
            resolved?.external !== false ||
            !resolved.id.startsWith(SOURCE_ROOT) ||
            resolved.id.startsWith(`${SOURCE_ROOT}vendor/`) ||
            isOwnModule(name, resolved.id)
          )
            return resolved;
          shared.add(resolved.id);
          return { id: resolved.id, external: true };
        },
      },
    ],
    build: {
      write: false,
      target,
      minify: true,
      rolldownOptions: {
        input: ENTRY,
        output: {
          format: "iife",
          strict: true,
          codeSplitting: false,
          keepNames: true,
          globals: (id) => `${SHARED_GLOBAL}.${sharedName(id)}`,
        },
      },
    },
  });
  const result = Array.isArray(output) ? output[0] : output;
  const chunk = result != null && "output" in result ? result.output[0] : null;
  if (chunk == null) throw new Error(`the ${name} part did not build`);
  return chunk.code;
}

async function buildParts(target: string): Promise<Built> {
  const shared = new Set<string>();
  const workerShared = new Set<string>();
  const code = new Map<string, string>();
  for (const name of PART_NAMES) {
    const own = new Set<string>();
    code.set(name, await buildPart(name, target, own));
    for (const id of own) {
      shared.add(id);
      if (!PAGE_PARTS.has(name)) workerShared.add(id);
    }
  }
  const sorted = (ids: Set<string>): Array<string> =>
    [...ids].toSorted((a, b) => a.localeCompare(b));
  return { code, shared: sorted(shared), workerShared: sorted(workerShared) };
}

function partsModule(shared: Array<string>): string {
  const lines = [
    `export { isPartLoaded, part, whenPartLoads } from ${JSON.stringify(LOADER)};`,
  ];
  if (shared.length === 0) return lines.join("\n");
  const entries: Array<string> = [];
  for (const [index, id] of shared.entries()) {
    lines.push(`import * as shared${index} from ${JSON.stringify(id)};`);
    entries.push(`${sharedName(id)}: shared${index}`);
  }
  lines.push(
    `Object.defineProperty(globalThis, ${JSON.stringify(SHARED_GLOBAL)}, { value: { ${entries.join(", ")} }, configurable: true });`,
  );
  return lines.join("\n");
}

const current: { built: Promise<Built> | null } = { built: null };

export function lazyParts(target: string): Plugin {
  let isLoaded = false;
  let isWorker = false;
  return {
    name: "nativium:lazy-parts",
    apply: "build",
    configResolved(config) {
      isWorker = config.plugins.some((plugin) => plugin.name === WORKER_ENTRY);
    },
    buildStart() {
      isLoaded = false;
      current.built = buildParts(target);
    },
    async load(id) {
      if (id === DOM_PARTS_MODULE) return "";
      if (id !== PARTS_MODULE || current.built == null) return null;
      isLoaded = true;
      const { shared, workerShared } = await current.built;
      return partsModule(isWorker ? workerShared : shared);
    },
    async generateBundle(_options, bundle) {
      if (!isLoaded || current.built == null) return;
      checkReach(bundle);
      const { code: parts } = await current.built;
      for (const [name, code] of parts)
        this.emitFile({
          type: "asset",
          fileName: `${PARTS_PATH.slice(1)}${name}.js`,
          source: code,
        });
    },
  };
}

export function lazyPartsModule(target: string): Plugin {
  return {
    name: "nativium:lazy-parts-module",
    async load(id) {
      if (id === DOM_PARTS_MODULE) return "";
      if (id !== PARTS_MODULE) return null;
      current.built ??= buildParts(target);
      const { workerShared } = await current.built;
      return partsModule(workerShared);
    },
    generateBundle(_options, bundle) {
      checkReach(bundle);
    },
  };
}
