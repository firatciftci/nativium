import { observed } from "#hooks";
import type { Descriptor, ModuleOptions, NativeModule } from "./types.ts";
import { NativeObject } from "./object.ts";
import { registerPermissions, requiring } from "./permissions.ts";

type Loaded = Record<string, unknown> & {
  observe?: (type: string, emit: (detail: unknown) => unknown) => () => void;
};

function implementationOf(web: unknown): Loaded | null {
  if (typeof web !== "object" || web == null) return null;
  const found: unknown = Reflect.get(web, "default");
  return typeof found === "object" && found != null ? (found as Loaded) : null;
}

function defineClasses(
  web: unknown,
  descriptor: Descriptor | undefined,
  missing: (member: string) => DOMException,
): void {
  const slots = descriptor?.slots ?? [];
  for (const slot of slots) {
    if (slot.k !== "c") continue;
    const found: unknown =
      typeof web === "object" && web != null
        ? Reflect.get(web, slot.name)
        : undefined;
    const owner = slot.name;
    descriptor?.define?.(
      owner,
      typeof found === "function"
        ? found
        : class extends NativeObject {
            constructor() {
              super();
              throw missing(owner);
            }
          },
    );
  }
}

export function defineModule<Spec>(
  name: string,
  options: ModuleOptions<Spec>,
): NativeModule<Spec>;
export function defineModule<Spec>(
  name: string,
  options: ModuleOptions<Spec>,
  descriptor?: Descriptor,
): NativeModule<Spec> {
  const isRefused =
    descriptor?.workers !== true &&
    Reflect.has(globalThis, "WorkerGlobalScope");
  const web: unknown = isRefused ? null : options.web;
  let implementation = implementationOf(web);
  if (implementation == null && typeof web === "function")
    void (web as () => Promise<unknown>)().then((loaded) => {
      implementation = implementationOf(loaded);
    });
  const missing = (member: string): DOMException =>
    new DOMException(
      isRefused
        ? `${name} isn't available in workers; its spec can opt in with workers: true`
        : `${name}.${member} isn't available on the web; give defineModule("${name}") a web implementation`,
      "NotSupportedError",
    );
  const listeners = new Map<string, Set<(detail: unknown) => unknown>>();
  const stops = new Map<string, () => void>();
  const target: Record<string, unknown> = {};
  Object.defineProperties(target, {
    supported: { get: () => implementation != null, enumerable: true },
    on: {
      value: (type: string, listener: (detail: unknown) => unknown) => {
        let set = listeners.get(type);
        if (set == null) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(listener);
        if (set.size === 1 && implementation?.observe != null)
          stops.set(
            type,
            implementation.observe(type, (detail) => {
              let result: unknown;
              const current = listeners.get(type) ?? [];
              for (const each of current) result = each(detail);
              return result;
            }),
          );
        return () => {
          const current = listeners.get(type);
          if (current?.delete(listener) !== true || current.size > 0) return;
          stops.get(type)?.();
          stops.delete(type);
        };
      },
    },
  });
  defineClasses(web, descriptor, missing);
  if (descriptor != null)
    registerPermissions(
      descriptor,
      (member) => {
        const found: unknown = implementation?.[member];
        return typeof found === "function" ? found.bind(implementation) : null;
      },
      "granted",
    );
  const slots = descriptor?.slots ?? [];
  for (const slot of slots) {
    if (
      slot.owner != null ||
      slot.k === "c" ||
      slot.k === "e" ||
      slot.k === "s" ||
      slot.k === "o" ||
      Object.hasOwn(target, slot.name)
    )
      continue;
    if (slot.k === "g" && slot.observed) {
      const subscribe = observed((update) =>
        implementation?.observe?.(slot.name, update),
      );
      Object.defineProperty(target, slot.name, {
        enumerable: true,
        get: () => {
          subscribe();
          if (implementation == null || !Reflect.has(implementation, slot.name))
            throw missing(slot.name);
          return implementation[slot.name];
        },
      });
      continue;
    }
    const isAsync = slot.k === "f" && slot.async;
    Object.defineProperty(target, slot.name, {
      enumerable: true,
      get: () => {
        const value: unknown = implementation?.[slot.name];
        if (slot.k === "g") {
          if (implementation == null || !Reflect.has(implementation, slot.name))
            throw missing(slot.name);
          return value;
        }
        if (typeof value === "function")
          return requiring(
            slot.k === "f" ? slot.requires : [],
            value.bind(implementation) as () => unknown,
          );
        return isAsync
          ? async () => {
              throw missing(slot.name);
            }
          : () => {
              throw missing(slot.name);
            };
      },
      set: (value: unknown) => {
        if (implementation == null) throw missing(slot.name);
        implementation[slot.name] = value;
      },
    });
  }
  return target as NativeModule<Spec>;
}
