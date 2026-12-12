import type { ServerResponse } from "node:http";
import type {
  Plugin,
  ResolvedConfig,
  Rolldown,
  UserConfig,
  ViteDevServer,
} from "vite";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build, createBuilder, normalizePath, parseSync, Visitor } from "vite";
import { parseSpec } from "./native/codegen.ts";
import { cached, lowerAsyncGenerators, TARGET } from "./plugins.ts";
import { lazyPartsModule } from "./vite-parts.ts";
import { PARSER_PATH } from "./web/classic-script.ts";
import { RUNTIME_PATH } from "./web/runtime-path.ts";

type Bundle = {
  code: string;
  map: string | null;
  assets: Array<{ fileName: string; source: string | Uint8Array }>;
  workers: Array<string>;
  files: Array<string>;
};
type Emitter = {
  emitFile: (file: {
    type: "asset";
    fileName: string;
    source: string | Uint8Array;
  }) => string;
};

const WORKER_ENTRY = "sveltenative:worker-entry";
const RUNTIME_FILE = RUNTIME_PATH.slice(1);
const PARSER_FILE = PARSER_PATH.slice(1);
const MANIFEST_FILE = "__sveltenative/workers.json";
const WORKER_PATH = "/__sveltenative/worker";

const EXT = path.extname(import.meta.filename);
const RUNTIME = normalizePath(
  fileURLToPath(new URL(`web/worker-runtime${EXT}`, import.meta.url)),
);
const RELAY = normalizePath(
  fileURLToPath(new URL(`web/relay${EXT}`, import.meta.url)),
);
const PARSER = normalizePath(
  fileURLToPath(new URL(`web/script-parser-install${EXT}`, import.meta.url)),
);
const WORKER_QUERY = /[?&]worker(?:&|$)/;
const URL_QUERY = /[?&]url(?:&|$)/;

async function buildRuntime(
  input: string,
  isRelease: boolean,
): Promise<{ code: string; map: string | null }> {
  const output = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [
      {
        name: "sveltenative:worker-specs",
        enforce: "pre",
        transform(code, id) {
          const file = id.split("?", 1)[0] ?? id;
          if (!file.endsWith(".native.ts")) return null;
          const spec = parseSpec(file, code);
          return spec == null
            ? null
            : {
                code: `import { relayModule } from ${JSON.stringify(RELAY)};\nexport default relayModule(${JSON.stringify(spec.name)});\n`,
                map: null,
              };
        },
      },
      lowerAsyncGenerators(),
      ...(isRelease ? [lazyPartsModule(TARGET, [lowerAsyncGenerators()])] : []),
    ],
    build: {
      write: false,
      target: TARGET,
      minify: isRelease,
      sourcemap: isRelease,
      rolldownOptions: {
        input,
        output: {
          format: "iife",
          strict: true,
          codeSplitting: false,
          keepNames: true,
        },
      },
    },
  });
  const result = Array.isArray(output) ? output[0] : output;
  const chunk = result != null && "output" in result ? result.output[0] : null;
  if (chunk == null) throw new Error(`${input} did not build`);
  return { code: chunk.code, map: chunk.map?.toString() ?? null };
}

export const workerRuntime = cached(async () => {
  const runtime = await buildRuntime(RUNTIME, false);
  return runtime.code;
});
const releaseRuntime = cached(async () => buildRuntime(RUNTIME, true));
const scriptParser = cached(async () => {
  const parser = await buildRuntime(PARSER, false);
  return parser.code;
});
const releaseParser = cached(async () => buildRuntime(PARSER, true));
const SHARED = new Set([MANIFEST_FILE, RUNTIME_FILE, PARSER_FILE]);

export function workerEntryOf(config: UserConfig): string | null {
  const plugins: Array<unknown> = [];
  const pending: Array<unknown> = [...(config.plugins ?? [])];
  while (pending.length > 0) {
    const item = pending.shift();
    if (Array.isArray(item)) pending.unshift(...(item as Array<unknown>));
    else plugins.push(item);
  }
  for (const plugin of plugins) {
    const item = plugin as { name?: unknown; api?: { entry?: unknown } } | null;
    if (item?.name === WORKER_ENTRY && typeof item.api?.entry === "string")
      return item.api.entry;
  }
  return null;
}

function isChunk(
  item: Rolldown.OutputChunk | Rolldown.OutputAsset,
): item is Rolldown.OutputChunk {
  return item.type === "chunk";
}

async function bundleWorker(
  config: ResolvedConfig,
  entry: string,
  mode: string,
): Promise<Bundle> {
  if (config.configFile == null)
    throw new Error(
      `${entry} is a Web Worker, and bundling workers needs a Vite config file`,
    );
  const builder = await createBuilder({
    root: config.root,
    configFile: config.configFile,
    mode,
    logLevel: "warn",
    plugins: [{ name: WORKER_ENTRY, api: { entry } }],
    build: { write: false },
  });
  const environment = builder.environments.native;
  if (environment == null)
    throw new Error("the worker build has no native environment");
  const output = await builder.build(environment);
  const results = Array.isArray(output) ? output : [output];
  const items = results.flatMap((result) =>
    "output" in result ? result.output : [],
  );
  const chunk = items.find(
    (item): item is Rolldown.OutputChunk => isChunk(item) && item.isEntry,
  );
  if (chunk == null) throw new Error(`${entry} did not build`);
  const assets = items
    .filter((item) => item !== chunk && !item.fileName.endsWith(".map"))
    .map((item) => ({
      fileName: item.fileName,
      source: isChunk(item) ? item.code : item.source,
    }));
  const workers: Array<string> = [];
  const manifest = items.find((item) => item.fileName === MANIFEST_FILE);
  if (manifest != null && !isChunk(manifest))
    workers.push(
      ...(JSON.parse(String(manifest.source)) as Array<string>).filter(
        (file) => !SHARED.has(file),
      ),
    );
  return {
    code: chunk.code,
    map: chunk.map?.toString() ?? null,
    assets: assets.filter((item) => !SHARED.has(item.fileName)),
    workers,
    files: chunk.moduleIds.filter((id) => path.isAbsolute(id)),
  };
}

function hashOf(code: string): string {
  return createHash("sha256").update(code).digest("hex").slice(0, 8);
}

function nameOf(file: string): string {
  return path.basename(file, path.extname(file)).replaceAll(/[^\w-]/g, "_");
}

const META_URL = /\bimport\.meta\.url\b/gu;

export const originalMetaURL: Rolldown.Plugin = {
  name: "sveltenative:original-meta-url",
  transform: (code, id) => {
    if (!id.includes("/node_modules/") || !code.includes("import.meta.url"))
      return null;
    const file = path.posix.join(
      "/@fs",
      normalizePath(id.replace(/\?.*$/su, "")),
    );
    const original = `new URL(${JSON.stringify(file)}, import.meta.url).href`;
    return code.replaceAll(META_URL, () => original);
  },
};

export type WorkerFiles = {
  assets: Map<string, string | Uint8Array>;
  workers: Set<string>;
  serve: (file: string) => string;
};

async function workerURL(
  config: ResolvedConfig,
  context: WorkerFiles,
  file: string,
): Promise<string> {
  if (config.command === "serve" && config.mode !== "test")
    return context.serve(file);
  const isTest = config.mode === "test";
  const bundle = await bundleWorker(
    config,
    file,
    isTest ? "development" : config.mode,
  );
  const fileName = `__sveltenative/worker/${nameOf(file)}-${hashOf(bundle.code)}.js`;
  if (isTest) {
    const out = path.join(config.cacheDir, "sveltenative-workers", fileName);
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, bundle.code);
    return pathToFileURL(out).href;
  }
  const code =
    bundle.map == null
      ? bundle.code
      : `${bundle.code}\n//# sourceMappingURL=${path.basename(fileName)}.map`;
  context.assets.set(fileName, code);
  if (bundle.map != null) context.assets.set(`${fileName}.map`, bundle.map);
  for (const asset of bundle.assets)
    context.assets.set(asset.fileName, asset.source);
  context.workers.add(fileName);
  for (const nested of bundle.workers) context.workers.add(nested);
  return `${config.base}${fileName}`;
}

type Call = Parameters<
  NonNullable<ConstructorParameters<typeof Visitor>[0]["NewExpression"]>
>[0];

function scriptOf(
  node: Call,
): { start: number; end: number; spec: string } | null {
  const [first] = node.arguments;
  if (
    node.callee.type !== "Identifier" ||
    node.callee.name !== "Worker" ||
    first?.type !== "NewExpression" ||
    first.callee.type !== "Identifier" ||
    first.callee.name !== "URL"
  )
    return null;
  const [spec, base] = first.arguments;
  if (
    spec?.type !== "Literal" ||
    typeof spec.value !== "string" ||
    base?.type !== "MemberExpression" ||
    base.object.type !== "MetaProperty" ||
    base.property.type !== "Identifier" ||
    base.property.name !== "url"
  )
    return null;
  return { start: first.start, end: first.end, spec: spec.value };
}

const vitestHooks = {
  configureVitest({
    defineCacheKeyGenerator,
  }: {
    defineCacheKeyGenerator: (
      generate: (context: { id: string; sourceCode: string }) => false | null,
    ) => void;
  }) {
    defineCacheKeyGenerator(({ id, sourceCode }) =>
      WORKER_QUERY.test(id) ||
      (sourceCode.includes("Worker") && sourceCode.includes("import.meta"))
        ? false
        : null,
    );
  },
};

export function workerPlugins(context: WorkerFiles): Array<Plugin> {
  return [
    {
      name: "sveltenative:worker-import",
      enforce: "pre",
      async load(id) {
        const [file = id, query = ""] = id.split("?", 2);
        if (!WORKER_QUERY.test(`?${query}`)) return null;
        const config = this.environment.config;
        const url = JSON.stringify(await workerURL(config, context, file));
        if (URL_QUERY.test(`?${query}`))
          return { code: `export default ${url};`, map: null };
        const type = config.command === "build" ? "classic" : "module";
        return {
          code: `export default function WorkerWrapper(options) {\n  return new Worker(${url}, { type: ${JSON.stringify(type)}, name: options?.name });\n}`,
          map: null,
        };
      },
    },
    {
      name: "sveltenative:worker-url",
      ...vitestHooks,
      async transform(code, id) {
        if (!code.includes("Worker") || !code.includes("import.meta"))
          return null;
        const file = id.split("?", 1)[0] ?? id;
        const found: Array<{ start: number; end: number; spec: string }> = [];
        new Visitor({
          NewExpression(node) {
            const script = scriptOf(node);
            if (script != null) found.push(script);
          },
        }).visit(parseSync(file, code).program);
        if (found.length === 0) return null;
        let out = code;
        const scripts = found.toSorted((a, b) => b.start - a.start);
        for (const script of scripts) {
          const target = script.spec.startsWith("/")
            ? script.spec
            : normalizePath(
                fileURLToPath(new URL(script.spec, pathToFileURL(file))),
              );
          const resolved = await this.resolve(target, id);
          if (resolved == null) continue;
          const url = await workerURL(
            this.environment.config,
            context,
            resolved.id.split("?", 1)[0] ?? resolved.id,
          );
          out = `${out.slice(0, script.start)}${JSON.stringify(url)}${out.slice(script.end)}`;
        }
        return { code: out, map: null };
      },
    },
  ];
}

export async function emitWorkers(
  emitter: Emitter,
  context: WorkerFiles,
): Promise<void> {
  const assets = new Map(context.assets);
  const scripts = [PARSER_FILE, RUNTIME_FILE];
  const add = (
    fileName: string,
    built: { code: string; map: string | null },
  ): void => {
    assets.set(
      fileName,
      built.map == null
        ? built.code
        : `${built.code}\n//# sourceMappingURL=${path.basename(fileName)}.map`,
    );
    if (built.map != null) assets.set(`${fileName}.map`, built.map);
  };
  add(PARSER_FILE, await releaseParser());
  add(RUNTIME_FILE, await releaseRuntime());
  assets.set(MANIFEST_FILE, JSON.stringify([...scripts, ...context.workers]));
  for (const [fileName, source] of assets)
    emitter.emitFile({ type: "asset", fileName, source });
}

export function serveWorkers(
  server: ViteDevServer,
  root: string,
): (file: string) => string {
  const bundles = new Map<string, Promise<Bundle>>();
  const watched = new Map<string, Set<string>>();
  server.watcher.on("change", (file) => {
    const entries = watched.get(normalizePath(path.resolve(file)));
    if (entries == null) return;
    for (const entry of entries) bundles.delete(entry);
    server.environments.native?.hot.send({ type: "full-reload" });
  });
  const send = async (
    response: ServerResponse,
    next: (error: unknown) => void,
    code: () => Promise<string>,
  ): Promise<void> => {
    try {
      const body = await code();
      response.setHeader("content-type", "text/javascript");
      response.end(body);
    } catch (error) {
      next(error);
    }
  };
  const bundleOf = async (entry: string): Promise<Bundle> => {
    const known = bundles.get(entry);
    if (known != null) return known;
    const bundle = bundleWorker(server.config, entry, "development");
    bundles.set(entry, bundle);
    try {
      const result = await bundle;
      for (const file of result.files) {
        const key = normalizePath(file);
        const set = watched.get(key) ?? new Set<string>();
        set.add(entry);
        watched.set(key, set);
        server.watcher.add(file);
      }
      return result;
    } catch (error) {
      bundles.delete(entry);
      throw error;
    }
  };
  server.middlewares.use(RUNTIME_PATH, (_, response, next) => {
    void send(response, next, workerRuntime);
  });
  server.middlewares.use(PARSER_PATH, (_, response, next) => {
    void send(response, next, scriptParser);
  });
  server.middlewares.use(WORKER_PATH, (request, response, next) => {
    const entry = new URL(
      request.url ?? "/",
      "http://localhost",
    ).searchParams.get("entry");
    const relative = path.relative(root, entry ?? "");
    if (
      entry == null ||
      relative.startsWith("..") ||
      path.isAbsolute(relative)
    ) {
      response.statusCode = 404;
      response.end();
      return;
    }
    void send(response, next, async () => {
      const bundle = await bundleOf(entry);
      return bundle.code;
    });
  });
  return (file) => `${WORKER_PATH}?entry=${encodeURIComponent(file)}`;
}
