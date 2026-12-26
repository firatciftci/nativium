import type { Integration } from "@nativium/vite/integration";
import type { Plugin, ResolvedConfig } from "vite";
import {
  optimizerPlugin,
  previewOrigin,
  restrict,
  scoped,
} from "@nativium/vite/integration";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizePath, parseSync } from "vite";
import type { Manifest } from "./start.ts";

type Route = {
  id: string;
  parentId?: string;
  path?: string;
  index?: boolean;
  caseSensitive?: boolean;
  file: string;
};
type Context = {
  rootDirectory: string;
  reactRouterConfig: {
    appDirectory: string;
    basename: string;
    ssr: boolean;
    future: Record<string, unknown>;
    routes: Record<string, Route>;
  };
};

const MAIN = "react-router";
const ENTRY = "virtual:nativium/react-router-entry";
const RESOLVED_ENTRY = `\0${ENTRY}`;
const EXT = path.extname(import.meta.filename);
const START = normalizePath(
  fileURLToPath(new URL(`start${EXT}`, import.meta.url)),
);
const WEB_ONLY = new Set([
  MAIN,
  "react-router:validate-plugin-order",
  "react-router:warn-on-client-source-maps",
  "react-router-server-change-trigger-client-hmr",
  "react-router-build-end",
]);
const RUNTIME = /[/\\]react-router[/\\]dist[/\\].*\.js$/;
const SCRIPTS = "isHydrated || isRSCRouterContext ? null";
const SCROLL_SCRIPT =
  "if (!remixContext || remixContext.isSpaMode) return null;";

function nativeRuntime(code: string): string | null {
  const rewritten = code
    .replace(SCRIPTS, "true ? null")
    .replace(SCROLL_SCRIPT, "return null;");
  return rewritten === code ? null : rewritten;
}

function exportsOf(file: string): Set<string> {
  const { module } = parseSync(file, readFileSync(file, "utf8"));
  const names = new Set<string>();
  for (const statement of module.staticExports)
    for (const entry of statement.entries)
      names.add(
        entry.exportName.kind === "Default"
          ? "default"
          : (entry.exportName.name ?? ""),
      );
  return names;
}

function contextOf(config: ResolvedConfig | null): Context {
  const context =
    config == null
      ? null
      : (Reflect.get(config, "__reactRouterPluginContext") as
          | Context
          | undefined);
  if (context == null)
    throw new Error("the React Router plugin hasn't been paired yet");
  return context;
}

function manifestOf(
  context: Context,
  root: string,
): { manifest: Manifest; files: Record<string, string>; pages: Array<string> } {
  const { appDirectory, routes } = context.reactRouterConfig;
  const files: Record<string, string> = {};
  const pages: Array<string> = [];
  const manifest: Manifest = {
    entry: { module: "", imports: [] },
    url: "",
    version: "",
    routes: {},
  };
  for (const route of Object.values(routes)) {
    const file = normalizePath(path.resolve(appDirectory, route.file));
    const module = `/${normalizePath(path.relative(root, file))}`;
    const names = exportsOf(file);
    files[module] = file;
    if (names.has("default")) pages.push(route.id);
    manifest.routes[route.id] = {
      id: route.id,
      ...(route.parentId != null && { parentId: route.parentId }),
      ...(route.path != null && { path: route.path }),
      ...(route.index != null && { index: route.index }),
      ...(route.caseSensitive != null && {
        caseSensitive: route.caseSensitive,
      }),
      module,
      hasAction: names.has("action"),
      hasLoader: names.has("loader"),
      hasClientAction: names.has("clientAction"),
      hasClientLoader: names.has("clientLoader"),
      hasClientMiddleware: names.has("clientMiddleware"),
      hasErrorBoundary: names.has("ErrorBoundary"),
      clientActionModule: undefined,
      clientLoaderModule: undefined,
      clientMiddlewareModule: undefined,
      hydrateFallbackModule: undefined,
    };
  }
  return { manifest, files, pages };
}

function entryPlugin(): Plugin {
  let config: ResolvedConfig | null = null;
  return {
    name: "nativium:react-router-entry",
    configResolved(resolved) {
      config = resolved;
    },
    resolveId(id) {
      return id === ENTRY ? RESOLVED_ENTRY : null;
    },
    transform(code, id) {
      if (!RUNTIME.test(id.split("?", 1)[0] ?? "")) return null;
      const rewritten = nativeRuntime(code);
      return rewritten == null ? null : { code: rewritten, map: null };
    },
    load(id) {
      if (id !== RESOLVED_ENTRY || config == null) return null;
      const context = contextOf(config);
      const { manifest, files, pages } = manifestOf(context, config.root);
      for (const file of Object.values(files)) this.addWatchFile(file);
      const { basename, ssr, future } = context.reactRouterConfig;
      const modules = Object.entries(files)
        .map(
          ([module, file]) =>
            `${JSON.stringify(module)}: () => import(${JSON.stringify(file)})`,
        )
        .join(", ");
      return [
        ...(config.command === "build"
          ? []
          : [
              'import "/@vite/client";',
              'import "virtual:react-router/inject-hmr-runtime";',
            ]),
        `import { startReactRouter } from ${JSON.stringify(START)};`,
        `void startReactRouter({ ${modules} }, ${JSON.stringify({ manifest, pages, basename, ssr, future })});`,
      ].join("\n");
    },
  };
}

function settings(): Plugin {
  return {
    name: "nativium:react-router",
    enforce: "pre",
    config(_, { mode }) {
      if (mode === "test") return null;
      return {
        environments: {
          native: { build: { rolldownOptions: { input: ENTRY } } },
        },
      };
    },
    configEnvironment(name, options) {
      if (name !== "native") return;
      options.optimizeDeps ??= {};
      options.optimizeDeps.rolldownOptions ??= {};
      const plugins = options.optimizeDeps.rolldownOptions.plugins;
      options.optimizeDeps.rolldownOptions.plugins = [
        ...(Array.isArray(plugins) ? plugins : [plugins]),
        optimizerPlugin(import.meta.filename, {
          name: "nativium:react-router-runtime",
          transform(code, id) {
            if (!RUNTIME.test(id)) return null;
            return nativeRuntime(code);
          },
        }),
      ];
    },
  };
}

export function integration(): Array<Integration> {
  return [
    {
      name: "@nativium/react-router",
      framework: "React Router",
      plugin: 'reactRouter() from "@react-router/dev/vite"',
      pairs: "react-router:virtual-modules",
      plugins: [settings(), ...scoped([entryPlugin()], "native")],
      prerender: previewOrigin,
      base: (config) => contextOf(config).reactRouterConfig.basename,
      pair(group) {
        restrict(
          group.filter((plugin) => WEB_ONLY.has(plugin.name)),
          "web",
        );
      },
    },
  ];
}
