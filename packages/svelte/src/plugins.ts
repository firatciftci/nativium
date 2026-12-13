import type { Options } from "@sveltejs/vite-plugin-svelte";
import type { Plugin, UserConfig } from "vite";
import {
  lowerCss,
  NATIVE,
  parseSpec,
  scoped,
  sheetSource,
  warnUnsupported,
} from "@nativium/vite/integration";
import { svelte as sveltePlugin } from "@sveltejs/vite-plugin-svelte";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { normalizePath } from "vite";
import { crawlFrameworkPkgs } from "vitefu";
import { unsupported } from "./unsupported.ts";
import { viewComponent } from "./view-component.ts";

type Handler = (this: unknown, ...args: Array<unknown>) => unknown;
type Compiled = {
  code: string;
  meta?: { svelte?: { css?: { code?: string } | null } };
};

const EXT = path.extname(import.meta.filename);

function fileOf(name: string): string {
  return normalizePath(
    fileURLToPath(new URL(`${name}${EXT}`, import.meta.url)),
  );
}

const RUNTIME = fileOf("runtime");
const TEST_RUNTIME = fileOf("test-runtime");
const REACTIVITY = fileOf("reactivity");
const VIEWS = fileOf("native");
const CONNECT = fileOf("view.svelte");
const INIT_MODULE = "svelte/internal/init-operations";
const VIEWS_MODULE = "@nativium/svelte/native";
const VIEW_PREFIX = "\0nativium-svelte-view:";
const SPEC = ".native.ts";
const VIEW_COMPONENT = ".view.svelte";
const DELEGATION = "/svelte/src/internal/client/dom/elements/events.js";
const DELEGATED = "(element[event_symbol] ??= {})[event_name] = handler;";
const LISTENED = `${DELEGATED}
	if (event_name === "contextmenu")
		element[handler == null ? "removeEventListener" : "addEventListener"](event_name, __nativium_listened);`;
const VIRTUAL_CSS = /import\s+"[^"]+\?svelte&type=style&lang\.css";?/;
const UI_ALIASES = new Map([
  ["bits-ui", "@nativium/ui/internal/bits"],
  ["vaul-svelte", "@nativium/ui/internal/vaul"],
]);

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
    const css = lowerCss(result.meta?.svelte?.css?.code ?? "", String(args[1]));
    return {
      ...result,
      code: result.code.replace(VIRTUAL_CSS, () =>
        sheetSource(JSON.stringify(css)),
      ),
    };
  };
  hook.handler = handler as typeof hook.handler;
}

function runtime(): Plugin {
  let isTest = false;
  return {
    name: "nativium:svelte-runtime",
    enforce: "pre",
    configResolved(config) {
      isTest = config.mode === "test";
    },
    resolveId(id, importer) {
      if (id !== INIT_MODULE) return null;
      const target = isTest ? TEST_RUNTIME : RUNTIME;
      return importer === RUNTIME || importer === TEST_RUNTIME ? null : target;
    },
    transform(code, id) {
      const file = id.split("?", 1)[0] ?? id;
      if (file.endsWith(".svelte") && !file.includes("/node_modules/"))
        warnUnsupported(this, unsupported(code, file));
      if (!file.endsWith(DELEGATION)) return null;
      return {
        code: `${code.replace(DELEGATED, () => LISTENED)}\nfunction __nativium_listened() {}\n`,
        map: null,
      };
    },
  };
}

function views(): Plugin {
  return {
    name: "nativium:svelte-views",
    enforce: "pre",
    async resolveId(id, importer, options) {
      const from = importer?.split("?", 1)[0];
      if (id === VIEWS_MODULE && from?.endsWith(SPEC) === true)
        return `${VIEW_PREFIX}${from}.js`;
      if (!id.endsWith(`${SPEC}${VIEW_COMPONENT}`)) return null;
      const resolved = await this.resolve(
        id.slice(0, -VIEW_COMPONENT.length),
        importer,
        { ...options, skipSelf: true },
      );
      return resolved == null
        ? null
        : `${resolved.id.split("?", 1)[0] ?? ""}${VIEW_COMPONENT}`;
    },
    load(id) {
      const isModule = id.startsWith(VIEW_PREFIX);
      if (!isModule && !id.endsWith(`${SPEC}${VIEW_COMPONENT}`)) return null;
      const file = isModule
        ? id.slice(VIEW_PREFIX.length, -".js".length)
        : id.slice(0, -VIEW_COMPONENT.length);
      this.addWatchFile(file);
      const spec = parseSpec(file, readFileSync(file, "utf8"));
      const exported = `export * from ${JSON.stringify(VIEWS)};`;
      if (spec?.view == null) {
        if (isModule) return exported;
        throw new Error(`${file} defines no view`);
      }
      if (!isModule) return viewComponent(spec);
      return [
        `import { connectView } from ${JSON.stringify(CONNECT)};`,
        `import * as component from ${JSON.stringify(`${file}${VIEW_COMPONENT}`)};`,
        exported,
        "export const defineView = connectView(component);",
      ].join("\n");
    },
    transform(code, id) {
      const file = id.split("?", 1)[0] ?? id;
      if (!file.endsWith(SPEC) || !code.includes("@nativium/")) return null;
      return {
        code: `import ${JSON.stringify(REACTIVITY)};${code}`,
        map: null,
      };
    },
  };
}

function uiAliases(): Plugin {
  let uiRoot: string | null = null;
  let manifest = "";
  return {
    name: "nativium:ui",
    enforce: "pre",
    configResolved(config) {
      manifest = path.join(config.root, "package.json");
      try {
        uiRoot = normalizePath(
          path.join(
            path.dirname(
              createRequire(manifest).resolve("@nativium/ui/package.json"),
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

async function optimizeDeps(
  config: UserConfig,
): Promise<{ include: Array<string>; exclude: Array<string> }> {
  const { optimizeDeps: found } = await crawlFrameworkPkgs({
    root: config.root ?? process.cwd(),
    isBuild: false,
    viteUserConfig: config,
    isFrameworkPkgByJson: (json) =>
      json.svelte != null ||
      JSON.stringify(json.exports ?? null).includes('"svelte"'),
    isSemiFrameworkPkgByJson: ({ dependencies, peerDependencies }) =>
      [dependencies, peerDependencies].some(
        (packages) =>
          (packages as { svelte?: string } | undefined)?.svelte != null,
      ),
  });
  const excluded = new Set(found.exclude);
  return {
    include: found.include.filter((chain) =>
      chain
        .split(">")
        .slice(0, -1)
        .every((name) => excluded.has(name.trim())),
    ),
    exclude: ["svelte", "@nativium/svelte", ...excluded],
  };
}

function settings(serve: { isActive: boolean }): Plugin {
  return {
    name: "nativium:svelte",
    configResolved({ plugins }) {
      const names = plugins.map((plugin) => plugin.name);
      const engine = names.indexOf("nativium:worker-url");
      if (engine !== -1 && engine < names.indexOf("vite-plugin-svelte:compile"))
        throw new Error(
          "nativium() must come after svelte() or sveltekit() in the plugins of your Vite config",
        );
    },
    async config(config, env) {
      serve.isActive = env.command === "serve" && env.mode !== "test";
      if (env.mode === "test") {
        const conditions = ["svelte-custom-renderer", "svelte"];
        return { resolve: { conditions }, ssr: { resolve: { conditions } } };
      }
      return {
        environments: {
          [NATIVE]: {
            resolve: { conditions: ["svelte"] },
            ...(serve.isActive && { optimizeDeps: await optimizeDeps(config) }),
          },
        },
      };
    },
  };
}

export function nativeSvelte({
  ui = true,
  ...options
}: Partial<Options> & { ui?: boolean } = {}): Array<Plugin> {
  const serve = { isActive: false };
  const compiler = sveltePlugin({
    ...options,
    dynamicCompileOptions: ({ code }) => ({
      generate: "client",
      hmr: serve.isActive,
      ...(/<svelte:options\s[^>]*\bcustomElement\b/.test(code) && {
        customElement: true,
      }),
    }),
  });
  for (const plugin of compiler) inlineStyles(plugin);
  return [
    settings(serve),
    views(),
    ...scoped([...(ui ? [uiAliases()] : []), runtime(), ...compiler], NATIVE),
  ];
}

export function svelte({
  ui,
  ...options
}: Partial<Options> & { ui?: boolean } = {}): Array<Plugin> {
  return [
    ...scoped(sveltePlugin(options), "client"),
    ...nativeSvelte({ ...options, ...(ui != null && { ui }) }),
  ];
}
