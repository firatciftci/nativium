import type { Integration } from "@nativium/vite/integration";
import type { Plugin, UserConfig } from "vite";
import {
  NATIVE,
  nativeAsClient,
  previewOrigin,
  restrict,
  scoped,
} from "@nativium/vite/integration";

const CLIENT = "client";
const ENTRY = "virtual:nativium/next-entry";
const SETUP = "virtual:nativium/next-setup";
const REFRESH = "virtual:nativium/next-refresh";
const DATA = "virtual:nativium/next-data";
const BROWSER_ENTRY = "virtual:vinext-app-browser-entry";
const WEB_ONLY = new Set([
  "rsc:virtual:vite-rsc/assets-manifest",
  "rsc:virtual:vite-rsc/track-bundles",
  "vinext:cloudflare-build",
  "vinext:inline-css-manifest",
  "vinext:next-client-runtime-manifests",
  "vinext:pages-client-assets",
  "vinext:precompress",
]);
const OWN_NAME = new Set(["vinext:rsc-client-reference-loaders"]);

function entryPlugin(): Plugin {
  let isBuild = false;
  return {
    name: "nativium:next-entry",
    configResolved(config) {
      isBuild = config.command === "build";
    },
    resolveId(id) {
      return [ENTRY, SETUP, REFRESH, DATA].includes(id) ? `\0${id}` : null;
    },
    load(id) {
      if (id === `\0${SETUP}`)
        return [
          'import { showErrorPages } from "@nativium/next/start";',
          "showErrorPages();",
          "globalThis.__webpack_chunk_load__ = async () => {};",
          'document.documentElement.id = "__next_error__";',
        ].join("\n");
      if (id === `\0${REFRESH}`)
        return [
          'import { injectIntoGlobalHook } from "/@react-refresh";',
          "injectIntoGlobalHook(window);",
          "window.$RefreshReg$ = () => {};",
          "window.$RefreshSig$ = () => (type) => type;",
          "window.__vite_plugin_react_preamble_installed__ = true;",
        ].join("\n");
      if (id === `\0${DATA}`)
        return [
          'import { serverData } from "@nativium/core/integration";',
          'import { appRouterInstance } from "vinext/shims/app-router-navigation";',
          "serverData({ refresh: () => appRouterInstance.refresh() });",
        ].join("\n");
      if (id !== `\0${ENTRY}`) return null;
      return [
        ...(isBuild
          ? [`import "${DATA}";`]
          : ['import "/@vite/client";', `import "${REFRESH}";`]),
        `import "${SETUP}";`,
        `import "${BROWSER_ENTRY}";`,
      ].join("\n");
    },
  };
}

function settings(): Plugin {
  return {
    name: "nativium:next",
    enforce: "pre",
    config(_, { mode }) {
      if (mode === "test") return null;
      return {
        environments: {
          [NATIVE]: { build: { rolldownOptions: { input: ENTRY } } },
        },
      };
    },
  };
}

function excludes(): Plugin {
  return {
    name: "nativium:next-excludes",
    config: {
      order: "post",
      handler(config: UserConfig) {
        const exclude = config.environments?.[CLIENT]?.optimizeDeps?.exclude;
        if (exclude == null) return null;
        return { environments: { [NATIVE]: { optimizeDeps: { exclude } } } };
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
      plugins: [settings(), excludes(), ...scoped([entryPlugin()], NATIVE)],
      prerender: previewOrigin,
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
