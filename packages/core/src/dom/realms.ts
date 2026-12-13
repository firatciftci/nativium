import type { SNDocument } from "#renderer";
import { callbackRealms } from "#web/events";
import { JobVariable } from "#web/job-context";

export const documentRealms = new WeakMap<SNDocument, object>();
export const documentLoads = new WeakMap<SNDocument, Array<Promise<void>>>();

export function delayLoad(owner: SNDocument, run: Promise<void>): void {
  const delays = documentLoads.get(owner);
  if (delays == null) documentLoads.set(owner, [run]);
  else delays.push(run);
}

const SCHEDULERS = [
  "setTimeout",
  "setInterval",
  "setImmediate",
  "queueMicrotask",
  "requestAnimationFrame",
  "requestIdleCallback",
];

const globals = new WeakMap<object, object>();
const incumbent = new JobVariable<object | null>();

function rootOf(value: object): object {
  let current = value;
  for (;;) {
    const next = Object.getPrototypeOf(current) as object | null;
    if (next == null) return current;
    current = next;
  }
}

export function inRealm<T>(global: object | null, run: () => T): T {
  return incumbent.run(global, run);
}

export function incumbentGlobal(): object {
  return incumbent.get() ?? globalThis;
}

const windowProxies = new WeakMap<object, object>();

export function setWindowProxy(global: object, proxy: object): void {
  windowProxies.set(global, proxy);
}

export function windowProxyOf(global: object): object {
  return windowProxies.get(global) ?? global;
}

export function incumbentWindow(): object {
  return windowProxyOf(incumbentGlobal());
}

export function schedulers(
  global: object,
  generation: () => number,
): PropertyDescriptorMap {
  const descriptors: PropertyDescriptorMap = {};
  for (const name of SCHEDULERS) {
    const schedule: unknown = Reflect.get(globalThis, name);
    if (typeof schedule !== "function") continue;
    descriptors[name] = {
      configurable: true,
      enumerable: true,
      writable: true,
      value: {
        [name]: (callback: unknown, ...rest: Array<unknown>): unknown => {
          const scheduled = generation();
          const id: unknown = Reflect.apply(schedule, globalThis, [
            typeof callback === "function"
              ? (...args: Array<unknown>): unknown => {
                  if (generation() === scheduled)
                    return callbackRealms.run(
                      callback,
                      (): unknown =>
                        Reflect.apply(callback, global, args) as unknown,
                    );
                  if (name === "setInterval") clearInterval(id as number);
                  return undefined;
                }
              : callback,
            ...rest,
          ]);
          return id;
        },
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
