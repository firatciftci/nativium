import type { Integration, Origin } from "@nativium/vite/integration";
import type { Connect, Plugin, ResolvedConfig, UserConfig } from "vite";
import { RELEASE_DRIVER } from "@nativium/core/internal/build";
import {
  NATIVE,
  nativeAsClient,
  previewOrigin,
  restrict,
  scoped,
} from "@nativium/vite/integration";
import process from "node:process";
import { hasNextImport } from "./externals.ts";
import { hasNextErrors, withNextErrors } from "./navigation-errors.ts";
import { documentWarning, failurePage, withRoot } from "./pages.ts";

const CLIENT = "client";
const ENTRY = "virtual:nativium/next-entry";
const APP = "virtual:nativium/next-app";
const SETUP = "virtual:nativium/next-setup";
const REFRESH = "virtual:nativium/next-refresh";
const DATA = "virtual:nativium/next-data";
const PAGES = "virtual:nativium/next-pages";
const ROOT = "virtual:nativium/next-root";
const APP_ENTRY = "virtual:vinext-app-browser-entry";
const PAGES_ENTRY = "virtual:vinext-client-entry";
const BASE = 'process.env.__NEXT_ROUTER_BASEPATH ?? ""';
const RUNNING_SERVER = Symbol.for("vinext.socketErrorBackstop.runningServer");
const BUILD_LIFECYCLE = "__vinextBuildLifecycle";
const WEB_ONLY = new Set([
  "rsc:virtual:vite-rsc/assets-manifest",
  "rsc:virtual:vite-rsc/track-bundles",
  "vinext:cloudflare-build",
  "vinext:inline-css-manifest",
  "vinext:next-client-runtime-manifests",
  "vinext:pages-client-assets",
  "vinext:precompress",
]);
const NAVIGATION =
  /\/vinext\/dist\/shims\/navigation(-errors|\.react-server)?\.js(?:\?|$)/;
const PUBLIC_MODULES: Record<string, string> = {
  "client/app-dir/link": "next/link",
  "client/components/navigation": "next/navigation",
  "client/legacy/image": "next/legacy/image",
  "client/link": "next/link",
  "client/router": "next/router",
  "client/script": "next/script",
  "server/request/cookies": "next/headers",
  "server/request/headers": "next/headers",
  "server/web/spec-extension/request": "next/server",
  "server/web/spec-extension/response": "next/server",
  "server/web/spec-extension/revalidate": "next/cache",
  "shared/lib/app-dynamic": "next/dynamic",
  "shared/lib/dynamic": "next/dynamic",
  "shared/lib/head": "next/head",
  "shared/lib/image-external": "next/image",
};
const PAGES_PACKAGES = [
  "next/dynamic",
  "next/head",
  "next/image",
  "next/link",
  "next/router",
  "next/script",
  "react-dom/client",
];
const INTERNAL_PATH = /^next\/dist\/(.+?)(?:\.js)?$/;
const PACKAGE = /^(?!next(?:\/|$))[\w@]/;
const OWN_NAME = new Set(["vinext:rsc-client-reference-loaders"]);

type Routers = { hasApp: boolean; hasPages: boolean };

function routersOf(input: unknown): Routers {
  const entries = new Set(
    typeof input === "object" && input != null ? Object.values(input) : [input],
  );
  return { hasApp: entries.has(APP_ENTRY), hasPages: entries.has(PAGES_ENTRY) };
}

function firstAddress({ base, define }: ResolvedConfig): Array<string> {
  const isSlashed =
    define?.["process.env.__VINEXT_TRAILING_SLASH"] === JSON.stringify("true");
  return base === "/" || isSlashed
    ? []
    : [
        `if (location.pathname === ${JSON.stringify(base)})`,
        `  history.replaceState(history.state, "", ${JSON.stringify(base.slice(0, -1))} + location.search + location.hash);`,
      ];
}

function modulesOf(
  config: ResolvedConfig,
  { hasApp, hasPages }: Routers,
): Record<string, Array<string>> {
  const { root } = config;
  const isBuild = config.command === "build";
  const trusted = isBuild ? "isSecureContext" : "true";
  const address = firstAddress(config);
  const app = [
    ...(isBuild
      ? [`import "${DATA}";`]
      : ['import "/@vite/client";', `import "${REFRESH}";`]),
    `import "${SETUP}";`,
    `import "${APP_ENTRY}";`,
  ];
  return {
    [ENTRY]: hasPages
      ? [
          ...(isBuild ? [] : ['import "/@vite/client";']),
          'import { start } from "@nativium/next/start";',
          ...address,
          "void start({",
          `  base: ${BASE},`,
          `  pages: () => import("${PAGES}"),`,
          `  app: ${hasApp ? `() => import("${APP}")` : "null"},`,
          `  failure: ${JSON.stringify(failurePage(root))},`,
          `  isTrusted: ${trusted},`,
          "});",
        ]
      : app,
    [APP]: app,
    [SETUP]: [
      'import { showServedPages } from "@nativium/next/start";',
      ...address,
      `showServedPages(${trusted}, ${BASE});`,
      "globalThis.__webpack_chunk_load__ = async () => {};",
      'document.documentElement.id = "__next_error__";',
    ],
    [REFRESH]: [
      'import { injectIntoGlobalHook } from "/@react-refresh";',
      "injectIntoGlobalHook(window);",
      "window.$RefreshReg$ = () => {};",
      "window.$RefreshSig$ = () => (type) => type;",
      "window.__vite_plugin_react_preamble_installed__ = true;",
    ],
    [DATA]: [
      'import { serverData } from "@nativium/core/integration";',
      'import { appRouterInstance } from "vinext/shims/app-router-navigation";',
      'import { pageOf, pagesOf } from "@nativium/next/start";',
      "serverData({",
      '  match: (_, headers) => headers.get("rsc") === "1",',
      '  types: ["text/x-component"],',
      "  headers: /^x-(?:nextjs|vinext)-/iu,",
      `  page: (url) => pageOf(url, ${BASE}),`,
      `  pages: () => pagesOf(${BASE}),`,
      "  pageData: ({ pathname }) => pathname,",
      "  refresh: () => appRouterInstance.refresh(),",
      "});",
    ],
    [PAGES]: [
      `import "${PAGES_ENTRY}";`,
      'export { createElement } from "react";',
      'export { default as router, wrapWithRouterContext } from "next/router";',
    ],
    [ROOT]: [
      'import { createRoot } from "react-dom/client";',
      "export function hydrateRoot(container, children, options) {",
      "  const root = createRoot(container, options);",
      "  root.render(children);",
      "  return root;",
      "}",
    ],
  };
}

function entryPlugin(): Plugin {
  let root = "";
  let routers: Routers = { hasApp: true, hasPages: false };
  let modules: Record<string, Array<string>> = {};
  return {
    name: "nativium:next-entry",
    configResolved(config) {
      ({ root } = config);
      routers = routersOf(
        config.environments[CLIENT]?.build.rolldownOptions.input,
      );
      modules = modulesOf(config, routers);
    },
    buildStart() {
      const warning = routers.hasPages ? documentWarning(root) : null;
      if (warning != null) this.warn(warning);
    },
    resolveId(id) {
      return modules[id] == null ? null : `\0${id}`;
    },
    load(id) {
      return id.startsWith("\0")
        ? (modules[id.slice(1)]?.join("\n") ?? null)
        : null;
    },
    transform(code, id) {
      if (id !== `\0${PAGES_ENTRY}`) return null;
      const changed = withRoot(code, ROOT);
      if (changed == null)
        this.error(
          "vinext's Pages Router entry no longer calls hydrateRoot(), so the app would open on an empty page. Use the vinext version that @nativium/next lists in its peer dependencies.",
        );
      return { code: changed, map: null };
    },
  };
}

function settings(): Plugin {
  return {
    name: "nativium:next",
    enforce: "pre",
    config(config, { mode }) {
      if (mode === "test") return null;
      const { hasApp, hasPages } = routersOf(
        config.environments?.[CLIENT]?.build?.rolldownOptions?.input,
      );
      return {
        ...(hasPages && !hasApp && { builder: { buildApp: async () => {} } }),
        environments: {
          [NATIVE]: { build: { rolldownOptions: { input: ENTRY } } },
        },
      };
    },
  };
}

function lifecycle(): Plugin {
  return {
    name: "nativium:next-lifecycle",
    apply: "build",
    config: {
      order: "pre",
      handler: () =>
        Reflect.has(globalThis, RELEASE_DRIVER)
          ? Object.fromEntries([[BUILD_LIFECYCLE, {}]])
          : null,
    },
  };
}

function ownChunks(): Plugin {
  return {
    name: "nativium:next-chunks",
    configEnvironment(_, { build }) {
      const output = build?.rolldownOptions?.output;
      if (output != null && !Array.isArray(output)) delete output.codeSplitting;
    },
  };
}

function nextErrors(): Plugin {
  return {
    name: "nativium:next-errors",
    transform: {
      filter: { id: NAVIGATION },
      handler(code, id) {
        const isServer = this.environment.config.consumer === "server";
        const isErrors = NAVIGATION.exec(id)?.[1] === "-errors";
        const changed = isErrors ? withNextErrors(code, isServer) : null;
        if (changed == null && (isErrors || !hasNextErrors(code)))
          this.error(
            "vinext's redirect() and notFound() no longer look as they did, so packages that check for Next.js's errors would take a redirect for a failure. Use the vinext version that @nativium/next lists in its peer dependencies.",
          );
        return changed == null ? null : { code: changed, map: null };
      },
    },
  };
}

function publicModules(): Plugin {
  const paths = Object.keys(PUBLIC_MODULES).flatMap((id) => [
    `next/dist/${id}`,
    `next/dist/${id}.js`,
  ]);
  return {
    name: "nativium:next-public-modules",
    enforce: "pre",
    configEnvironment: () => ({ optimizeDeps: { exclude: paths } }),
    resolveId: {
      filter: { id: INTERNAL_PATH },
      async handler(id, importer, options) {
        const target = PUBLIC_MODULES[INTERNAL_PATH.exec(id)?.[1] ?? ""];
        return target == null
          ? null
          : this.resolve(target, importer, { ...options, skipSelf: true });
      },
    },
  };
}

function bundledPackages(): Plugin {
  const known = new Map<string, Promise<boolean>>();
  return {
    name: "nativium:next-bundled-packages",
    apply: "build",
    applyToEnvironment: ({ config }) => config.consumer === "server",
    resolveId: {
      order: "pre",
      filter: { id: PACKAGE },
      async handler(id, importer) {
        if (importer == null || importer.includes("/node_modules/"))
          return null;
        const fileOf = async (
          name: string,
          from?: string,
        ): Promise<string | null> => {
          const target = await this.resolve(name, from, { skipSelf: true });
          return target?.external === false
            ? target.id.replace(/[?#].*$/, "")
            : null;
        };
        const chosen = await this.resolve(id, importer, { skipSelf: true });
        if (chosen == null || chosen.external === false) return chosen;
        const entry = await fileOf(id);
        if (entry == null) return chosen;
        const answer = known.get(entry) ?? hasNextImport(entry, fileOf);
        known.set(entry, answer);
        return (await answer) ? entry : chosen;
      },
    },
  };
}

function withSlash(base: string): Connect.NextHandleFunction {
  const bare = base.replace(/\/$/, "");
  return (request, _, next) => {
    const { url = "" } = request;
    if (bare !== "" && (url === bare || url.startsWith(`${bare}?`)))
      request.url = base + url.slice(bare.length);
    next();
  };
}

function baseFiles(base: string): Connect.NextHandleFunction {
  const bare = base.replace(/\/$/, "");
  return (request, _, next) => {
    const { url = "" } = request;
    if (/^[^?]*\/_next\/static\//.test(url)) request.url = bare + url;
    next();
  };
}

async function previewServer(app: { root: string }): Promise<Origin> {
  Reflect.set(process, RUNNING_SERVER, true);
  const { url, close } = await previewOrigin(app);
  return {
    url,
    close: async () => {
      Reflect.deleteProperty(process, RUNNING_SERVER);
      await close();
    },
  };
}

function baseAddress(): Plugin {
  return {
    name: "nativium:next-base-address",
    configureServer({ config, middlewares }) {
      middlewares.use(withSlash(config.base));
    },
    configurePreviewServer({ config, middlewares }) {
      middlewares.use(withSlash(config.base));
      middlewares.use(baseFiles(config.base));
    },
  };
}

function optimized(): Plugin {
  return {
    name: "nativium:next-optimized",
    config: {
      order: "post",
      handler(config: UserConfig) {
        const { build, optimizeDeps } = config.environments?.[CLIENT] ?? {};
        const { hasApp, hasPages } = routersOf(build?.rolldownOptions?.input);
        const include = hasPages && !hasApp ? PAGES_PACKAGES : [];
        const { exclude = [] } = optimizeDeps ?? {};
        return {
          environments: { [NATIVE]: { optimizeDeps: { exclude, include } } },
        };
      },
    },
  };
}

export function integration(): Array<Integration> {
  return [
    {
      name: "@nativium/next",
      framework: "Next.js",
      plugin: 'vinext() from "vinext"',
      pairs: "vinext:config",
      plugins: [
        lifecycle(),
        settings(),
        nextErrors(),
        publicModules(),
        bundledPackages(),
        baseAddress(),
        optimized(),
        ...scoped([ownChunks(), entryPlugin()], NATIVE),
      ],
      prerender: previewServer,
      pair(group) {
        restrict(
          group.filter((plugin) => WEB_ONLY.has(plugin.name)),
          "web",
        );
        for (const plugin of group)
          if (!WEB_ONLY.has(plugin.name) && !OWN_NAME.has(plugin.name))
            nativeAsClient(plugin);
      },
    },
  ];
}
