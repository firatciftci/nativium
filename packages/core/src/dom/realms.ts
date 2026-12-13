import type { SNDocument } from "#renderer";
import { callbackRealms } from "#web/events";

export const documentRealms = new WeakMap<SNDocument, object>();
export const documentLoads = new WeakMap<SNDocument, Array<Promise<void>>>();

const SCHEDULERS = [
  "setTimeout",
  "setInterval",
  "setImmediate",
  "queueMicrotask",
  "requestAnimationFrame",
  "requestIdleCallback",
];

const globals = new WeakMap<object, object>();
const incumbent: { global: object | null } = { global: null };

function rootOf(value: object): object {
  let current = value;
  for (;;) {
    const next = Object.getPrototypeOf(current) as object | null;
    if (next == null) return current;
    current = next;
  }
}

export function inRealm<T>(global: object | null, run: () => T): T {
  const previous = incumbent.global;
  incumbent.global = global;
  try {
    return run();
  } finally {
    incumbent.global = previous;
  }
}

export function incumbentGlobal(): object {
  return incumbent.global ?? globalThis;
}

export function schedulers(global: object): PropertyDescriptorMap {
  const descriptors: PropertyDescriptorMap = {};
  for (const name of SCHEDULERS) {
    const schedule: unknown = Reflect.get(globalThis, name);
    if (typeof schedule !== "function") continue;
    descriptors[name] = {
      configurable: true,
      enumerable: true,
      writable: true,
      value: {
        [name]: (callback: unknown, ...rest: Array<unknown>): unknown =>
          Reflect.apply(schedule, globalThis, [
            typeof callback === "function"
              ? (...args: Array<unknown>): unknown =>
                  callbackRealms.run(
                    callback,
                    (): unknown =>
                      Reflect.apply(callback, global, args) as unknown,
                  )
              : callback,
            ...rest,
          ]),
      }[name],
    };
  }
  return descriptors;
}

export function addRealm(global: object): void {
  const intrinsic: unknown = Reflect.get(global, "Object");
  if (typeof intrinsic !== "function") return;
  globals.set(Reflect.get(intrinsic, "prototype") as object, global);
  callbackRealms.run = (callback, run) =>
    inRealm(globals.get(rootOf(callback)) ?? null, run);
}
