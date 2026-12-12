import type { Plugin } from "vite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, normalizePath } from "vite";
import { PARTS_GLOBAL, PARTS_PATH, SHARED_GLOBAL } from "./web/part-loader.ts";

const EXT = path.extname(import.meta.filename);
const source = (file: string): string =>
  normalizePath(fileURLToPath(new URL(`${file}${EXT}`, import.meta.url)));
const ROOT = normalizePath(fileURLToPath(new URL(".", import.meta.url)));
const PARTS_MODULE = source("web/parts");
const LOADER = source("web/part-loader");
const PART_NAMES = [
  "eventsource",
  "streams",
  "subtle",
  "timing",
  "urlpattern",
  "webgl",
  "webgpu",
];
const ENTRY = "\0sveltenative:part";

type Built = { code: Map<string, string>; shared: Array<string> };

const sharedName = (id: string): string =>
  path.relative(ROOT, id).replaceAll(/\W/g, "_");

function isOwnModule(name: string, id: string): boolean {
  return (
    id === source(`web/parts/${name}`) ||
    id.startsWith(`${ROOT}web/parts/${name}/`)
  );
}

async function buildPart(
  name: string,
  target: string,
  plugins: Array<Plugin>,
  shared: Set<string>,
): Promise<string> {
  const entry = `import * as part from ${JSON.stringify(source(`web/parts/${name}`))};\n(globalThis.${PARTS_GLOBAL} ??= {})[${JSON.stringify(name)}] = part;`;
  const output = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [
      ...plugins,
      {
        name: "sveltenative:part-entry",
        resolveId: (id) => (id === ENTRY ? id : null),
        load: (id) => (id === ENTRY ? entry : null),
      },
      {
        name: "sveltenative:part-shared",
        enforce: "pre",
        async resolveId(id, importer, options) {
          if (importer == null || id === ENTRY) return null;
          const resolved = await this.resolve(id, importer, {
            ...options,
            skipSelf: true,
          });
          if (
            resolved?.external !== false ||
            !resolved.id.startsWith(ROOT) ||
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

async function buildParts(
  target: string,
  plugins: Array<Plugin>,
): Promise<Built> {
  const shared = new Set<string>();
  const code = new Map<string, string>();
  for (const name of PART_NAMES)
    code.set(name, await buildPart(name, target, plugins, shared));
  return { code, shared: [...shared].toSorted((a, b) => a.localeCompare(b)) };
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

export function lazyParts(target: string, plugins: Array<Plugin> = []): Plugin {
  let isLoaded = false;
  return {
    name: "sveltenative:lazy-parts",
    apply: "build",
    buildStart() {
      isLoaded = false;
      current.built = buildParts(target, plugins);
    },
    async load(id) {
      if (id !== PARTS_MODULE || current.built == null) return null;
      isLoaded = true;
      const { shared } = await current.built;
      return partsModule(shared);
    },
    async generateBundle() {
      if (!isLoaded || current.built == null) return;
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

export function lazyPartsModule(
  target: string,
  plugins: Array<Plugin> = [],
): Plugin {
  return {
    name: "sveltenative:lazy-parts-module",
    async load(id) {
      if (id !== PARTS_MODULE) return null;
      current.built ??= buildParts(target, plugins);
      const { shared } = await current.built;
      return partsModule(shared);
    },
  };
}
