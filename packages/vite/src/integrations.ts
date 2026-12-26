import type { AppConfig } from "@nativium/core/internal/build";
import type { Plugin, PluginOption, ResolvedConfig } from "vite";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { preview } from "vite";
import type { NativeApi } from "./plugins.ts";
import { notePackage, pinned } from "./pinned.ts";

export type DevServer = {
  origin: string;
  api: NativeApi;
  close: () => Promise<void>;
};
export type Build = { root: string; outDir: string; hooks: AppConfig["hooks"] };
export type Runner = {
  dev: (
    root: string,
    options: { port: number | undefined; host?: string },
  ) => Promise<DevServer>;
  build: (
    root: string,
    options: { outDir: string | undefined; mode: string | undefined },
  ) => Promise<Build>;
};
export type Origin = { url: string; close: () => Promise<void> };
export type Integration = {
  name: string;
  framework: string;
  plugin: string;
  pairs: string;
  plugins: Array<Plugin>;
  pair: (group: Array<Plugin>) => void | Promise<void>;
  base?: (config: ResolvedConfig) => string;
  runner?: Runner;
  prerender?: (app: { root: string }) => Promise<Origin>;
};

type Manifest = {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  exports?: Record<string, unknown>;
};

function readManifest(file: string): Manifest {
  return JSON.parse(readFileSync(file, "utf8")) as Manifest;
}

function integrationEntries(root: string): Array<string> {
  const manifest = path.join(root, "package.json");
  if (!existsSync(manifest)) return [];
  const { dependencies, devDependencies } = readManifest(manifest);
  const pin = pinned();
  const require = createRequire(
    pin == null ? manifest : path.join(pin.farm, "package.json"),
  );
  const entries: Array<string> = [];
  const names = Object.keys({ ...dependencies, ...devDependencies });
  for (const name of names) {
    if (!name.startsWith("@nativium/")) continue;
    const own = require.resolve(`${name}/package.json`);
    notePackage(own);
    if (readManifest(own).exports?.["./vite"] != null)
      entries.push(require.resolve(`${name}/vite`));
  }
  return entries;
}

export async function findIntegrations(
  root: string,
): Promise<Array<Integration>> {
  const found = new Map<string, Integration>();
  for (const entry of integrationEntries(root)) {
    const module = (await import(pathToFileURL(entry).href)) as {
      integration?: () => Array<Integration>;
    };
    const declared = module.integration?.() ?? [];
    for (const integration of declared)
      if (!found.has(integration.name))
        found.set(integration.name, integration);
  }
  return [...found.values()];
}

export async function previewOrigin({
  root,
}: {
  root: string;
}): Promise<Origin> {
  const server = await preview({
    root,
    mode: "production",
    logLevel: "silent",
    preview: { port: 0, host: "127.0.0.1", strictPort: false, open: false },
  });
  const address = server.httpServer.address();
  if (address == null || typeof address === "string")
    throw new Error("the preview server has no port");
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: async () => server.close(),
  };
}

export async function findRunner(root: string): Promise<Runner | null> {
  const integrations = await findIntegrations(path.resolve(root));
  return integrations.find(({ runner }) => runner != null)?.runner ?? null;
}

export function nativeApi(plugins: ReadonlyArray<Plugin>): NativeApi | null {
  const plugin = plugins.find(({ name }) => name === "nativium:native");
  return (plugin?.api as NativeApi | undefined) ?? null;
}

async function flatten(option: PluginOption): Promise<Array<Plugin>> {
  const value = await option;
  if (Array.isArray(value)) {
    const plugins: Array<Plugin> = [];
    for (const item of value) plugins.push(...(await flatten(item)));
    return plugins;
  }
  return value == null || value === false ? [] : [value];
}

const owned = new WeakSet<Plugin>();

export function own(plugins: Array<Plugin>): Array<Plugin> {
  for (const plugin of plugins) owned.add(plugin);
  return plugins;
}

type Hook = (this: unknown, ...args: Array<unknown>) => unknown;
type Applies = ReturnType<NonNullable<Plugin["applyToEnvironment"]>>;

const OWN_KEYS = new Set([
  "name",
  "enforce",
  "apply",
  "api",
  "applyToEnvironment",
]);

function inert(plugin: Plugin, isActive: () => boolean): Plugin {
  const entries: Array<[string, unknown]> = Object.entries(plugin);
  for (const [key, value] of entries) {
    if (OWN_KEYS.has(key)) continue;
    if (typeof value === "function") {
      const hook = value as Hook;
      Reflect.set(
        plugin,
        key,
        function guarded(this: unknown, ...args: Array<unknown>) {
          return isActive() ? hook.apply(this, args) : undefined;
        },
      );
    } else if (
      value != null &&
      typeof value === "object" &&
      "handler" in value
    ) {
      const hook = (value as { handler: Hook }).handler;
      Reflect.set(plugin, key, {
        ...value,
        handler(this: unknown, ...args: Array<unknown>) {
          return isActive() ? hook.apply(this, args) : undefined;
        },
      });
    }
  }
  const applies = plugin.applyToEnvironment;
  plugin.applyToEnvironment = (environment): Applies =>
    isActive() ? (applies?.(environment) ?? true) : false;
  return plugin;
}

export function pairing(
  integrations: Array<Integration>,
  found: string,
  active: Set<Integration>,
): Plugin {
  return {
    name: "nativium:integrations",
    enforce: "pre",
    config: {
      order: "pre",
      async handler(config) {
        const root = path.resolve(config.root ?? process.cwd());
        if (root !== found) {
          const declared = await findIntegrations(root);
          const missing = declared.find(({ name }) =>
            integrations.every((integration) => integration.name !== name),
          );
          if (missing != null)
            throw new Error(
              `${missing.name} is in ${path.join(root, "package.json")}, but nativium() looks for integrations in the folder Vite runs in, ${found}; run Vite from the app's folder`,
            );
        }
        const groups: Array<Array<Plugin>> = [];
        const options = config.plugins ?? [];
        for (const option of options) {
          const plugins = await flatten(option);
          groups.push(plugins.filter((plugin) => !owned.has(plugin)));
        }
        for (const integration of integrations) {
          const other = integrations.find(
            (candidate) =>
              candidate !== integration &&
              candidate.pairs === integration.pairs,
          );
          if (other != null)
            throw new Error(
              `${integration.name} and ${other.name} both integrate ${integration.framework}; keep one of them in package.json`,
            );
          const group = groups.find((plugins) =>
            plugins.some((plugin) => plugin.name === integration.pairs),
          );
          if (group == null) {
            if (root !== found) continue;
            throw new Error(
              `${integration.name} is installed, but the Vite config has no ${integration.framework} plugin; add ${integration.plugin} to plugins, before nativium()`,
            );
          }
          active.add(integration);
          await integration.pair(group);
        }
      },
    },
  };
}

export function firstAddress(base: string): string {
  return /^\/(?!\/)/.test(base) ? base.replace(/\/*$/, "/") : "/";
}

export async function integrate(
  root: string,
): Promise<{
  plugins: Array<Plugin>;
  addressOf: (config: ResolvedConfig) => string;
}> {
  const found = path.resolve(root);
  const integrations = await findIntegrations(found);
  const active = new Set<Integration>();
  return {
    plugins: [
      pairing(integrations, found, active),
      ...integrations.flatMap((integration) =>
        integration.plugins.map((plugin) =>
          inert(plugin, () => active.has(integration)),
        ),
      ),
    ],
    addressOf(config) {
      const integration = [...active].find(({ base }) => base != null);
      return firstAddress(integration?.base?.(config) ?? config.base);
    },
  };
}
