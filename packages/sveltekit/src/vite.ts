import type { CompileOptions, PreprocessorGroup } from "svelte/compiler";
import type { Plugin, PluginOption } from "vite";
import { nativeSvelte } from "@nativium/svelte/internal/vite";
import { scoped } from "@nativium/vite/integration";
import { cpSync, existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { normalizePath } from "vite";
import { templateOf } from "./template.ts";

export type KitOptions = Record<string, unknown> & {
  appDir?: string;
  files?: { src?: string; appTemplate?: string; routes?: string };
  paths?: { base?: string; assets?: string };
  version?: { name?: string; pollInterval?: number };
  outDir?: string;
  preprocess?: PreprocessorGroup | Array<PreprocessorGroup>;
  compilerOptions?: CompileOptions;
};

const ENTRY = "virtual:nativium/kit-entry";
const KIT_GLOBAL = /\bglobalThis\.__sveltekit_\w+/g;
const RESOLVED_ENTRY = `\0${ENTRY}`;
const EXT = path.extname(import.meta.filename);
const START = normalizePath(
  fileURLToPath(new URL(`start${EXT}`, import.meta.url)),
);
const CLIENT = "src/runtime/client/client.js";
const VERSION_RELOAD = "if (await updated.check()) {";
const GUARDS = new Set([
  "vite-plugin-sveltekit-guard",
  "vite-plugin-sveltekit-remote-guard",
]);

function lazy(modules: Record<string, string>): string {
  return Object.entries(modules)
    .map(([name, file]) => `${name}: () => import(${JSON.stringify(file)})`)
    .join(", ");
}

function entryPlugin(kitRoot: string, config: KitOptions): Plugin {
  const kit = normalizePath(kitRoot);
  const client = path.posix.join(kit, CLIENT);
  let generated = "";
  let prerendered = "";
  let appTemplate = "";
  let isBuild = false;
  return {
    name: "nativium:kit-entry",
    configResolved(resolved) {
      isBuild = resolved.command === "build";
      const outDir = path.resolve(
        resolved.root,
        config.outDir ?? ".svelte-kit",
      );
      generated = normalizePath(path.join(outDir, "generated"));
      prerendered = path.join(outDir, "output", "prerendered", "dependencies");
      appTemplate = path.resolve(
        resolved.root,
        config.files?.appTemplate ??
          path.join(config.files?.src ?? "src", "app.html"),
      );
    },
    resolveId(id) {
      return id === ENTRY ? RESOLVED_ENTRY : null;
    },
    writeBundle({ dir }) {
      if (dir != null && existsSync(prerendered))
        cpSync(prerendered, dir, { recursive: true });
    },
    transform(code, id) {
      if (id.split("?", 1)[0] === client) {
        const count = code.split(VERSION_RELOAD).length - 1;
        if (count === 0) {
          this.warn(
            "this SvelteKit version reloads the page on version skew in a way Nativium doesn't recognize, so if the server has moved on, the app may reload in a loop",
          );
          return null;
        }
        return {
          code: code.replaceAll(
            VERSION_RELOAD,
            "if ((await updated.check(), false)) {",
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
      const payload = {
        base: config.paths?.base ?? "",
        assets: config.paths?.assets ?? "",
        version: config.version?.name ?? "",
        appDir: config.appDir ?? "_app",
        template: templateOf(readFileSync(appTemplate, "utf8")),
      };
      return [
        ...(isBuild ? [] : ['import "/@vite/client";']),
        `import { init, start } from ${JSON.stringify(path.posix.join(kit, "src/runtime/client/entry.js"))};`,
        `import { startKit } from ${JSON.stringify(START)};`,
        `void startKit({ init, start, ${lazy({ app, client, state: path.posix.join(kit, "src/runtime/app/state/client.svelte.js"), forms: path.posix.join(kit, "src/runtime/app/forms/shared.js") })} }, ${JSON.stringify(payload)});`,
      ].join("\n");
    },
  };
}

function flatten(options: Array<PluginOption>): Array<Plugin> {
  const plugins: Array<Plugin> = [];
  for (const option of options) {
    if (Array.isArray(option)) plugins.push(...flatten(option));
    else if (option != null && option !== false && !(option instanceof Promise))
      plugins.push(option);
  }
  return plugins;
}

function settings(define: Record<string, string>, routes: string): Plugin {
  return {
    name: "nativium:kit",
    enforce: "pre",
    config: (_, { mode }) =>
      mode === "test"
        ? null
        : {
            builder: { buildApp: async () => {} },
            environments: {
              native: {
                consumer: "client",
                optimizeDeps: {
                  entries: [
                    `${routes}/**/+*.{svelte,js,ts}`,
                    `!${routes}/**/+*server.*`,
                  ],
                  exclude: ["@sveltejs/kit"],
                },
                define,
                build: { rolldownOptions: { input: ENTRY } },
              },
            },
          },
  };
}

export async function sveltekit({
  ui,
  ...config
}: KitOptions & { ui?: boolean } = {}): Promise<Array<Plugin>> {
  const require = createRequire(path.join(process.cwd(), "package.json"));
  const kitRoot = path.dirname(require.resolve("@sveltejs/kit/package.json"));
  const { sveltekit: kit } = (await import(
    pathToFileURL(path.join(kitRoot, "src/exports/vite/index.js")).href
  )) as { sveltekit: (config: KitOptions) => Promise<Array<PluginOption>> };
  const version = {
    name: Date.now().toString(),
    pollInterval: 0,
    ...config.version,
  };
  const plugins = flatten(await kit({ ...config, version }));
  const isGuard = (plugin: Plugin): boolean => GUARDS.has(plugin.name);
  return [
    settings(
      {
        __SVELTEKIT_PAYLOAD__: "globalThis.__nativium_kit",
        __SVELTEKIT_APP_VERSION_CHECKS_ENABLED__: "true",
        __SVELTEKIT_APP_VERSION_FILE__: JSON.stringify(
          `${config.appDir ?? "_app"}/version.json`,
        ),
        __SVELTEKIT_APP_VERSION_POLL_INTERVAL__: String(version.pollInterval),
        __SVELTEKIT_HAS_SERVER_LOAD__: "true",
        __SVELTEKIT_HAS_UNIVERSAL_LOAD__: "true",
        __SVELTEKIT_HAS_REROUTE__: "true",
      },
      normalizePath(config.files?.routes ?? "src/routes"),
    ),
    ...scoped(
      plugins.filter((plugin) => !isGuard(plugin)),
      "web",
    ),
    ...nativeSvelte({
      configFile: false,
      ...(ui != null && { ui }),
      ...(config.preprocess != null && { preprocess: config.preprocess }),
      ...(config.compilerOptions != null && {
        compilerOptions: config.compilerOptions,
      }),
    }),
    ...plugins.filter((plugin) => isGuard(plugin)),
    ...scoped([entryPlugin(kitRoot, { ...config, version })], "native"),
  ];
}
