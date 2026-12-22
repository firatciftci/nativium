import { observed } from "#hooks";
import type {
  Descriptor,
  ModuleOptions,
  NativeModule,
  SlotDescriptor,
} from "./types.ts";
import { NativeObject } from "./object.ts";
import { registerPermissions, requiring } from "./permissions.ts";
import { callChecked, convertArguments } from "./validate.ts";

type Loaded = Record<string, unknown> & {
  observe?: (type: string, emit: (detail: unknown) => unknown) => () => void;
};

function implementationOf(web: unknown): Loaded | null {
  if (typeof web !== "object" || web == null) return null;
  const found: unknown = Reflect.get(web, "default");
  return typeof found === "object" && found != null ? (found as Loaded) : null;
}

type Method = (...args: Array<never>) => unknown;
type Class = new (...args: Array<unknown>) => object;

function converting(
  descriptor: Descriptor,
  slot: SlotDescriptor,
  method: Method,
): Method {
  if (!("checks" in slot)) return method;
  return function converted(this: unknown, ...args: Array<unknown>): unknown {
    return callChecked(
      slot.k === "f" && slot.async,
      () => convertArguments(descriptor, slot, args),
      (given) => Reflect.apply(method, this, given) as unknown,
    );
  };
}

function checked(
  descriptor: Descriptor,
  slot: SlotDescriptor,
  found: PropertyDescriptor,
): PropertyDescriptor {
  if (slot.k === "f")
    return typeof found.value === "function"
      ? { ...found, value: converting(descriptor, slot, found.value as Method) }
      : found;
  const { configurable = false, enumerable = false } = found;
  let value: unknown = found.value;
  const accessor: PropertyDescriptor =
    "value" in found
      ? {
          configurable,
          enumerable,
          get: () => value,
          set: (next: unknown) => {
            value = next;
          },
        }
      : found;
  const set: unknown = Reflect.get(accessor, "set");
  return typeof set === "function"
    ? { ...accessor, set: converting(descriptor, slot, set as Method) }
    : found;
}

function inherited(target: object, name: string): PropertyDescriptor | null {
  let owner: object | null = target;
  while (owner != null) {
    const found = Object.getOwnPropertyDescriptor(owner, name);
    if (found != null) return found;
    owner = Object.getPrototypeOf(owner) as object | null;
  }
  return null;
}

function convertingClass(
  descriptor: Descriptor,
  name: string,
  Web: Class,
): Class {
  const prototype = Web.prototype as object;
  const slots = descriptor.slots.filter(
    (slot) => slot.owner === name && "checks" in slot,
  );
  const members = slots.filter((slot) => slot.k === "f" || slot.k === "s");
  for (const slot of members) {
    const found = inherited(prototype, slot.name);
    if (found != null)
      Reflect.defineProperty(
        prototype,
        slot.name,
        checked(descriptor, slot, found),
      );
  }
  const made = slots.find((slot) => slot.k === "c");
  return new Proxy(Web, {
    construct: (target, args: Array<unknown>, newTarget) => {
      const instance = Reflect.construct(
        target,
        made == null ? args : convertArguments(descriptor, made, args),
        newTarget,
      ) as object;
      for (const slot of members) {
        const own = Object.getOwnPropertyDescriptor(instance, slot.name);
        if (own != null)
          Reflect.defineProperty(
            instance,
            slot.name,
            checked(descriptor, slot, own),
          );
      }
      return instance;
    },
  });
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
        ? convertingClass(descriptor, owner, found as Class)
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
  if (descriptor == null) return target as NativeModule<Spec>;
  registerPermissions(
    descriptor,
    (member) => {
      const found: unknown = implementation?.[member];
      return typeof found === "function" ? found.bind(implementation) : null;
    },
    "granted",
  );
  const { slots } = descriptor;
  for (const [index, slot] of slots.entries()) {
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
            converting(descriptor, slot, value.bind(implementation) as Method),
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
        const setter = slots[index + 1];
        implementation[slot.name] =
          setter?.k === "s"
            ? convertArguments(descriptor, setter, [value])[0]
            : value;
      },
    });
  }
  return target as NativeModule<Spec>;
}
