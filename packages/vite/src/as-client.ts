import type { Plugin } from "vite";
import { NATIVE } from "./plugins.ts";

const CLIENT = "client";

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

export function nativeAsClient(plugin: Plugin): void {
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
      applies.call(
        plugin,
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
