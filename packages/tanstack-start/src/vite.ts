import type { Integration } from "@nativium/vite/integration";
import type { Plugin, UserConfig } from "vite";
import {
  NATIVE,
  nativeAsClient,
  previewOrigin,
  restrict,
  scoped,
} from "@nativium/vite/integration";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizePath } from "vite";

const CLIENT = "client";
const ENTRY = "virtual:nativium/tanstack-start-entry";
const REFRESH = "virtual:nativium/tanstack-start-refresh";
const EXT = path.extname(import.meta.filename);
const START = normalizePath(
  fileURLToPath(new URL(`start${EXT}`, import.meta.url)),
);
const WEB_ONLY = new Set([
  "tanstack-start-core:post-build",
  "tanstack-start-core:dev-server",
  "tanstack-start-core:dev-base-rewrite",
  "tanstack-start-core:preview-server",
  "tanstack-start:start-manifest-capture-client-build",
]);

function entryPlugin(): Plugin {
  let isBuild = false;
  return {
    name: "nativium:tanstack-start-entry",
    configResolved(config) {
      isBuild = config.command === "build";
    },
    resolveId(id) {
      return id === ENTRY || id === REFRESH ? `\0${id}` : null;
    },
    load(id) {
      if (id === `\0${REFRESH}`)
        return [
          'import { injectIntoGlobalHook } from "/@react-refresh";',
          "injectIntoGlobalHook(window);",
          "window.$RefreshReg$ = () => {};",
          "window.$RefreshSig$ = () => (type) => type;",
          "window.__vite_plugin_react_preamble_installed__ = true;",
        ].join("\n");
      if (id !== `\0${ENTRY}`) return null;
      return [
        ...(isBuild ? [] : ['import "/@vite/client";', `import "${REFRESH}";`]),
        `import { startTanStack } from ${JSON.stringify(START)};`,
        'void startTanStack(async () => (await import("#tanstack-router-entry")).getRouter());',
      ].join("\n");
    },
  };
}

function settings(): Plugin {
  return {
    name: "nativium:tanstack-start",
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
    name: "nativium:tanstack-start-excludes",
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
      name: "@nativium/tanstack-start",
      framework: "TanStack Start",
      plugin: 'tanstackStart() from "@tanstack/react-start/plugin/vite"',
      pairs: "tanstack-start-core:config",
      plugins: [settings(), excludes(), ...scoped([entryPlugin()], NATIVE)],
      prerender: previewOrigin,
      pair(group) {
        restrict(
          group.filter((plugin) => WEB_ONLY.has(plugin.name)),
          "web",
        );
        for (const plugin of group)
          if (!WEB_ONLY.has(plugin.name)) nativeAsClient(plugin);
      },
    },
  ];
}
