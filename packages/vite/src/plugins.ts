import type {
  AppConfig,
  AppOptions,
  SpecPackage,
} from "@nativium/core/internal/build";
import type { SourceMap } from "magic-string";
import type { Plugin, ResolvedConfig, ViteDevServer } from "vite";
import {
  CSS_TARGET,
  LICENSES,
  modulePath,
  packageOf,
  RELEASE_DRIVER,
  RELEASE_PLATFORM,
  SOURCE_ROOT,
  specModule,
  specOutput,
  TARGET,
  transformSpec,
  versionProblem,
} from "@nativium/core/internal/build";
import MagicString from "magic-string";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import {
  isCSSRequest,
  normalizePath,
  searchForWorkspaceRoot,
  transformWithOxc,
} from "vite";
import type { IntlOptions } from "./intl.ts";
import type { Unsupported } from "./web-support.ts";
import type { WorkerFiles } from "./workers.ts";
import { baseFiles } from "./base-files.ts";
import { capabilitiesPlugin } from "./capabilities.ts";
import { CHUNK_FILES, nativeChunks } from "./chunks.ts";
import {
  documentSource,
  headScripts,
  headStyles,
  ignoredViewport,
  startedModules,
  withEnv,
} from "./document-markup.ts";
import { integrate, own } from "./integrations.ts";
import { INTL_MODULE, intlPolyfills } from "./intl.ts";
import {
  documentHeaders,
  documentPolicy,
  isCrossOriginIsolated,
  reportingEndpoints,
  responseHeaders,
  securityPolicies,
} from "./isolation.ts";
import { optimizerPlugin } from "./optimizer.ts";
import { lazyParts } from "./parts.ts";
import { pinnedPackages } from "./pinned.ts";
import { buildNative, topLevelAwait } from "./top-level-await.ts";
import {
  CUSTOM_MEDIA,
  UNSUPPORTED_CSS,
  UNSUPPORTED_CUSTOM_MEDIA,
  UNSUPPORTED_HTML,
  unsupportedStylesheet,
} from "./web-support.ts";
import {
  computedURLs,
  emitWorkers,
  originalMetaURL,
  serveWorkers,
  workerEntryOf,
  workerPlugins,
} from "./workers.ts";

type Environment = "client" | "native";
export type NativeApi = { app: AppOptions; config: AppConfig };
type Source = { entry: string; addressOf: (config: ResolvedConfig) => string };

export const NATIVE = "native";
const RENDERER = modulePath("renderer");
export const DRIVER = modulePath("dev/driver");
const REMOTE = modulePath("dev/remote");
export const GLOBALS = modulePath("web/globals");
const ISOLATION = modulePath("web/isolation");
const UNDECLARED_ISOLATION = "const IS_DECLARED = false;";
const POLICIES = modulePath("dom/csp");
const UNDECLARED_POLICIES =
  "const DECLARED_POLICIES = [] as Array<DeclaredPolicy>;";
const UNDECLARED_RESPONSE_POLICIES =
  "const RESPONSE_POLICIES = [] as Array<DeclaredPolicy>;";
const ASSUMED_ENTRY_NONCE = "const HAS_ENTRY_NONCE = true as boolean;";
const REPORTING = modulePath("web/crash-reporting");
const UNDECLARED_ENDPOINTS = 'const REPORTING_ENDPOINTS = "";';
const UNDECLARED_DOCUMENT_POLICY = 'const DOCUMENT_POLICY = "";';
const DOM = modulePath("dom/index");
const NAVIGATION = modulePath("dom/navigation");
const STYLESHEET = modulePath("dom/stylesheet");
const IMPORTED_STYLES = modulePath("dom/imported-styles");
const SHEET_HREF = "__NATIVIUM_SHEET_HREF__";
const HEAD_STYLE = /[?&]nativium-head-style=(\d+)&inline&lang\.css$/;
const EXTERNAL_URL = /^(?:[a-z][\w+.-]*:|\/\/|#)/i;
const ELEMENT_BASE = modulePath("dom/html-element");
const VITE_CLIENT = modulePath("dev/vite-client");
const PACKAGE_ROOT = path.posix.dirname(SOURCE_ROOT);
const TYPESCRIPT = /\.[cm]?tsx?$/;
const CSS_FILE = /\.(?:css|pcss|postcss|scss|sass|less|styl|stylus)$/;
const CSS_MODIFIERS = new Set(["inline", "raw", "url", "direct"]);
const CSS_AS_FILE = /[?&](?:raw|url)(?![\w-])/;
const BARE = /^(?![./\0]|[a-z][\w+.-]*:)/i;

function isSheet(id: string): boolean {
  const [file = id, query] = id.split("?", 2);
  if (query == null) return CSS_FILE.test(file);
  const params = query.split("&");
  return (
    CSS_FILE.test(params.at(-1) ?? "") &&
    params.every((param) => !CSS_MODIFIERS.has(param))
  );
}
const BASE_MODULE = "virtual:nativium/base";
const DOCUMENT_MODULE = "virtual:nativium/document";
const PREAMBLE_MODULE = "virtual:nativium/preamble";
const PREAMBLE_PART = `${PREAMBLE_MODULE}-`;
const SERVED = "\0nativium-served:";
const SHEET_MODULE = "\0nativium-css:";
const NATIVE_CONDITIONS = [
  "nativium",
  "browser",
  "module",
  "import",
  "development|production",
  "default",
];

const CSS_OPAQUE = [
  String.raw`/\*[\s\S]*?(?:\*/|$)`,
  String.raw`\\[\s\S]`,
  String.raw`"[^"\\\n]*(?:\\[\s\S][^"\\\n]*)*"?`,
  String.raw`'[^'\\\n]*(?:\\[\s\S][^'\\\n]*)*'?`,
  String.raw`(?<![\w-])url\(\s*(?!["'\s])[^\\)]*(?:\\[\s\S][^\\)]*)*\)?`,
].join("|");
const CSS_TOKEN = new RegExp(CSS_OPAQUE, "gi");
const CSS_PRELUDE = new RegExp(
  String.raw`${CSS_OPAQUE}|@(?:media|import)(?![\w-])(?:${CSS_OPAQUE}|[^{};"'\\])*`,
  "gi",
);
const PLATFORM_MEDIA = new RegExp(
  String.raw`${CSS_OPAQUE}|\(\s*--(\w+)\s*\)`,
  "gi",
);

export function withoutComments(css: string): string {
  return css.replaceAll(CSS_TOKEN, (token) =>
    token.startsWith("/*") && !token.startsWith("/*!") ? "/**/" : token,
  );
}

export function nativeSheet(
  css: string,
  id: string,
  isBuilt: boolean,
): { code: string; meta: { nativium: { sheet: string } } } {
  const compiled = withPlatformMedia(css, true);
  const sheet = isBuilt ? withoutComments(compiled) : compiled;
  const source = JSON.stringify(sheet);
  const styles = JSON.stringify(IMPORTED_STYLES);
  const key = JSON.stringify(id);
  return {
    code: isBuilt
      ? `import { addBuiltStyle as __sn_style } from ${styles}; __sn_style(${source}, ${JSON.stringify(SHEET_HREF)});`
      : `import { removeStyle as __sn_remove, updateStyle as __sn_update } from ${styles}; __sn_update(${key}, ${source}); if (import.meta.hot) import.meta.hot.prune(() => __sn_remove(${key}));`,
    meta: { nativium: { sheet } },
  };
}

function ownMeta(
  meta: Record<string, unknown> | undefined,
  key: "checked" | "sheet",
): string | null {
  const own: unknown = meta?.nativium;
  if (typeof own !== "object" || own == null) return null;
  const value: unknown = Reflect.get(own, key);
  return typeof value === "string" ? value : null;
}

type Applies = ReturnType<NonNullable<Plugin["applyToEnvironment"]>>;
type ConfigEnvironment = Extract<
  NonNullable<Plugin["configEnvironment"]>,
  (...args: Array<never>) => unknown
>;

function isInScope(
  environment: Environment | "web",
  name: string,
  mode: string,
): boolean {
  if (mode === "test") return environment === NATIVE;
  return environment === "web" ? name !== NATIVE : name === environment;
}

function scopedConfigEnvironment(
  hook: NonNullable<Plugin["configEnvironment"]>,
  environment: Environment | "web",
): NonNullable<Plugin["configEnvironment"]> {
  const handler: ConfigEnvironment =
    typeof hook === "function" ? hook : hook.handler;
  const wrapped: ConfigEnvironment = function (
    this,
    name,
    config,
    env,
  ): ReturnType<ConfigEnvironment> {
    if (!isInScope(environment, name, env.mode)) return null;
    return handler.call(this, name, config, env);
  };
  return typeof hook === "function" ? wrapped : { ...hook, handler: wrapped };
}

function scopedHooks(
  plugin: Plugin,
  environment: Environment | "web",
): Pick<Plugin, "applyToEnvironment" | "configEnvironment"> {
  const applies = plugin.applyToEnvironment;
  return {
    ...(plugin.configEnvironment != null && {
      configEnvironment: scopedConfigEnvironment(
        plugin.configEnvironment,
        environment,
      ),
    }),
    applyToEnvironment(env): Applies {
      if (!isInScope(environment, env.name, env.config.mode)) return false;
      return applies?.(env) ?? true;
    },
  };
}

export function scoped(
  plugins: Array<Plugin>,
  environment: Environment | "web",
): Array<Plugin> {
  return plugins.map((plugin) => ({
    ...plugin,
    ...scopedHooks(plugin, environment),
  }));
}

export function restrict(
  plugins: Array<Plugin>,
  environment: Environment | "web",
): void {
  for (const plugin of plugins)
    Object.assign(plugin, scopedHooks(plugin, environment));
}

const WEB_VIEW_TARGET = "chrome66";
const FRAME_RELAY = `${SOURCE_ROOT}dom/frame-relay.js`;

function webViewScripts(): Plugin {
  return {
    name: "nativium:web-view-scripts",
    enforce: "pre",
    async load(id) {
      if (id !== `${FRAME_RELAY}?web-view`) return null;
      const { code } = await transformWithOxc(
        await readFile(FRAME_RELAY, "utf8"),
        FRAME_RELAY,
        { target: WEB_VIEW_TARGET, lang: "js" },
      );
      return `export default ${JSON.stringify(code)};`;
    },
  };
}

function lowerSyntax(): Plugin {
  let isStripped = false;
  return {
    name: "nativium:lower",
    apply: "serve",
    enforce: "post",
    configResolved(config) {
      isStripped = config.oxc === false;
    },
    async transform(code, id) {
      const file = id.split("?", 1)[0] ?? id;
      const result = await transformWithOxc(code, `${file}.js`, {
        target: TARGET,
        lang:
          isStripped && TYPESCRIPT.test(file)
            ? file.endsWith("x")
              ? "tsx"
              : "ts"
            : "js",
        sourcemap: true,
      });
      return result.map == null
        ? { code: result.code }
        : { code: result.code, map: result.map };
    },
  };
}

export function httpServerOf(
  server: ViteDevServer,
): ViteDevServer["httpServer"] | null {
  const { ws } = server.config.server;
  return server.httpServer ?? (ws === false ? null : (ws?.server ?? null));
}

export function serverOrigin(server: ViteDevServer): string | null {
  const local = server.resolvedUrls?.local[0];
  if (local != null) return local;
  const address = httpServerOf(server)?.address();
  return typeof address === "object" && address != null
    ? `http://localhost:${address.port}/`
    : null;
}

function servedModules(): Plugin {
  let server: ViteDevServer | null = null;
  return {
    name: "nativium:served",
    apply: "serve",
    enforce: "post",
    configureServer(dev) {
      server = dev;
    },
    resolveId: {
      order: "post",
      handler(id) {
        if (server == null || !id.startsWith("/") || id.startsWith("//"))
          return null;
        const file = path.join(server.config.root, id.split("?", 1)[0] ?? id);
        return existsSync(file) ? null : `${SERVED}${id}`;
      },
    },
    async load(id) {
      if (!id.startsWith(SERVED)) return null;
      const url = id.slice(SERVED.length);
      const origin = server == null ? null : serverOrigin(server);
      const response =
        origin == null ? null : await fetch(new URL(url, origin));
      if (response?.ok !== true)
        throw new Error(`the dev server does not serve ${url}`);
      return response.text();
    },
  };
}

export function warnUnsupported(
  context: { warn: (message: string, position?: number) => void },
  found: Array<Unsupported>,
): void {
  for (const { kind, feature, start } of found)
    context.warn(
      feature === CUSTOM_MEDIA
        ? UNSUPPORTED_CUSTOM_MEDIA
        : (kind === "css" ? UNSUPPORTED_CSS : UNSUPPORTED_HTML).replaceAll(
            "{feature}",
            () => feature,
          ),
      start,
    );
}

function imports(modules: Array<string>): string {
  return modules
    .map((module) => `import ${JSON.stringify(module)};\n`)
    .join("");
}

function wrapped(
  code: string,
  id: string,
  { before, after = "" }: { before: string; after?: string },
): { code: string; map: SourceMap } {
  const out = new MagicString(code).prepend(before).append(after);
  return {
    code: out.toString(),
    map: out.generateMap({ hires: true, source: id }),
  };
}

const RUNTIME_SHIMS: Array<[string, string | RegExp, string]> = [
  [
    "/entities/dist/decode.js",
    "const htmlDecode = /* #__PURE__ */ initDecodeData(htmlDecodeData);",
    `let htmlDecode, htmlKeys, htmlBuckets, htmlSlotMidOff, htmlLengthBits, htmlMiddles, htmlSlotValue, htmlValues;
function loadHtmlDecode() {
  if (htmlDecode !== undefined) return;
  htmlDecode = initDecodeData(htmlDecodeData);
  ({ keys: htmlKeys, buckets: htmlBuckets, slotMidOff: htmlSlotMidOff, lengthBits: htmlLengthBits, middles: htmlMiddles, slotValue: htmlSlotValue, values: htmlValues } = htmlDecode);
}`,
  ],
  [
    "/entities/dist/decode.js",
    "function decodeHtmlText(input, mode) {",
    "function decodeHtmlText(input, mode) {\n    loadHtmlDecode();",
  ],
  [
    "/entities/dist/decode.js",
    "nameBuffer = new Uint8Array(32);",
    "nameBuffer = (loadHtmlDecode(), new Uint8Array(32));",
  ],
  [
    "/entities/dist/decode.js",
    /^const html(?:Keys|Buckets|SlotMidOff|LengthBits|Middles|SlotValue|Values) = .*$/gm,
    "",
  ],
];

function pageEntries(root: string): Array<{ file: string; hasNonce: boolean }> {
  const page = path.join(root, "index.html");
  if (!existsSync(page)) return [];
  return startedModules(readFileSync(page, "utf8"))
    .filter(({ source }) => !URL.canParse(source) && !source.startsWith("//"))
    .map(({ source, hasNonce }) => ({
      file: path.posix.join("/", source.split(/[?#]/, 1)[0] ?? ""),
      hasNonce,
    }))
    .filter(({ file }) => existsSync(path.join(root, file)));
}

function hasEntryNonce(
  { command, root, html }: ResolvedConfig,
  entryFile: string,
): boolean {
  if (html?.cspNonce != null || !existsSync(path.join(root, "index.html")))
    return true;
  return (
    command === "serve" &&
    pageEntries(root).some(
      ({ file, hasNonce }) =>
        hasNonce && normalizePath(path.join(root, file)) === entryFile,
    )
  );
}

export function shimRuntime(file: string, code: string): string {
  let out = code;
  for (const [suffix, from, to] of RUNTIME_SHIMS)
    if (file.endsWith(suffix)) out = out.replace(from, () => to);
  return out;
}

function nativeSource(source: Source): Array<Plugin> {
  let entryFile = "";
  let resolved: ResolvedConfig | null = null;
  let page = "";
  let root = "";
  let publicDir = "";
  let env: Record<string, unknown> = {};
  let isBuild = false;
  let isTest = false;
  let hasDriver = false;
  let isIsolated = false;
  let endpoints = "";
  let policy = "";
  let hasNonce = true;
  let server: ViteDevServer | null = null;
  const preamble: Array<string> = [];
  let policies: Record<
    "document" | "response",
    ReturnType<typeof securityPolicies>
  > = { document: [], response: [] };
  return [
    {
      name: "nativium:native-source",
      enforce: "pre",
      configureServer(dev) {
        server = dev;
      },
      configResolved(config) {
        isIsolated = isCrossOriginIsolated(documentHeaders(config));
        endpoints = reportingEndpoints(documentHeaders(config));
        policy = documentPolicy(documentHeaders(config));
        policies = {
          document: securityPolicies(documentHeaders(config)),
          response: securityPolicies(responseHeaders(config)),
        };
        entryFile = normalizePath(path.join(config.root, source.entry));
        hasNonce = hasEntryNonce(config, entryFile);
        resolved = config;
        page = path.join(config.root, "index.html");
        root = config.root;
        publicDir = config.publicDir;
        env = config.env;
        isBuild = config.command === "build";
        isTest = config.mode === "test";
        hasDriver = isBuild && Reflect.get(globalThis, RELEASE_DRIVER) === true;
      },
      resolveId: (id) =>
        id === BASE_MODULE ||
        id === DOCUMENT_MODULE ||
        id.startsWith(PREAMBLE_MODULE)
          ? `\0${id}`
          : null,
      async load(id) {
        if (id.startsWith(`\0${PREAMBLE_PART}`))
          return preamble[Number(id.slice(PREAMBLE_PART.length + 1))];
        if (id === `\0${PREAMBLE_MODULE}`) {
          if (server == null || !existsSync(page)) return "";
          this.addWatchFile(page);
          preamble.splice(
            0,
            preamble.length,
            ...headScripts(
              await server.transformIndexHtml("/", readFileSync(page, "utf8")),
            ),
          );
          return imports(
            preamble.map((_, index) => `${PREAMBLE_PART}${index}`),
          );
        }
        const style = HEAD_STYLE.exec(id);
        if (style?.[1] != null)
          return headStyles(withEnv(readFileSync(page, "utf8"), env))[
            Number(style[1])
          ];
        if (id === `\0${BASE_MODULE}`) {
          const address = resolved == null ? "/" : source.addressOf(resolved);
          return address === "/"
            ? ""
            : `import { openAt } from ${JSON.stringify(NAVIGATION)};\nopenAt(${JSON.stringify(address)});`;
        }
        if (id !== `\0${DOCUMENT_MODULE}`) return null;
        if (!existsSync(page)) return "";
        this.addWatchFile(page);
        return documentSource(withEnv(readFileSync(page, "utf8"), env), {
          renderer: RENDERER,
          stylesheet: STYLESHEET,
          linked: (href) => {
            if (EXTERNAL_URL.test(href.trim())) return null;
            const { pathname } = new URL(href.trim(), "file:///");
            const file = path.join(root, decodeURI(pathname));
            if (
              !existsSync(file) ||
              (publicDir !== "" && existsSync(path.join(publicDir, pathname)))
            )
              return null;
            return `${normalizePath(file)}?inline`;
          },
          styled: (index) =>
            `${normalizePath(page)}?nativium-head-style=${index}&inline&lang.css`,
        });
      },
      transform(code, id) {
        const file = id.split("?", 1)[0] ?? id;
        const shimmed = shimRuntime(file, code);
        if (shimmed !== code) return { code: shimmed, map: null };
        if (isIsolated && file === ISOLATION)
          return {
            code: code.replace(
              UNDECLARED_ISOLATION,
              "const IS_DECLARED = true;",
            ),
            map: null,
          };
        if (file === REPORTING && (endpoints !== "" || policy !== ""))
          return {
            code: code
              .replace(
                UNDECLARED_ENDPOINTS,
                () =>
                  `const REPORTING_ENDPOINTS = ${JSON.stringify(endpoints)};`,
              )
              .replace(
                UNDECLARED_DOCUMENT_POLICY,
                () => `const DOCUMENT_POLICY = ${JSON.stringify(policy)};`,
              ),
            map: null,
          };
        if (file === POLICIES)
          return {
            code: code
              .replace(
                UNDECLARED_POLICIES,
                () =>
                  `const DECLARED_POLICIES = ${JSON.stringify(policies.document)} as Array<DeclaredPolicy>;`,
              )
              .replace(
                UNDECLARED_RESPONSE_POLICIES,
                () =>
                  `const RESPONSE_POLICIES = ${JSON.stringify(policies.response)} as Array<DeclaredPolicy>;`,
              )
              .replace(
                ASSUMED_ENTRY_NONCE,
                () => `const HAS_ENTRY_NONCE = ${hasNonce} as boolean;`,
              ),
            map: null,
          };
        return null;
      },
    },
    {
      name: "nativium:native-entry",
      enforce: "post",
      transform(code, id) {
        if (
          isTest ||
          (id.split("?", 1)[0] !== entryFile && id !== `\0${source.entry}`)
        )
          return null;
        const modules = [
          ELEMENT_BASE,
          ...(isBuild ? [GLOBALS] : []),
          ...(hasDriver ? [REMOTE] : []),
          INTL_MODULE,
          DOM,
          BASE_MODULE,
          DOCUMENT_MODULE,
          ...(isBuild ? [] : [PREAMBLE_MODULE]),
        ];
        return wrapped(code, id, {
          before: imports(modules),
          after: `\nimport { settle as __nativium_settle } from ${JSON.stringify(DOM)};\n__nativium_settle();\n`,
        });
      },
    },
  ];
}

const optimizedSpecs = optimizerPlugin(import.meta.filename, {
  name: "nativium:optimized-specs",
  transform: async (code, id) => {
    const module = specModule(id, code);
    return module == null
      ? null
      : specOutput(module, transformSpec(module.code, module.spec, "native"));
  },
});

function nativeSpecs(): Plugin {
  const packages = new Map<string, SpecPackage>();
  let isTest = false;
  let isDev = true;
  return {
    name: "nativium:native-specs",
    enforce: "pre",
    config(_, env) {
      isTest = env.mode === "test";
      isDev = env.command === "serve" || isTest || env.mode === "development";
    },
    async transform(code, id) {
      const module = specModule(id, code);
      if (module == null) return null;
      const { file, spec } = module;
      for (const { source } of spec.externals)
        this.addWatchFile(
          path.resolve(
            path.dirname(file),
            source.endsWith(".ts") ? source : `${source}.ts`,
          ),
        );
      const isWeb = this.environment.name !== NATIVE && !isTest;
      if (!isWeb) {
        const owner = packageOf(file);
        const first = packages.get(owner.name);
        if (
          first != null &&
          first.directory !== owner.directory &&
          first.version !== owner.version
        )
          this.error(versionProblem(first, owner));
        packages.set(owner.name, owner);
      }
      return {
        code: await specOutput(
          module,
          transformSpec(module.code, spec, isWeb ? "web" : "native", isDev),
        ),
        map: null,
      };
    },
  };
}

function nativeModules(): Plugin {
  return {
    name: "nativium:native-modules",
    enforce: "pre",
    resolveId: {
      order: "pre",
      async handler(id, importer, options) {
        if (
          importer == null ||
          this.environment.config.command !== "build" ||
          (!isSheet(id) && (id.includes("?") || !BARE.test(id)))
        )
          return null;
        const resolved = await this.resolve(id, importer, {
          ...options,
          skipSelf: true,
        });
        if (resolved == null || !isSheet(resolved.id)) return null;
        const [file = resolved.id] = resolved.id.split("?", 1);
        return `${SHEET_MODULE}${encodeURIComponent(resolved.id)}/${path.posix.basename(file)}.js`;
      },
    },
    async load(id) {
      if (id.endsWith("/vite/dist/client/client.mjs")) {
        const defines = Object.entries(this.environment.config.define ?? {})
          .filter(([key]) => !key.startsWith("import.meta.env."))
          .map(([key, value]) => `[${JSON.stringify(key)}, ${String(value)}]`);
        return [
          `for (const [key, value] of [${defines.join(", ")}]) {`,
          '  const segments = key.split(".");',
          "  let target = globalThis;",
          "  for (const segment of segments.slice(0, -1)) target = target[segment] || (target[segment] = {});",
          "  target[segments[segments.length - 1]] = value;",
          "}",
          `export * from ${JSON.stringify(VITE_CLIENT)};`,
        ].join("\n");
      }
      if (!id.startsWith(SHEET_MODULE)) return null;
      const file = decodeURIComponent(
        id.slice(SHEET_MODULE.length, id.lastIndexOf("/")),
      );
      const { code, meta } = await this.load({ id: file });
      const css = ownMeta(meta, "sheet");
      if (css == null) this.error(`${file} did not load as CSS`);
      const sheet = nativeSheet(css, file, true);
      return { ...sheet, code: `${sheet.code}\n${code ?? ""}` };
    },
    renderChunk(code, chunk) {
      if (!code.includes(SHEET_HREF)) return null;
      const { base, build } = this.environment.config;
      const fileName = path.posix.join(
        build.assetsDir,
        `${path.posix.basename(chunk.fileName, ".js")}.css`,
      );
      const sheets: Array<string> = [];
      for (const id of chunk.moduleIds) {
        const sheet = ownMeta(this.getModuleInfo(id)?.meta, "sheet");
        if (sheet != null) sheets.push(sheet);
      }
      this.emitFile({ type: "asset", fileName, source: sheets.join("\n") });
      return {
        code: code.replaceAll(SHEET_HREF, () => `${base}${fileName}`),
        map: null,
      };
    },
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        const injected = chunk.moduleIds.find((id) => isSheet(id));
        if (injected != null)
          this.error(
            `${chunk.fileName} would inject ${injected} with a <style> element before the native document exists`,
          );
      }
    },
  };
}

function compiledCss(): Plugin {
  return {
    name: "nativium:compiled-css",
    transform(css, id) {
      if (!isCSSRequest(id) || CSS_AS_FILE.test(id)) return null;
      if (!id.includes("/node_modules/")) {
        const checked = ownMeta(this.getModuleInfo(id)?.meta, "checked") ?? "";
        const reported = new Set(
          unsupportedStylesheet(checked).map(({ feature }) => feature),
        );
        warnUnsupported(
          this,
          unsupportedStylesheet(css).filter(
            ({ feature }) => !reported.has(feature),
          ),
        );
      }
      const isBuilt = this.environment.config.command === "build";
      const sheet = isBuilt ? withoutComments(css) : css;
      return {
        code: sheet,
        map: null,
        ...(isSheet(id) && { meta: { nativium: { sheet } } }),
      };
    },
  };
}

function testedCss(): Plugin {
  return {
    name: "nativium:tested-css",
    enforce: "post",
    transform(code, id) {
      const { command, consumer } = this.environment.config;
      if (command === "build" || consumer === "client" || !isSheet(id))
        return null;
      const css = ownMeta(this.getModuleInfo(id)?.meta, "sheet");
      if (css == null) return null;
      return {
        code: `${nativeSheet(css, id, false).code}\n${code}`,
        map: null,
      };
    },
  };
}

const ABSENT_CSSSTYLE = "\0nativium:absent-cssstyle";

type BuildHook =
  | ((this: unknown, ...args: Array<unknown>) => unknown)
  | { handler: (this: unknown, ...args: Array<unknown>) => unknown };
type BuildHooks = { buildStart?: BuildHook; buildEnd?: BuildHook };

const sharedBuilds = new WeakSet<object>();

function callHook(
  hook: BuildHook,
  self: unknown,
  args: Array<unknown>,
): unknown {
  return typeof hook === "function"
    ? hook.apply(self, args)
    : hook.handler.apply(self, args);
}

function shareBuilds(option: unknown): void {
  if (Array.isArray(option)) {
    for (const item of option) shareBuilds(item);
    return;
  }
  if (
    option == null ||
    typeof option !== "object" ||
    sharedBuilds.has(option) ||
    !("buildEnd" in option)
  )
    return;
  sharedBuilds.add(option);
  const plugin = option as BuildHooks;
  const { buildStart: start, buildEnd: end } = plugin;
  let running = 0;
  plugin.buildStart = function buildStart(...args) {
    running += 1;
    return start == null ? undefined : callHook(start, this, args);
  };
  plugin.buildEnd = function buildEnd(...args) {
    running -= 1;
    return end == null || running > 0 ? undefined : callHook(end, this, args);
  };
}

export const WEB_OUT_DIR = "dist/web";
export const NATIVE_OUT_DIR = "dist/native";
export const ENGINE_MODULES = [
  ...[
    GLOBALS,
    DRIVER,
    ELEMENT_BASE,
    DOM,
    IMPORTED_STYLES,
    VITE_CLIENT,
    modulePath("integration"),
  ].map((file) => path.posix.join("/@fs", file)),
  INTL_MODULE,
];

const DEFAULT_ENTRY = "/src/main.ts";

function native(source: Source, api: NativeApi, workers: WorkerFiles): Plugin {
  let unused: Array<string> = [];
  return {
    name: "nativium:native",
    api,
    config(userConfig, env) {
      if (env.mode === "test") {
        const conditions = NATIVE_CONDITIONS.filter(
          (condition) => condition !== "browser",
        );
        return {
          resolve: { conditions },
          ssr: { resolve: { conditions: [...conditions, "node"] } },
        };
      }
      const workerEntry = workerEntryOf(userConfig);
      const framework = userConfig.environments?.[NATIVE];
      const input = framework?.build?.rolldownOptions?.input;
      if (typeof input === "string") source.entry = input;
      else if (source.entry === "") {
        const [entry = DEFAULT_ENTRY, ...others] = pageEntries(
          path.resolve(userConfig.root ?? process.cwd()),
        ).map(({ file }) => file);
        source.entry = entry;
        unused = others;
      }
      const isBuildsWeb = userConfig.builder?.buildApp == null;
      const browser = userConfig.optimizeDeps;
      shareBuilds(browser?.rolldownOptions?.plugins);
      return {
        server: {
          fs: {
            allow: [
              searchForWorkspaceRoot(
                path.resolve(userConfig.root ?? process.cwd()),
              ),
              PACKAGE_ROOT,
            ],
          },
        },
        optimizeDeps: {
          rolldownOptions: { plugins: [originalMetaURL, optimizedSpecs] },
        },
        ...(userConfig.worker?.format == null && { worker: { format: "es" } }),
        ...(userConfig.build?.license == null && {
          build: { license: { fileName: LICENSES } },
        }),
        ...(isBuildsWeb && {
          builder: {
            async buildApp(builder) {
              const { client } = builder.environments;
              if (client != null) await builder.build(client);
            },
          },
        }),
        environments: {
          ...(isBuildsWeb && { client: { build: { outDir: WEB_OUT_DIR } } }),
          [NATIVE]: {
            consumer: "client",
            resolve: { conditions: NATIVE_CONDITIONS },
            optimizeDeps:
              env.command === "serve"
                ? {
                    ...browser,
                    exclude: [...(browser?.exclude ?? []), "@nativium/core"],
                    entries: [
                      normalizePath(
                        path.join(
                          userConfig.root ?? process.cwd(),
                          source.entry,
                        ),
                      ),
                      GLOBALS,
                      DRIVER,
                      ELEMENT_BASE,
                      DOM,
                    ],
                    rolldownOptions: {
                      ...browser?.rolldownOptions,
                      plugins: [
                        browser?.rolldownOptions?.plugins,
                        optimizerPlugin(import.meta.filename, {
                          name: "nativium:without-cssstyle",
                          resolveId: (id) =>
                            id === "cssstyle" ? ABSENT_CSSSTYLE : null,
                          load: (id) =>
                            id === ABSENT_CSSSTYLE
                              ? "module.exports = {};"
                              : null,
                        }),
                        originalMetaURL,
                        optimizedSpecs,
                        optimizerPlugin(import.meta.filename, {
                          name: "nativium:runtime-shims",
                          transform: (code, id) => {
                            const shimmed = shimRuntime(id, code);
                            return shimmed === code ? null : shimmed;
                          },
                        }),
                      ],
                    },
                  }
                : { noDiscovery: true, include: [] },
            define: {
              "process.env.NODE_ENV": JSON.stringify(
                env.command === "build" ? "production" : "development",
              ),
            },
            dev: { moduleRunnerTransform: true },
            build: {
              outDir: NATIVE_OUT_DIR,
              target: TARGET,
              cssTarget: CSS_TARGET,
              emptyOutDir: true,
              minify: true,
              cssMinify: false,
              sourcemap: true,
              ...(workerEntry == null
                ? { license: { fileName: LICENSES } }
                : { emptyOutDir: false, license: false }),
              rolldownOptions: {
                input: workerEntry ?? source.entry.replace(/^\//, ""),
                checks: { toleratedTransform: false },
                transform: {
                  define: {
                    "import.meta.url": "globalThis.location.href",
                    "import.meta.resolve": "undefined",
                  },
                },
                onLog(level, log, handler) {
                  if (log.code === "EVAL" && log.id?.includes("@acemir/cssom"))
                    return;
                  handler(level, log);
                },
                output:
                  workerEntry == null
                    ? {
                        format: "cjs",
                        exports: "named",
                        strict: true,
                        entryFileNames: "main.js",
                        chunkFileNames: CHUNK_FILES,
                        keepNames: true,
                      }
                    : {
                        format: "iife",
                        strict: true,
                        entryFileNames: "worker.js",
                        codeSplitting: false,
                        keepNames: true,
                      },
              },
            },
          },
        },
      };
    },
    configResolved(config) {
      if (unused.length > 0)
        config.logger.warn(
          `index.html starts more than one module, and a native app starts only the first, ${source.entry}. Import ${unused.join(", ")} from it, or set entry in the nativium() options.`,
        );
      const page = path.join(config.root, "index.html");
      const ignored = existsSync(page)
        ? ignoredViewport(readFileSync(page, "utf8"))
        : [];
      if (ignored.length > 0)
        config.logger.warn(
          `The native app ignores ${ignored.join(" and ")} in index.html's viewport meta tag and lays the page out at the width of its view, while a browser follows the tag. Set width=device-width and initial-scale=1 to get the same layout in both.`,
        );
    },
    buildApp: {
      order: "post",
      async handler(builder) {
        const environment = builder.environments[NATIVE];
        if (environment != null && !environment.isBuilt)
          await buildNative(builder, environment);
      },
    },
    buildStart() {
      if (this.environment.name !== NATIVE) return;
      workers.assets.clear();
      workers.workers.clear();
    },
    async generateBundle() {
      if (this.environment.name === NATIVE) await emitWorkers(this, workers);
    },
    configureServer(server) {
      workers.serve = serveWorkers(
        server,
        searchForWorkspaceRoot(server.config.root),
      );
    },
  };
}

const RUNTIME_PLATFORM = 'globalThis[Symbol.for("nativium.platform")]';

function platformDefines(
  platform: string,
  native: string,
): Record<string, string> {
  return {
    "import.meta.env.NATIVIUM_PLATFORM": platform,
    "import.meta.env.NATIVIUM_NATIVE": native,
  };
}

function platformEnv(): Plugin {
  return {
    name: "nativium:platform-env",
    config: () => ({
      define: platformDefines(
        `(${RUNTIME_PLATFORM} ?? "web")`,
        `(${RUNTIME_PLATFORM} != null)`,
      ),
    }),
    configEnvironment(name, _, env) {
      if (env.mode === "test") return null;
      if (name !== NATIVE) return { define: platformDefines('"web"', "false") };
      const platform = Reflect.get(globalThis, RELEASE_PLATFORM) as unknown;
      return env.command === "build" &&
        (platform === "ios" || platform === "android")
        ? { define: platformDefines(JSON.stringify(platform), "true") }
        : null;
    },
  };
}

const ALWAYS = "(width >= 0)";
const NEVER = "(width < 0)";
const NATIVE_MEDIA = new Map([
  ["ios", "(-nativium-platform: ios)"],
  ["android", "(-nativium-platform: android)"],
  ["native", ALWAYS],
  ["web", NEVER],
]);
const WEB_MEDIA = new Map([
  ["ios", NEVER],
  ["android", NEVER],
  ["native", NEVER],
  ["web", ALWAYS],
]);

export function withPlatformMedia(code: string, isNative: boolean): string {
  const media = isNative ? NATIVE_MEDIA : WEB_MEDIA;
  return code.replaceAll(CSS_PRELUDE, (token) =>
    token.startsWith("@")
      ? token.replaceAll(PLATFORM_MEDIA, (part, name?: string) =>
          name == null ? part : (media.get(name) ?? part),
        )
      : token,
  );
}

function platformCss(): Plugin {
  let mode = "";
  return {
    name: "nativium:platform-media",
    configResolved(config) {
      mode = config.mode;
    },
    transform(code, id) {
      if (!isCSSRequest(id)) return null;
      const isNative = isInScope(NATIVE, this.environment.name, mode);
      const compiled = withPlatformMedia(code, isNative);
      return compiled === code ? null : { code: compiled, map: null };
    },
  };
}

export type NativiumOptions = AppConfig & {
  entry?: string;
  intl?: IntlOptions;
  app?: AppOptions;
};

export async function transformPlugins(
  { entry = "", intl = {}, app = {}, ...config }: NativiumOptions = {},
  server:
    | ((source: Source, detected: () => ReadonlySet<string>) => Plugin)
    | null = null,
): Promise<Array<Plugin>> {
  const { plugins: integrations, addressOf } = await integrate(process.cwd());
  const source: Source = { entry, addressOf };
  const capabilities = capabilitiesPlugin({ app, config });
  const workers: WorkerFiles = {
    assets: new Map(),
    workers: new Set(),
    canReachRuntime: false,
    serve: (file) => file,
  };
  return own([
    pinnedPackages(),
    platformEnv(),
    platformCss(),
    ...integrations,
    webViewScripts(),
    nativeSpecs(),
    computedURLs(workers),
    ...scoped(
      [
        intlPolyfills(intl, TARGET),
        lazyParts(TARGET),
        nativeModules(),
        ...nativeSource(source),
        ...workerPlugins(workers),
        compiledCss(),
        testedCss(),
        lowerSyntax(),
        servedModules(),
        topLevelAwait(),
        nativeChunks(),
        capabilities.plugin,
        baseFiles(),
      ],
      NATIVE,
    ),
    native(source, { app, config }, workers),
    ...(server == null ? [] : [server(source, capabilities.detected)]),
  ]);
}
