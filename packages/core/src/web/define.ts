import type { Parts } from "./parts.ts";
import { markPlatform } from "./clone.ts";
import { exposeInterfaces } from "./idl.ts";
import { hasPart } from "./part-loader.ts";
import { isPartLoaded, part, whenPartLoads } from "./parts.ts";

export function define(name: string, value: unknown): void {
  markPlatform(name, value);
  if (Reflect.has(globalThis, name)) return;
  Object.defineProperty(globalThis, name, {
    value,
    writable: true,
    configurable: true,
  });
}

function installer(
  globals: ReadonlyArray<PropertyKey>,
  names: ReadonlyArray<PropertyKey>,
  load: () => object,
): () => void {
  return () => {
    const exports = load();
    for (const key of globals) {
      if (names.includes(key)) Reflect.deleteProperty(globalThis, key);
      define(String(key), Reflect.get(exports, key));
    }
    exposeInterfaces();
  };
}

function defineAccessors(
  names: ReadonlyArray<PropertyKey>,
  load: () => void,
): void {
  for (const key of names)
    Object.defineProperty(globalThis, key, {
      get: (): unknown => {
        load();
        return Reflect.get(globalThis, key);
      },
      set: (value: unknown) => {
        Object.defineProperty(globalThis, key, {
          value,
          writable: true,
          configurable: true,
        });
      },
      configurable: true,
    });
}

export function defineFrom<Name extends keyof Parts>(
  name: Name,
  globals: Array<keyof Parts[Name]>,
  shouldReplace = false,
): void {
  if (!hasPart(name)) return;
  const names = shouldReplace
    ? globals
    : globals.filter((key) => !Reflect.has(globalThis, key));
  const install = installer(globals, names, () => part(name));
  if (isPartLoaded(name)) {
    install();
    return;
  }
  whenPartLoads(name, install);
  defineAccessors(names, () => part(name));
}

export function defineLazily(
  globals: ReadonlyArray<string>,
  load: () => object,
): void {
  const names = globals.filter((key) => !Reflect.has(globalThis, key));
  defineAccessors(names, installer(globals, names, load));
}
