import type { Integration } from "@nativium/vite/integration";
import type { Plugin, UserConfig } from "vite";
import { NATIVE, restrict, scoped } from "@nativium/vite/integration";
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

type Hook = (this: unknown, ...args: Array<unknown>) => unknown;
type Applies = ReturnType<NonNullable<Plugin["applyToEnvironment"]>>;

function overriding<T extends object>(
  target: T,
  key: string,
  value: unknown,
): T {
  return new Proxy(target, {
    get(object, property) {
      if (property === key) return value;
      const found: unknown = Reflect.get(object, property);
      return typeof found === "function" ? (found as Hook).bind(object) : found;
    },
  });
}

function asClient<T extends object>(environment: T): T {
  return overriding(environment, "name", CLIENT);
}

function nativeEnvironment(context: unknown): object | null {
  if (typeof context !== "object" || context == null) return null;
  const environment: unknown = Reflect.get(context, "environment");
  return typeof environment === "object" &&
    environment != null &&
    Reflect.get(environment, "name") === NATIVE
    ? environment
    : null;
}

function wrapHook(hook: Hook): Hook {
  return function (this: unknown, ...args) {
    const environment = nativeEnvironment(this);
    return hook.apply(
      environment == null
        ? this
        : overriding(this as object, "environment", asClient(environment)),
      args,
    );
  };
}

function nativeAsClient(plugin: Plugin): void {
  for (const key of Object.keys(plugin)) {
    if (key === "applyToEnvironment" || key === "configEnvironment") continue;
    const value: unknown = Reflect.get(plugin, key);
    if (typeof value === "function")
      Reflect.set(plugin, key, wrapHook(value as Hook));
    else if (typeof value === "object" && value != null) {
      const handler: unknown = Reflect.get(value, "handler");
      if (typeof handler === "function")
        Reflect.set(value, "handler", wrapHook(handler as Hook));
    }
  }
  const applies = plugin.applyToEnvironment;
  if (applies != null)
    plugin.applyToEnvironment = (environment): Applies =>
      applies(
        environment.name === NATIVE ? asClient(environment) : environment,
      );
  const configure = plugin.configEnvironment;
  if (typeof configure === "function")
    plugin.configEnvironment = async function (name, options, env) {
      return configure.call(
        this,
        name === NATIVE ? CLIENT : name,
        options,
        env,
      );
    };
}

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
        "startTanStack();",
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
