import type { SourceMap } from "magic-string";
import type { ServerResponse } from "node:http";
import type { Logger, Plugin, UserConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { Features, transform } from "lightningcss";
import MagicString from "magic-string";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  build,
  DevEnvironment,
  normalizePath,
  parseSync,
  searchForWorkspaceRoot,
  transformWithOxc,
  Visitor,
} from "vite";
import { crawlFrameworkPkgs } from "vitefu";
import type { AppConfig } from "./native/config.ts";
import type { Attributes } from "./template.ts";
import type { IntlOptions } from "./vite-intl.ts";
import type { WorkerFiles } from "./vite-workers.ts";
import type { Unsupported } from "./web-support.ts";
import { rewriteBindings } from "./bind.ts";
import { Hub } from "./dev/hub.ts";
import { mirrorLoopback } from "./dev/loopback.ts";
import { CLIENT_PATH, RELEASE_DRIVER } from "./dev/protocol.ts";
import { capabilitiesPlugin } from "./native/capabilities.ts";
import {
  transformSpec,
  VIEW_SUFFIX,
  viewComponent,
} from "./native/generate-js.ts";
import { parseSpec } from "./native/spec.ts";
import {
  ANIMATE_MARKER,
  NO_NATIVE_EFFECT,
  TRANSITION_MARKER,
} from "./special.ts";
import { templateOf } from "./template.ts";
import { INTL_MODULE, intlPolyfills } from "./vite-intl.ts";
import { lazyParts } from "./vite-parts.ts";
import {
  emitWorkers,
  originalMetaURL,
  serveWorkers,
  workerEntryOf,
  workerPlugins,
} from "./vite-workers.ts";
import {
  unsupported,
  UNSUPPORTED_CSS,
  UNSUPPORTED_HTML,
  unsupportedStylesheet,
} from "./web-support.ts";

type Environment = "client" | "native";
export type AppOptions = {
  name?: string;
  id?: string;
  origin?: string;
  icon?: string;
  splash?: { image?: string; background?: string };
};
export type NativeApi = { app: AppOptions; config: AppConfig };
export type KitNative = {
  define: Record<string, string>;
  plugins: Array<Plugin>;
};
type Compiled = {
  code: string;
  meta?: { svelte?: { css?: { code?: string } | null } };
};
type Handler = (this: unknown, ...args: Array<unknown>) => unknown;

const NATIVE = "native";
export const TARGET = "es2024";
const ASYNC_GENERATOR_TARGET = "es2017";
const ASYNC_GENERATOR = /\basync\s*(?:function\s*)?\*/;
const EXT = path.extname(import.meta.filename);
const RENDERER = normalizePath(
  fileURLToPath(new URL(`renderer${EXT}`, import.meta.url)),
);
const DRIVER = normalizePath(
  fileURLToPath(new URL(`dev/driver${EXT}`, import.meta.url)),
);
const DEV_CLIENT = normalizePath(
  fileURLToPath(new URL(`dev/client${EXT}`, import.meta.url)),
);
const REMOTE = normalizePath(
  fileURLToPath(new URL(`dev/remote${EXT}`, import.meta.url)),
);
const GLOBALS = normalizePath(
  fileURLToPath(new URL(`web/globals${EXT}`, import.meta.url)),
);
const DOM = normalizePath(
  fileURLToPath(new URL(`dom/index${EXT}`, import.meta.url)),
);
const ELEMENT_BASE = normalizePath(
  fileURLToPath(new URL(`dom/html-element${EXT}`, import.meta.url)),
);
const PACKAGE_ROOT = normalizePath(
  fileURLToPath(new URL("..", import.meta.url)),
);
const SVELTE_SHIM = normalizePath(
  fileURLToPath(new URL(`kit/svelte${EXT}`, import.meta.url)),
);
const VITE_CLIENT = normalizePath(
  fileURLToPath(new URL(`kit/vite-client${EXT}`, import.meta.url)),
);
const CSS_FILE = /\.(?:css|pcss|postcss|scss|sass|less|styl|stylus)$/;
const INLINE_CSS = /^export default (".*")\s*(?:;\s*)?$/s;
const VIRTUAL_CSS = /import\s+"[^"]+\?svelte&type=style&lang\.css";?/;
const NO_IMPORT =
  "var __sveltenative_import = (id) => Promise.reject(new Error('dynamic import is not supported: ' + id));";
const EACH_IS_ANIMATED = 8;
const SCRIPT = /\.(?:[cm]?[jt]s|svelte)(?:$|\?)/;
const NATIVE_CONDITIONS = [
  "sveltenative",
  "svelte-custom-renderer",
  "browser",
  "svelte",
  "module",
  "import",
  "development|production",
  "default",
];

function swapSheet(sheet: string, remove: string): string {
  return `if (import.meta.hot) { const previous = import.meta.hot.data.sheet; if (previous != null && previous !== ${sheet}) ${remove}(previous); import.meta.hot.data.sheet = ${sheet}; import.meta.hot.prune(() => ${remove}(${sheet})); }`;
}

function lowerCss(code: string, filename: string): string {
  const print = (include: number): string =>
    new TextDecoder().decode(
      transform({
        filename,
        code: new TextEncoder().encode(code),
        include,
        minify: false,
      }).code,
    );
  const lowered = print(Features.Nesting | Features.MediaQueries);
  return lowered === print(0) ? code : lowered;
}

type Span = { start: number; end: number };
type Call = Parameters<
  NonNullable<ConstructorParameters<typeof Visitor>[0]["CallExpression"]>
>[0];
type Callee = Call["callee"];

function isInternal(callee: Callee, name: string): boolean {
  return (
    callee.type === "MemberExpression" &&
    callee.object.type === "Identifier" &&
    callee.object.name === "$" &&
    callee.property.type === "Identifier" &&
    callee.property.name === name
  );
}

function motionCall(code: string, node: Call): string | null {
  const slice = (span: Span): string => code.slice(span.start, span.end);
  const [element, getter] = node.arguments;
  if (
    element == null ||
    getter?.type !== "ArrowFunctionExpression" ||
    !isInternal(node.callee, "attach")
  )
    return null;
  const marker = getter.body;
  if (marker.type !== "CallExpression" || marker.callee.type !== "Identifier")
    return null;
  const args = marker.arguments.map((arg) => slice(arg));
  if (marker.callee.name === TRANSITION_MARKER) {
    const [flags = "0", fn = "null", params = "null"] = args;
    return `$.transition(${flags}, ${slice(element)}, ${fn}, ${params})`;
  }
  if (marker.callee.name !== ANIMATE_MARKER) return null;
  const [fn = "null", params = "null"] = args;
  return `$.animation(${slice(element)}, ${fn}, ${params})`;
}

function injectStyles(code: string): string {
  if (!code.includes("$.append_styles(")) return code;
  return `import { appendStyles as __sn_append_styles } from ${JSON.stringify(RENDERER)};\n${code.replaceAll("$.append_styles(", "__sn_append_styles($.effect, ")}`;
}

function restoreMotion(code: string): string {
  if (!code.includes(TRANSITION_MARKER) && !code.includes(ANIMATE_MARKER))
    return code;
  const edits: Array<Span & { text: string }> = [];
  const eaches: Array<Call> = [];
  new Visitor({
    CallExpression(node) {
      if (isInternal(node.callee, "each")) eaches.push(node);
      const text = motionCall(code, node);
      if (text != null) edits.push({ start: node.start, end: node.end, text });
    },
  }).visit(parseSync("component.js", code).program);
  const flagEdits: Array<Span & { text: string }> = [];
  for (const edit of edits) {
    if (!edit.text.startsWith("$.animation(")) continue;
    const inside = eaches.filter(
      (node) => node.start < edit.start && edit.start < node.end,
    );
    const each = inside.toSorted((a, b) => b.start - a.start)[0];
    const flags = each?.arguments[1];
    if (
      flags?.type !== "Literal" ||
      typeof flags.value !== "number" ||
      flagEdits.some((other) => other.start === flags.start)
    )
      continue;
    flagEdits.push({
      start: flags.start,
      end: flags.end,
      text: String(flags.value | EACH_IS_ANIMATED),
    });
  }
  const ordered = [...edits, ...flagEdits].toSorted(
    (a, b) => b.start - a.start,
  );
  let out = code;
  for (const edit of ordered)
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  return out;
}

function inlineStyles(plugin: Plugin): void {
  const hook = plugin.transform;
  if (
    hook == null ||
    typeof hook === "function" ||
    plugin.name !== "vite-plugin-svelte:compile"
  )
    return;
  const original = hook.handler as Handler;
  const handler: Handler = async function handler(
    this: unknown,
    ...args: Array<unknown>
  ) {
    const result = (await original.apply(this, args)) as
      | Compiled
      | null
      | undefined;
    if (result == null) return result;
    result.code = injectStyles(restoreMotion(result.code));
    const match = VIRTUAL_CSS.exec(result.code);
    if (match == null) return result;
    const css = lowerCss(result.meta?.svelte?.css?.code ?? "", String(args[1]));
    const style = [
      `import { addStyle as __sn_add, removeStyle as __sn_remove } from ${JSON.stringify(RENDERER)};`,
      `const __sn_sheet = __sn_add(${JSON.stringify(css)});`,
      swapSheet("__sn_sheet", "__sn_remove"),
    ].join(" ");
    return {
      ...result,
      code:
        result.code.slice(0, match.index) +
        style +
        result.code.slice(match.index + match[0].length),
    };
  };
  hook.handler = handler as typeof hook.handler;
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

export function scoped(
  plugins: Array<Plugin>,
  environment: Environment | "web",
): Array<Plugin> {
  return plugins.map((plugin) => ({
    ...plugin,
    ...(plugin.configEnvironment != null && {
      configEnvironment: scopedConfigEnvironment(
        plugin.configEnvironment,
        environment,
      ),
    }),
    applyToEnvironment(env): Applies {
      if (!isInScope(environment, env.name, env.config.mode)) return false;
      return plugin.applyToEnvironment?.(env) ?? true;
    },
  }));
}

const WEB_VIEW_TARGET = "chrome66";
const WEB_VIEW_QUERY = "?web-view";

function webViewScripts(): Plugin {
  return {
    name: "sveltenative:web-view-scripts",
    enforce: "pre",
    async load(id) {
      if (!id.endsWith(WEB_VIEW_QUERY)) return null;
      const file = id.slice(0, -WEB_VIEW_QUERY.length);
      const { code } = await transformWithOxc(
        await readFile(file, "utf8"),
        file,
        { target: WEB_VIEW_TARGET, lang: "js" },
      );
      return `export default ${JSON.stringify(code)};`;
    },
  };
}

function hasAsyncGenerator(code: string, id: string): boolean {
  if (!ASYNC_GENERATOR.test(code)) return false;
  let isFound = false;
  const visit = (node: { async: boolean; generator: boolean }): void => {
    if (node.async && node.generator) isFound = true;
  };
  new Visitor({ FunctionDeclaration: visit, FunctionExpression: visit }).visit(
    parseSync(id, code).program,
  );
  return isFound;
}

export function lowerAsyncGenerators(): Plugin {
  return {
    name: "sveltenative:async-generators",
    enforce: "post",
    async transform(code, id) {
      if (!SCRIPT.test(id)) return null;
      const file = `${id.split("?", 1)[0] ?? id}.js`;
      if (!hasAsyncGenerator(code, file)) return null;
      const result = await transformWithOxc(code, file, {
        target: ASYNC_GENERATOR_TARGET,
        lang: "js",
        sourcemap: true,
      });
      return result.map == null
        ? { code: result.code }
        : { code: result.code, map: result.map };
    },
  };
}

function lowerSyntax(): Plugin {
  return {
    name: "sveltenative:lower",
    apply: "serve",
    enforce: "post",
    async transform(code, id) {
      if (!SCRIPT.test(id)) return null;
      const result = await transformWithOxc(
        code,
        `${id.split("?", 1)[0] ?? id}.js`,
        { target: TARGET, lang: "js", sourcemap: true },
      );
      return result.map == null
        ? { code: result.code }
        : { code: result.code, map: result.map };
    },
  };
}

function warnUnsupported(
  context: { warn: (message: string, position?: number) => void },
  found: Array<Unsupported>,
): void {
  for (const { kind, feature, start } of found)
    context.warn(
      (kind === "css" ? UNSUPPORTED_CSS : UNSUPPORTED_HTML).replaceAll(
        "{feature}",
        () => feature,
      ),
      start,
    );
}

function transformSvelte(
  context: { warn: (message: string, position?: number) => void },
  code: string,
  file: string,
): Pick<
  NonNullable<ReturnType<typeof rewriteBindings>>,
  "code" | "map"
> | null {
  const isDependency = file.includes("/node_modules/");
  if (!isDependency) warnUnsupported(context, unsupported(code, file));
  const rewritten = rewriteBindings(code, file);
  if (rewritten == null) return null;
  if (!isDependency)
    for (const feature of rewritten.dropped)
      context.warn(NO_NATIVE_EFFECT.replaceAll("{feature}", () => feature));
  return { code: rewritten.code, map: rewritten.map };
}

function imports(modules: Array<string>): string {
  return modules
    .map((module) => `import ${JSON.stringify(module)};\n`)
    .join("");
}

function prepended(
  code: string,
  id: string,
  modules: Array<string>,
  statements = "",
): { code: string; map: SourceMap } {
  const out = new MagicString(code).prepend(imports(modules) + statements);
  return {
    code: out.toString(),
    map: out.generateMap({ hires: true, source: id }),
  };
}

const RUNTIME_SHIMS: Array<[string, string | RegExp, string]> = [
  [
    "/svelte/src/internal/client/dom/operations.js",
    "current_renderer.createElement(tag)",
    "current_renderer.createElement(tag, namespace)",
  ],
  [
    "/svelte/src/internal/client/dom/template.js",
    "node_name(element) === 'foreignObject'",
    "name === 'foreignObject'",
  ],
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

export function shimRuntime(file: string, code: string): string {
  let out = code;
  for (const [suffix, from, to] of RUNTIME_SHIMS)
    if (file.endsWith(suffix)) out = out.replace(from, () => to);
  return out;
}

function documentAttributes(file: string): string {
  if (!existsSync(file)) return "";
  const { html, body } = templateOf(readFileSync(file, "utf8"));
  const set = (element: string, attributes: Attributes): string =>
    Object.keys(attributes).length === 0
      ? ""
      : `for (const [name, value] of Object.entries(${JSON.stringify(attributes)})) ${element}.setAttribute(name, value);\n`;
  const statements =
    set("__sveltenative_html", html) + set("__sveltenative_body", body);
  return statements === ""
    ? ""
    : `import { html as __sveltenative_html, body as __sveltenative_body } from ${JSON.stringify(RENDERER)};\n${statements}`;
}

function nativeSource(entry: string): Plugin {
  let entryFile = "";
  let page = "";
  let isBuild = false;
  let hasDriver = false;
  return {
    name: "sveltenative:native-source",
    enforce: "pre",
    configResolved(config) {
      entryFile = normalizePath(path.join(config.root, entry));
      page = path.join(config.root, "index.html");
      isBuild = config.command === "build";
      hasDriver = isBuild && Reflect.get(globalThis, RELEASE_DRIVER) === true;
    },
    transform(code, id) {
      const file = id.split("?", 1)[0] ?? id;
      if (file.endsWith(".svelte")) return transformSvelte(this, code, file);
      const shimmed = shimRuntime(file, code);
      if (shimmed !== code) return { code: shimmed, map: null };
      if (hasDriver && id === `\0${entry}`)
        return prepended(code, id, [REMOTE]);
      if (file === entryFile) {
        if (existsSync(page)) this.addWatchFile(page);
        return prepended(
          code,
          id,
          [
            ELEMENT_BASE,
            ...(isBuild ? [GLOBALS] : []),
            ...(hasDriver ? [REMOTE] : []),
            INTL_MODULE,
            DOM,
          ],
          documentAttributes(page),
        );
      }
      return null;
    },
  };
}

function nativeSpecs(): Plugin {
  let isTest = false;
  let isDev = true;
  return {
    name: "sveltenative:native-specs",
    enforce: "pre",
    config(_, env) {
      isTest = env.mode === "test";
      isDev = env.command === "serve" || isTest || env.mode === "development";
    },
    async resolveId(id, importer, options) {
      if (!id.endsWith(`.native.ts${VIEW_SUFFIX}`)) return null;
      const resolved = await this.resolve(
        id.slice(0, -VIEW_SUFFIX.length),
        importer,
        { ...options, skipSelf: true },
      );
      return resolved == null
        ? null
        : `${resolved.id.split("?", 1)[0] ?? ""}${VIEW_SUFFIX}`;
    },
    load(id) {
      if (!id.endsWith(`.native.ts${VIEW_SUFFIX}`)) return null;
      const file = id.slice(0, -VIEW_SUFFIX.length);
      this.addWatchFile(file);
      const spec = parseSpec(file, readFileSync(file, "utf8"));
      if (spec?.view == null) throw new Error(`${file} defines no view`);
      return viewComponent(spec);
    },
    transform(code, id) {
      const file = id.split("?", 1)[0] ?? id;
      if (!file.endsWith(".native.ts")) return null;
      const spec = parseSpec(file, code);
      if (spec == null) return null;
      for (const { source } of spec.externals)
        this.addWatchFile(
          path.resolve(
            path.dirname(file),
            source.endsWith(".ts") ? source : `${source}.ts`,
          ),
        );
      const isWeb = this.environment.name !== NATIVE && !isTest;
      return {
        code: transformSpec(code, spec, isWeb ? "web" : "native", isDev),
        map: null,
      };
    },
  };
}

function nativeModules(): Plugin {
  return {
    name: "sveltenative:native-modules",
    enforce: "pre",
    async resolveId(id, importer, options) {
      if (
        id === "svelte" &&
        importer != null &&
        importer.split("?", 1)[0] !== SVELTE_SHIM &&
        !importer.includes("/node_modules/svelte/")
      )
        return this.resolve(SVELTE_SHIM, importer, {
          ...options,
          skipSelf: true,
        });
      if (id === "@sveltenative/core/internal/renderer")
        return this.resolve(RENDERER, importer, { ...options, skipSelf: true });
      if (
        (id === "svelte" || id.startsWith("svelte/")) &&
        importer?.startsWith(PACKAGE_ROOT) === true
      )
        return this.resolve(
          id,
          path.join(this.environment.config.root, "package.json"),
          { ...options, skipSelf: true },
        );
      if (
        importer == null ||
        !CSS_FILE.test(id) ||
        id.includes("?") ||
        importer.includes("?")
      )
        return null;
      const resolved = await this.resolve(id, importer, {
        ...options,
        skipSelf: true,
      });
      if (resolved == null) return null;
      return `\0sveltenative-css:${resolved.id}.js`;
    },
    load(id) {
      if (id.endsWith("/vite/dist/client/client.mjs")) {
        const defines = Object.entries(this.environment.config.define ?? {})
          .filter(([key]) => !key.startsWith("import.meta.env."))
          .map(([key, value]) => `${JSON.stringify(key)}: ${String(value)}`);
        return `Object.assign(globalThis, { ${defines.join(", ")} });\nexport * from ${JSON.stringify(VITE_CLIENT)};`;
      }
      if (!id.startsWith("\0sveltenative-css:")) return null;
      const file = id.slice("\0sveltenative-css:".length, -".js".length);
      return [
        `import css from ${JSON.stringify(`${file}?inline`)};`,
        `import { addStyle, removeStyle } from ${JSON.stringify(RENDERER)};`,
        "const sheet = addStyle(css);",
        "if (import.meta.hot) import.meta.hot.accept();",
        swapSheet("sheet", "removeStyle"),
      ].join("\n");
    },
  };
}

const UI_ALIASES = new Map([
  ["bits-ui", "@sveltenative/ui/internal/bits"],
  ["vaul-svelte", "@sveltenative/ui/internal/vaul"],
]);

function uiAliases(): Plugin {
  let uiRoot: string | null = null;
  let manifest = "";
  return {
    name: "sveltenative:ui",
    enforce: "pre",
    configResolved(config) {
      manifest = path.join(config.root, "package.json");
      try {
        uiRoot = normalizePath(
          path.join(
            path.dirname(
              createRequire(manifest).resolve("@sveltenative/ui/package.json"),
            ),
            "src",
          ),
        );
      } catch {
        uiRoot = null;
      }
    },
    async resolveId(id, importer, options) {
      const target = UI_ALIASES.get(id);
      if (
        target == null ||
        uiRoot == null ||
        importer == null ||
        importer.includes("/node_modules/") ||
        importer.startsWith(uiRoot)
      )
        return null;
      return this.resolve(target, manifest, { ...options, skipSelf: true });
    },
  };
}

function inlineCss(): Plugin {
  return {
    name: "sveltenative:inline-css",
    enforce: "post",
    transform(code, id) {
      const [file = id, query = ""] = id.split("?", 2);
      if (!CSS_FILE.test(file) || !query.split("&").includes("inline"))
        return null;
      const match = INLINE_CSS.exec(code);
      if (match?.[1] == null) return null;
      const source = JSON.parse(match[1]) as string;
      if (!file.includes("/node_modules/"))
        warnUnsupported(this, unsupportedStylesheet(source));
      const css = lowerCss(source, file);
      return { code: `export default ${JSON.stringify(css)};`, map: null };
    },
  };
}

function withoutDynamicImports(code: string): string {
  const starts: Array<number> = [];
  new Visitor({
    ImportExpression(node) {
      starts.push(node.start);
    },
  }).visit(parseSync("client.js", code).program);
  const descending = starts.toSorted((a, b) => b - a);
  let out = code;
  for (const start of descending)
    out = `${out.slice(0, start)}__sveltenative_import${out.slice(start + "import".length)}`;
  return out;
}

async function buildDevClient(): Promise<string> {
  const output = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [lowerAsyncGenerators()],
    build: {
      write: false,
      target: TARGET,
      minify: false,
      rolldownOptions: {
        input: DEV_CLIENT,
        output: { format: "iife", codeSplitting: false },
      },
    },
  });
  const result = Array.isArray(output) ? output[0] : output;
  if (result == null || !("output" in result))
    throw new Error("the dev client did not build");
  return `"use strict";\n${NO_IMPORT}\n${withoutDynamicImports(result.output[0].code)}`;
}

export function cached<T>(load: () => Promise<T>): () => Promise<T> {
  let value: Promise<T> | null = null;
  return async () => {
    value ??= load();
    try {
      return await value;
    } catch (error) {
      value = null;
      throw error;
    }
  };
}

const devClient = cached(buildDevClient);

async function serveDevClient(
  response: ServerResponse,
  next: (error: unknown) => void,
): Promise<void> {
  try {
    const code = await devClient();
    response.setHeader("content-type", "text/javascript");
    response.end(code);
  } catch (error) {
    next(error);
  }
}

const UNBUNDLED = ["svelte", "@sveltejs/kit", "@sveltenative/core"];

const ABSENT_CSSSTYLE = "\0sveltenative:absent-cssstyle";

function isSvelteLibrary(json: Record<string, unknown>): boolean {
  return (
    json.svelte != null ||
    JSON.stringify(json.exports ?? null).includes('"svelte"')
  );
}

function doesDependOnSvelte(json: Record<string, unknown>): boolean {
  const { dependencies, peerDependencies } = json as {
    dependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
  };
  return dependencies?.svelte != null || peerDependencies?.svelte != null;
}

async function nativeOptimizeDeps(
  config: UserConfig,
): Promise<{ include: Array<string>; exclude: Array<string> }> {
  const { optimizeDeps } = await crawlFrameworkPkgs({
    root: config.root ?? process.cwd(),
    isBuild: false,
    viteUserConfig: config,
    isFrameworkPkgByJson: isSvelteLibrary,
    isSemiFrameworkPkgByJson: doesDependOnSvelte,
  });
  const excluded = new Set(optimizeDeps.exclude);
  return {
    include: optimizeDeps.include.filter((chain) =>
      chain
        .split(">")
        .slice(0, -1)
        .every((name) => excluded.has(name.trim())),
    ),
    exclude: [...UNBUNDLED, ...excluded],
  };
}

function native(
  entry: string,
  kit: KitNative | null,
  api: NativeApi,
  workers: WorkerFiles,
  detected: () => ReadonlySet<string>,
): Plugin {
  let logger: Logger | null = null;
  const project = { root: "" };
  const hub = new Hub(
    () => ({
      channel: "start",
      entry,
      root: project.root,
      driver: path.posix.join("/@fs", DRIVER),
      globals: path.posix.join("/@fs", GLOBALS),
    }),
    () => {
      if (logger == null) throw new Error("the dev server has not started");
      return logger;
    },
    detected,
  );
  return {
    name: "sveltenative:native",
    api,
    async config(userConfig, env) {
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
        optimizeDeps: { rolldownOptions: { plugins: [originalMetaURL] } },
        builder: {
          async buildApp(builder) {
            const names = kit == null ? ["client", NATIVE] : [];
            for (const name of names) {
              const environment = builder.environments[name];
              if (environment != null) await builder.build(environment);
            }
          },
        },
        environments: {
          ...(kit == null && { client: { build: { outDir: "dist/web" } } }),
          [NATIVE]: {
            consumer: kit == null ? "server" : "client",
            resolve: {
              conditions: NATIVE_CONDITIONS,
              ...(kit == null && { noExternal: true }),
            },
            optimizeDeps:
              env.command === "serve"
                ? {
                    ...(await nativeOptimizeDeps(userConfig)),
                    noDiscovery: false,
                    entries: [
                      normalizePath(
                        path.join(userConfig.root ?? process.cwd(), entry),
                      ),
                      GLOBALS,
                      DRIVER,
                      ELEMENT_BASE,
                      DOM,
                    ],
                    rolldownOptions: {
                      plugins: [
                        {
                          name: "sveltenative:without-cssstyle",
                          resolveId: (id) =>
                            id === "cssstyle" ? ABSENT_CSSSTYLE : null,
                          load: (id) =>
                            id === ABSENT_CSSSTYLE
                              ? "module.exports = {};"
                              : null,
                        },
                        originalMetaURL,
                        {
                          name: "sveltenative:runtime-shims",
                          transform: (code, id) => {
                            const shimmed = shimRuntime(id, code);
                            return shimmed === code ? null : shimmed;
                          },
                        },
                      ],
                    },
                  }
                : { noDiscovery: true, include: [] },
            define: {
              ...kit?.define,
              "process.env.NODE_ENV": JSON.stringify(
                env.command === "build" ? "production" : "development",
              ),
            },
            dev: {
              moduleRunnerTransform: true,
              createEnvironment: (name, config) =>
                new DevEnvironment(name, config, {
                  hot: true,
                  transport: hub.channel,
                }),
            },
            build: {
              outDir: "dist/native",
              target: TARGET,
              emptyOutDir: true,
              minify: true,
              sourcemap: true,
              ...(workerEntry != null && { emptyOutDir: false }),
              rolldownOptions: {
                input: workerEntry ?? entry.replace(/^\//, ""),
                checks: { toleratedTransform: false },
                onLog(level, log, handler) {
                  if (log.code === "EVAL" && log.id?.includes("@acemir/cssom"))
                    return;
                  handler(level, log);
                },
                output: {
                  format: "iife",
                  strict: true,
                  entryFileNames: workerEntry == null ? "main.js" : "worker.js",
                  codeSplitting: false,
                  keepNames: true,
                },
              },
            },
          },
        },
      };
    },
    buildApp: {
      order: "post",
      async handler(builder) {
        const environment = builder.environments[NATIVE];
        if (kit != null && environment != null)
          await builder.build(environment);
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
      logger = server.config.logger;
      project.root = normalizePath(server.config.root);
      workers.serve = serveWorkers(
        server,
        searchForWorkspaceRoot(server.config.root),
      );
      if (server.httpServer != null) hub.attach(server.httpServer);
      mirrorLoopback(server);
      server.middlewares.use(CLIENT_PATH, (_, response, next) => {
        void serveDevClient(response, next);
      });
    },
  };
}

export function nativePlugins({
  entry,
  web,
  svelteOptions = {},
  kit = null,
  ui = true,
  intl = {},
  app = {},
  config = {},
}: {
  entry: string;
  web: Array<Plugin>;
  svelteOptions?: Parameters<typeof svelte>[0];
  kit?: KitNative | null;
  ui?: boolean;
  intl?: IntlOptions;
  app?: AppOptions;
  config?: AppConfig;
}): Array<Plugin> {
  let isServe = false;
  const api: NativeApi = { app, config };
  const capabilities = capabilitiesPlugin(config.capabilities);
  const workers: WorkerFiles = {
    assets: new Map(),
    workers: new Set(),
    serve: (file) => file,
  };
  const nativeSvelte = svelte({
    ...svelteOptions,
    compilerOptions: {
      ...svelteOptions.compilerOptions,
      experimental: { customRenderer: "@sveltenative/core/internal/renderer" },
    },
    dynamicCompileOptions: ({ code }) => ({
      generate: "client",
      hmr: isServe,
      ...(/<svelte:options\s[^>]*\bcustomElement\b/.test(code) && {
        customElement: true,
      }),
    }),
  });
  for (const plugin of nativeSvelte) inlineStyles(plugin);
  return [
    {
      name: "sveltenative:command",
      config(_, env) {
        isServe = env.command === "serve" && env.mode !== "test";
      },
    },
    webViewScripts(),
    nativeSpecs(),
    ...web,
    ...scoped(
      [
        ...(ui ? [uiAliases()] : []),
        intlPolyfills(intl, TARGET),
        lazyParts(TARGET, [lowerAsyncGenerators()]),
        nativeModules(),
        nativeSource(entry),
        ...nativeSvelte,
        ...workerPlugins(workers),
        inlineCss(),
        lowerAsyncGenerators(),
        lowerSyntax(),
        capabilities.plugin,
      ],
      NATIVE,
    ),
    ...(kit?.plugins ?? []),
    native(entry, kit, api, workers, capabilities.detected),
  ];
}
