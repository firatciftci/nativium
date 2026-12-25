import type { SNDocument } from "#renderer";
import { callbackRealms } from "#web/callback-realms";
import { JobVariable } from "#web/job-context";

export const documentRealms = new WeakMap<SNDocument, object>();
const realmDocuments = new WeakMap<object, SNDocument>();
export const documentLoads = new WeakMap<SNDocument, Array<Promise<void>>>();

export function setDocumentRealm(owner: SNDocument, global: object): void {
  documentRealms.set(owner, global);
  realmDocuments.set(global, owner);
}

export function realmDocument(global: object): SNDocument | null {
  return realmDocuments.get(global) ?? null;
}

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

export class Doubted {
  readonly global: object | null;

  constructor(global: object | null) {
    this.global = global;
  }
}

export const registration = {
  realmOf: (_callback: unknown): object | null => null,
};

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

export function currentRealm(): object | null {
  return incumbent.get() ?? null;
}

export function incumbentGlobal(): object {
  const current = currentRealm();
  return (current instanceof Doubted ? current.global : current) ?? globalThis;
}

export function isIncumbentDoubted(): boolean {
  return incumbent.get() instanceof Doubted;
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
          const registrar = callbackRealms.registering(callback);
          const id: unknown = Reflect.apply(schedule, globalThis, [
            typeof callback === "function"
              ? (...args: Array<unknown>): unknown => {
                  if (generation() === scheduled)
                    return callbackRealms.run(
                      callback,
                      registrar,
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
  callbackRealms.registering = registration.realmOf;
  callbackRealms.run = (callback, registrar, run) =>
    inRealm(registrar ?? globals.get(rootOf(callback)) ?? null, run);
}
