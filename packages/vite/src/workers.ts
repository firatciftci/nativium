import type { ServerResponse } from "node:http";
import type {
  DevEnvironment,
  Plugin,
  ResolvedConfig,
  Rolldown,
  UserConfig,
  ViteDevServer,
} from "vite";
import {
  buildScript,
  cached,
  modulePath,
  PARSER_PATH,
  REALM_PATH,
  realmRuntime,
  RUNTIME_PATH,
  SOURCE_ROOT,
  TARGET,
  workerRuntime,
} from "@nativium/core/internal/build";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  createBuilder,
  isFileLoadingAllowed,
  normalizePath,
  parseSync,
  Visitor,
} from "vite";
import { APP_FILES } from "./chunks.ts";
import { optimizerPlugin } from "./optimizer.ts";
import { lazyPartsModule } from "./parts.ts";
import { buildNative } from "./top-level-await.ts";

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

export const WORKER_ENTRY = "nativium:worker-entry";
const RUNTIME_FILE = RUNTIME_PATH.slice(1);
const REALM_FILE = REALM_PATH.slice(1);
const PARSER_FILE = PARSER_PATH.slice(1);
export const WORKERS_FILE = "__nativium/workers.json";
const WORKER_PATH = "/__nativium/worker";

const RUNTIME = modulePath("web/worker-runtime");
const REALM = modulePath("web/realm-runtime");
const PARSER = modulePath("web/script-parser-install");
const WORKER_QUERY = /[?&]worker(?:&|$)/;
const URL_QUERY = /[?&]url(?:&|$)/;

const releaseParts = [lazyPartsModule(TARGET)];
const releaseRuntime = cached(async () => buildScript(RUNTIME, releaseParts));
const releaseRealm = cached(async () => buildScript(REALM, releaseParts));
const scriptParser = cached(async () => {
  const parser = await buildScript(PARSER);
  return parser.code;
});
const releaseParser = cached(async () => buildScript(PARSER, releaseParts));
const SHARED = new Set([
  APP_FILES,
  WORKERS_FILE,
  RUNTIME_FILE,
  PARSER_FILE,
  REALM_FILE,
]);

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
  const output = await buildNative(builder, environment);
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
  const manifest = items.find((item) => item.fileName === WORKERS_FILE);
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

export const originalMetaURL = optimizerPlugin(import.meta.filename, {
  name: "nativium:original-meta-url",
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
});

export type WorkerFiles = {
  assets: Map<string, string | Uint8Array>;
  workers: Set<string>;
  canReachRuntime: boolean;
  serve: (file: string) => string;
};

const RUNTIME_USE = /\b(?:Worker|SharedWorker|serviceWorker|\w*Worklet)\b/u;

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
  const fileName = `__nativium/worker/${nameOf(file)}-${hashOf(bundle.code)}.js`;
  if (isTest) {
    const out = path.join(config.cacheDir, "nativium-workers", fileName);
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
      name: "nativium:worker-use",
      transform(code, id) {
        if (
          !context.canReachRuntime &&
          !id.startsWith(SOURCE_ROOT) &&
          RUNTIME_USE.test(code)
        )
          context.canReachRuntime = true;
        return null;
      },
    },
    {
      name: "nativium:worker-import",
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
      name: "nativium:worker-url",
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
  const isRuntime = context.canReachRuntime || context.workers.size > 0;
  const scripts = isRuntime
    ? [PARSER_FILE, RUNTIME_FILE, REALM_FILE]
    : [PARSER_FILE, REALM_FILE];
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
  if (isRuntime) add(RUNTIME_FILE, await releaseRuntime());
  add(REALM_FILE, await releaseRealm());
  assets.set(WORKERS_FILE, JSON.stringify([...scripts, ...context.workers]));
  for (const [fileName, source] of assets)
    emitter.emitFile({ type: "asset", fileName, source });
}

export function within(folder: string, file: string): string | null {
  const relative = path.relative(folder, file);
  return relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
    ? null
    : relative;
}

function isServedFile(
  config: DevEnvironment["config"],
  root: string,
  file: string,
): boolean {
  if (within(root, file) == null) return false;
  try {
    const real = realpathSync.native(file);
    const relative = within(realpathSync.native(root), real);
    return [file, relative == null ? real : path.join(root, relative)].every(
      (name) => isFileLoadingAllowed(config, normalizePath(name)),
    );
  } catch {
    return false;
  }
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
  server.middlewares.use(REALM_PATH, (_, response, next) => {
    void send(response, next, realmRuntime);
  });
  server.middlewares.use(WORKER_PATH, (request, response, next) => {
    const entry = new URL(
      request.url ?? "/",
      "http://localhost",
    ).searchParams.get("entry");
    if (
      entry == null ||
      !isServedFile(server.environments.client.config, root, entry)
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

const SCRIPT_FILE = /\.[cm]?js$/u;

type MetaUses = {
  spans: Array<{ start: number; end: number }>;
  isComputed: boolean;
  names: Set<string>;
};

function isMetaURL(node: unknown): boolean {
  const member = node as {
    type?: string;
    object?: { type?: string };
    property?: { type?: string; name?: string };
  } | null;
  return (
    member?.type === "MemberExpression" &&
    member.object?.type === "MetaProperty" &&
    member.property?.type === "Identifier" &&
    member.property.name === "url"
  );
}

function metaUses(file: string, code: string): MetaUses {
  const uses: MetaUses = { spans: [], isComputed: false, names: new Set() };
  let fixed = 0;
  new Visitor({
    MemberExpression(node) {
      if (isMetaURL(node))
        uses.spans.push({ start: node.start, end: node.end });
    },
    NewExpression(node) {
      const [spec, base] = node.arguments;
      if (
        node.callee.type === "Identifier" &&
        node.callee.name === "URL" &&
        spec?.type === "Literal" &&
        typeof spec.value === "string" &&
        isMetaURL(base)
      )
        fixed++;
    },
    Literal(node) {
      if (typeof node.value === "string") uses.names.add(node.value);
    },
    TemplateElement(node) {
      if (node.value.cooked != null) uses.names.add(node.value.cooked);
    },
  }).visit(parseSync(file, code).program);
  uses.isComputed = uses.spans.length > fixed;
  return uses;
}

function besides(file: string, names: Set<string>): Array<string> {
  const directory = path.dirname(file);
  const found = new Set<string>();
  for (const name of names) {
    if (name.length > 255 || !/^[\w./@-]+\.\w+$/u.test(name)) continue;
    const target = path.resolve(directory, name);
    const relative = path.relative(directory, target);
    if (target === file || relative.startsWith("..")) continue;
    if (existsSync(target) && statSync(target).isFile()) found.add(target);
  }
  return [...found];
}

function relativeImports(file: string, code: string): Array<string> {
  const found: Array<string> = [];
  const add = (source: unknown): void => {
    const spec = source as { type?: string; value?: unknown } | null;
    if (spec?.type !== "Literal" || typeof spec.value !== "string") return;
    const [relative = ""] = spec.value.split(/[?#]/u, 1);
    if (/^\.\.?\//u.test(relative))
      found.push(path.resolve(path.dirname(file), relative));
  };
  new Visitor({
    ImportDeclaration(node) {
      add(node.source);
    },
    ExportAllDeclaration(node) {
      add(node.source);
    },
    ExportNamedDeclaration(node) {
      add(node.source);
    },
    ImportExpression(node) {
      add(node.source);
    },
  }).visit(parseSync(file, code).program);
  return found.filter(
    (target) => existsSync(target) && statSync(target).isFile(),
  );
}

function packageOf(file: string): { root: string; name: string } {
  let directory = path.dirname(file);
  for (;;) {
    const manifest = path.join(directory, "package.json");
    if (existsSync(manifest)) {
      const { name, version = "0" } = JSON.parse(
        readFileSync(manifest, "utf8"),
      ) as { name?: string; version?: string };
      if (name != null) return { root: directory, name: `${name}@${version}` };
    }
    const parent = path.dirname(directory);
    if (parent === directory)
      return { root: path.dirname(file), name: hashOf(path.dirname(file)) };
    directory = parent;
  }
}

async function shipNative(
  config: ResolvedConfig,
  context: WorkerFiles,
  files: Array<string>,
  fileNameOf: (target: string) => string,
): Promise<void> {
  for (const target of files) {
    const fileName = fileNameOf(target);
    if (!SCRIPT_FILE.test(target)) {
      context.assets.set(fileName, readFileSync(target));
      continue;
    }
    const bundle = await bundleWorker(config, target, config.mode);
    context.assets.set(fileName, bundle.code);
    for (const asset of bundle.assets)
      context.assets.set(asset.fileName, asset.source);
    context.workers.add(fileName);
    for (const nested of bundle.workers) context.workers.add(nested);
  }
}

function shipWeb(
  emitter: Emitter,
  files: Array<string>,
  fileNameOf: (target: string) => string,
): Array<string> {
  const references: Array<string> = [];
  const pending = [...files];
  const shipped = new Set<string>();
  while (pending.length > 0) {
    const target = pending.shift() ?? "";
    if (shipped.has(target)) continue;
    shipped.add(target);
    const source = readFileSync(target);
    references.push(
      emitter.emitFile({ type: "asset", fileName: fileNameOf(target), source }),
    );
    if (SCRIPT_FILE.test(target))
      pending.push(...relativeImports(target, source.toString("utf8")));
  }
  return references;
}

export function computedURLs(context: WorkerFiles): Plugin {
  return {
    name: "nativium:computed-urls",
    apply: "build",
    async transform(code, id) {
      const [file = id] = id.split("?", 1);
      if (
        !code.includes("import.meta.url") ||
        !file.includes("/node_modules/") ||
        !path.isAbsolute(file)
      )
        return null;
      const { name, config } = this.environment;
      const isNative = name === "native";
      if (!isNative && config.consumer !== "client") return null;
      const uses = metaUses(file, code);
      const [first, ...rest] = uses.isComputed ? besides(file, uses.names) : [];
      if (first == null) return null;
      const pkg = packageOf(file);
      const directory = isNative
        ? "__nativium/deps"
        : path.posix.join(config.build.assetsDir, "deps");
      const fileNameOf = (target: string): string =>
        path.posix.join(
          directory,
          pkg.name,
          normalizePath(path.relative(pkg.root, target)),
        );
      const own = fileNameOf(file);
      let base = `new URL(${JSON.stringify(path.posix.join(config.base, own))}, location.href).href`;
      if (isNative)
        await shipNative(config, context, [first, ...rest], fileNameOf);
      else {
        const [reference] = shipWeb(this, [first, ...rest], fileNameOf);
        const relative = path.posix.relative(
          path.posix.dirname(fileNameOf(first)),
          own,
        );
        base = `new URL(${JSON.stringify(relative)}, new URL(import.meta.ROLLUP_FILE_URL_${reference}, import.meta.url)).href`;
      }
      const spans = uses.spans.toSorted((a, b) => b.start - a.start);
      let out = code;
      for (const span of spans)
        out = `${out.slice(0, span.start)}${base}${out.slice(span.end)}`;
      return { code: out, map: null };
    },
  };
}
