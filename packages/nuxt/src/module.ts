import type { Nuxt } from "nuxt/schema";
import type { Plugin } from "vite";
import { nativium } from "@nativium/vite";
import { CLIENT_TYPES, NATIVE } from "@nativium/vite/integration";
import { cpSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { defineNuxtModule, resolvePath } from "nuxt/kit";

type Options = NonNullable<Parameters<typeof nativium>[0]>;

const ENTRY = "virtual:nativium/nuxt-entry";
const CORE = new RegExp(
  `^${path
    .dirname(
      createRequire(import.meta.url).resolve("@nativium/core/package.json"),
    )
    .split(path.sep)
    .join("/")
    .replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`)}/`,
);
const SETUP = "virtual:nativium/nuxt-setup";
const PAGE_DATA_TEST = `const isPageData = () => {
  try {
    const { _asyncData, _asyncDataPromises } = window.useNuxtApp();
    return Object.entries(_asyncData).some(
      ([key, data]) => data?.status.value === "pending" && _asyncDataPromises[key] == null,
    );
  } catch {
    return false;
  }
};`;

function pageTest(base: string): string {
  return `const base = ${JSON.stringify(base)};
const pageOf = ({ pathname }) =>
  pathname.startsWith(base)
    ? (window.useNuxtApp?.().$router?.resolve(\`/\${pathname.slice(base.length)}\`).matched?.at(-1)?.path ?? null)
    : null;
const pages = () =>
  (window.useNuxtApp?.().$router?.getRoutes() ?? []).map(
    ({ path }) => base + path.slice(1),
  );`;
}

function entryPlugin(
  entry: string,
  base: string,
  setup: () => string,
  hasPages: () => boolean,
): Plugin {
  return {
    name: "nativium:nuxt-entry",
    applyToEnvironment: (environment) => environment.name === NATIVE,
    resolveId: (id) => (id === ENTRY || id === SETUP ? `\0${id}` : null),
    load(id) {
      if (id === `\0${SETUP}`) return setup();
      if (id !== `\0${ENTRY}`) return null;
      return [
        'import { didShowServerPage } from "@nativium/core/internal/navigation";',
        "async function pageAt({ pathname }) {",
        ...(hasPages()
          ? [
              '  const { createRouterMatcher } = await import("vue-router");',
              '  const { default: routes } = await import("#build/routes");',
              `  const base = ${JSON.stringify(base)};`,
              "  const path = '/' + pathname.slice(base.length);",
              "  if (!pathname.startsWith(base)) return null;",
              "  const { matched } = createRouterMatcher(routes, {}).resolve({ path }, { path: '/' });",
              "  return matched.at(-1)?.path ?? null;",
            ]
          : ['  return pathname === "/" ? "/" : null;']),
        "}",
        "async function start() {",
        '  if (await didShowServerPage("__NUXT_", pageAt)) return;',
        `  await import(${JSON.stringify(SETUP)});`,
        `  await import(${JSON.stringify(entry)});`,
        "}",
        "void start();",
      ].join("\n");
    },
  };
}

function publicFiles(nuxt: Nuxt): Plugin {
  const folders: Array<{ dir: string; baseURL?: string }> = [];
  nuxt.hook("nitro:init", (nitro) => {
    folders.push(
      ...nitro.options.publicAssets.filter(
        ({ dir }) =>
          !dir.startsWith(path.join(nuxt.options.buildDir, path.sep)),
      ),
    );
  });
  return {
    name: "nativium:nuxt-public-files",
    apply: "build",
    applyToEnvironment: (environment) => environment.name === NATIVE,
    writeBundle({ dir: out = "" }) {
      for (const { dir, baseURL = "/" } of folders)
        if (existsSync(dir))
          cpSync(dir, path.join(out, nuxt.options.app.baseURL, baseURL), {
            recursive: true,
            force: false,
          });
    },
  };
}

export default defineNuxtModule<Options>({
  meta: { name: "@nativium/nuxt", configKey: "nativium" },
  setup(options, nuxt) {
    nuxt.options.experimental.viteEnvironmentApi = true;
    const transform = nuxt.options.imports.transform ?? {};
    nuxt.options.imports.transform = {
      ...transform,
      exclude: [...(transform.exclude ?? []), CORE],
    };
    nuxt.hook("prepare:types", ({ references }) => {
      references.push({ path: CLIENT_TYPES });
    });
    const files = publicFiles(nuxt);
    let hasPages = false;
    nuxt.hook("pages:resolved", () => {
      hasPages = true;
    });
    nuxt.hook("vite:extend", async ({ config }) => {
      const entry = await resolvePath(path.join(nuxt.options.appDir, "entry"));
      const { app, runtimeConfig } = nuxt.options;
      const setup = (): string => {
        const payload = {
          config: { public: runtimeConfig.public, app: runtimeConfig.app },
        };
        return [
          'import { serverData } from "@nativium/core/integration";',
          `if (location.pathname === "/") history.replaceState(history.state, "", ${JSON.stringify(app.baseURL)} + location.search + location.hash);`,
          `window.__NUXT__ = ${JSON.stringify(payload)};`,
          `const root = document.createElement(${JSON.stringify(app.rootTag)});`,
          `root.id = ${JSON.stringify(app.rootAttrs.id ?? "__nuxt")};`,
          "document.body.append(root);",
          PAGE_DATA_TEST,
          pageTest(app.baseURL),
          "serverData({",
          "  match: isPageData,",
          "  page: pageOf,",
          "  pages,",
          '  types: ["application/json"],',
          '  refresh: () => root.__vue_app__?.$nuxt.hooks.callHookParallel("app:data:refresh"),',
          "});",
        ].join("\n");
      };
      config.environments = {
        ...config.environments,
        [NATIVE]: {
          ...config.environments?.[NATIVE],
          build: { rolldownOptions: { input: ENTRY } },
        },
      };
      config.plugins = [
        ...(config.plugins ?? []),
        ...(await nativium(options)),
        entryPlugin(entry, app.baseURL, setup, () => hasPages),
        files,
      ];
    });
  },
});
