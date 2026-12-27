import type { Integration } from "@nativium/vite/integration";
import type { Plugin } from "vite";
import { svelteIntegration } from "@nativium/svelte/internal/vite";
import { previewOrigin, restrict, scoped } from "@nativium/vite/integration";
import { cpSync, existsSync, globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { cwd } from "node:process";
import { fileURLToPath } from "node:url";
import { normalizePath } from "vite";
import { templateOf } from "./template.ts";

type KitConfig = {
  appDir: string;
  files: {
    src: string;
    assets: string;
    appTemplate: string | null;
    routes: string;
  };
  paths: { base: string; assets: string };
  version: { name: string; pollInterval: number };
  outDir: string;
};
type Kit = { config: KitConfig | null };

const ENTRY = "virtual:nativium/kit-entry";
const KIT_GLOBAL = /\bglobalThis\.__sveltekit_\w+/g;
const RESOLVED_ENTRY = `\0${ENTRY}`;
const EXT = path.extname(import.meta.filename);
const START = normalizePath(
  fileURLToPath(new URL(`start${EXT}`, import.meta.url)),
);
const CLIENT = "src/runtime/client/client.js";
const VERSION_RELOAD = "if (await updated.check()) {";
const LOAD_FETCH = "resolve_fetch_url(resource, init, url)";
const SETUP = "vite-plugin-sveltekit-setup";
const SVELTE_PLUGIN = /^vite-plugin-svelte(?:$|[:-])/;
const GUARDS = new Set([
  "vite-plugin-sveltekit-guard",
  "vite-plugin-sveltekit-remote-guard",
]);

function configOf(kit: Kit): KitConfig {
  if (kit.config == null)
    throw new Error("the SvelteKit plugin hasn't been paired yet");
  return kit.config;
}

function lazy(modules: Record<string, string>): string {
  return Object.entries(modules)
    .map(([name, file]) => `${name}: () => import(${JSON.stringify(file)})`)
    .join(", ");
}

function partsOf(id: string): Array<string> {
  return id.split("/").filter((part) => part !== "" && !/^\(.*\)$/u.test(part));
}

function isOpen(part = ""): boolean {
  return part.includes("[[") || part.includes("[...");
}

function canBothMatch(page: Array<string>, handler: Array<string>): boolean {
  for (const [index, part] of page.entries()) {
    const other = handler[index];
    if (isOpen(part) || isOpen(other)) return true;
    if (other == null) return false;
    if (part !== other && !part.includes("[") && !other.includes("["))
      return false;
  }
  return page.length === handler.length || isOpen(handler[page.length]);
}

function sharedPages(folder: string): Array<string> {
  const routes = (pattern: string): Array<string> =>
    globSync(pattern, { cwd: folder }).map(
      (file) => `/${normalizePath(path.dirname(file)).replace(/^\.$/u, "")}`,
    );
  const pages = new Set(routes("**/+page*.{svelte,js,ts}"));
  const handlers = routes("**/+server.{js,ts}").filter((id) => !pages.has(id));
  return [...pages].filter(
    (page) =>
      page.includes("[") &&
      handlers.some((handler) => canBothMatch(partsOf(page), partsOf(handler))),
  );
}

function entryPlugin(kit: Kit): Plugin {
  let root = "";
  let client = "";
  let generated = "";
  let files: Array<string> = [];
  let appTemplate = "";
  let routes = "";
  let isBuild = false;
  return {
    name: "nativium:kit-entry",
    configResolved(resolved) {
      const config = configOf(kit);
      isBuild = resolved.command === "build";
      root = normalizePath(
        path.dirname(
          createRequire(path.join(resolved.root, "package.json")).resolve(
            "@sveltejs/kit/package.json",
          ),
        ),
      );
      client = path.posix.join(root, CLIENT);
      const outDir = path.resolve(resolved.root, config.outDir);
      generated = normalizePath(path.join(outDir, "generated"));
      files = [
        path.join(outDir, "output", "prerendered", "dependencies"),
        path.resolve(resolved.root, config.files.assets),
      ];
      routes = path.resolve(resolved.root, config.files.routes);
      appTemplate = path.resolve(
        resolved.root,
        config.files.appTemplate ?? path.join(config.files.src, "app.html"),
      );
    },
    resolveId(id) {
      return id === ENTRY ? RESOLVED_ENTRY : null;
    },
    writeBundle({ dir }) {
      if (dir == null) return;
      const folder = path.join(dir, configOf(kit).paths.base);
      for (const from of files)
        if (existsSync(from))
          cpSync(from, folder, { recursive: true, force: false });
    },
    transform(code, id) {
      if (id.split("?", 1)[0] === client) {
        if (!code.includes(VERSION_RELOAD))
          this.warn(
            "this SvelteKit version reloads the page on version skew in a way Nativium doesn't recognize, so if the server has moved on, the app may reload in a loop",
          );
        if (!code.includes(LOAD_FETCH))
          this.warn(
            "this SvelteKit version hands fetch to a universal load in a way Nativium doesn't recognize, so a page whose load asks the app's own server doesn't open without a connection",
          );
        return {
          code: code
            .replaceAll(VERSION_RELOAD, "if ((await updated.check(), false)) {")
            .replaceAll(
              LOAD_FETCH,
              () => `globalThis.__nativium_kit_load(() => ${LOAD_FETCH})`,
            ),
          map: null,
        };
      }
      if (
        !id.startsWith(generated) ||
        !code.includes("globalThis.__sveltekit_")
      )
        return null;
      return {
        code: code.replaceAll(KIT_GLOBAL, "globalThis.__nativium_kit"),
        map: null,
      };
    },
    load(id) {
      if (id !== RESOLVED_ENTRY) return null;
      this.addWatchFile(appTemplate);
      const app = isBuild
        ? path.posix.join(generated, "build", "client-optimized", "app.js")
        : path.posix.join(generated, "dev", "client", "app.js");
      const config = configOf(kit);
      const payload = {
        base: config.paths.base,
        assets: config.paths.assets,
        version: config.version.name,
        appDir: config.appDir,
        shared: sharedPages(routes),
        template: templateOf(readFileSync(appTemplate, "utf8")),
      };
      return [
        ...(isBuild ? [] : ['import "/@vite/client";']),
        `import { init, start } from ${JSON.stringify(path.posix.join(root, "src/runtime/client/entry.js"))};`,
        `import { startKit } from ${JSON.stringify(START)};`,
        `void startKit({ init, start, ${lazy({ app, client, parse: path.posix.join(root, "src/runtime/client/parse.js"), state: path.posix.join(root, "src/runtime/app/state/client.svelte.js"), forms: path.posix.join(root, "src/runtime/app/forms/shared.js") })} }, ${JSON.stringify(payload)});`,
      ].join("\n");
    },
  };
}

function settings(kit: Kit): Plugin {
  return {
    name: "nativium:kit",
    enforce: "pre",
    config(user, { mode }) {
      if (mode === "test") return null;
      const config = configOf(kit);
      const routes = normalizePath(
        path.relative(user.root ?? cwd(), config.files.routes),
      );
      return {
        builder: { buildApp: async () => {} },
        environments: {
          native: {
            optimizeDeps: {
              entries: [
                `${routes}/**/+*.{svelte,js,ts}`,
                `!${routes}/**/+*server.*`,
              ],
              exclude: ["@sveltejs/kit"],
            },
            define: {
              __SVELTEKIT_PAYLOAD__: "globalThis.__nativium_kit",
              __SVELTEKIT_APP_VERSION_CHECKS_ENABLED__: "true",
              __SVELTEKIT_APP_VERSION_FILE__: JSON.stringify(
                `${config.appDir}/version.json`,
              ),
              __SVELTEKIT_APP_VERSION_POLL_INTERVAL__: String(
                config.version.pollInterval,
              ),
              __SVELTEKIT_HAS_SERVER_LOAD__: "true",
              __SVELTEKIT_HAS_UNIVERSAL_LOAD__: "true",
              __SVELTEKIT_HAS_REROUTE__: "true",
            },
            build: { copyPublicDir: false, rolldownOptions: { input: ENTRY } },
          },
        },
      };
    },
  };
}

export function integration(): Array<Integration> {
  const kit: Kit = { config: null };
  return [
    svelteIntegration(),
    {
      name: "@nativium/sveltekit",
      framework: "SvelteKit",
      plugin: 'sveltekit() from "@sveltejs/kit/vite"',
      pairs: SETUP,
      plugins: [settings(kit), ...scoped([entryPlugin(kit)], "native")],
      prerender: previewOrigin,
      base: () => configOf(kit).paths.base,
      pair(group) {
        for (const plugin of group)
          if (plugin.name === SETUP)
            kit.config =
              (plugin as { api?: { options?: KitConfig } }).api?.options ??
              null;
        restrict(
          group.filter(
            (plugin) =>
              !GUARDS.has(plugin.name) && !SVELTE_PLUGIN.test(plugin.name),
          ),
          "web",
        );
      },
    },
  ];
}
