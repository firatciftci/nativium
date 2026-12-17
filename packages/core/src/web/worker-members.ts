import { handlerAccessor } from "./events.ts";
import { idl, replaceable, slotted } from "./idl.ts";

type Callback = (...args: Array<unknown>) => unknown;

const METHODS: Record<string, number> = {
  atob: 1,
  btoa: 1,
  clearInterval: 0,
  clearTimeout: 0,
  createImageBitmap: 1,
  fetch: 1,
  importScripts: 0,
  queueMicrotask: 1,
  reportError: 1,
  setInterval: 1,
  setTimeout: 1,
  structuredClone: 1,
};
const READ_ONLY = [
  "caches",
  "crypto",
  "fonts",
  "indexedDB",
  "isSecureContext",
  "location",
  "navigator",
  "self",
  "trustedTypes",
];
const REPLACEABLE = ["origin", "performance", "scheduler"];
const HANDLERS = [
  "onerror",
  "onlanguagechange",
  "onrejectionhandled",
  "onunhandledrejection",
];
const FRAME = 1000 / 60;

function named<T extends object>(value: T, name: string, length: number): T {
  Object.defineProperties(value, {
    name: { value: name, configurable: true },
    length: { value: length, configurable: true },
  });
  return value;
}

function method(name: string, length: number, body: Callback): Callback {
  const wrapped = {
    [name](...args: Array<unknown>): unknown {
      return Reflect.apply(body, globalThis, args);
    },
  }[name];
  return named(wrapped as Callback, name, length);
}

function reader(name: string, read: () => unknown): () => unknown {
  return named((): unknown => read(), `get ${name}`, 0);
}

function take(name: string): (() => unknown) | null {
  const own = Object.getOwnPropertyDescriptor(globalThis, name);
  if (own == null) return null;
  Reflect.deleteProperty(globalThis, name);
  const { get, value } = own as {
    get?: (this: void) => unknown;
    value?: unknown;
  };
  if (get != null) return (): unknown => Reflect.apply(get, globalThis, []);
  return () => value;
}

const WORKER_LOCATION = Symbol("WorkerLocation");
type Address = Pick<
  URL,
  | "hash"
  | "host"
  | "hostname"
  | "href"
  | "origin"
  | "pathname"
  | "port"
  | "protocol"
  | "search"
>;

const locations = slotted<Address>();

export class WorkerLocation {
  constructor(token?: unknown, url?: Address) {
    if (token !== WORKER_LOCATION || url == null)
      throw new TypeError(
        "Failed to construct 'WorkerLocation': Illegal constructor",
      );
    locations.slots.set(this, url);
  }

  get href(): string {
    return locations.slot(this).href;
  }

  get origin(): string {
    return locations.slot(this).origin;
  }

  get protocol(): string {
    return locations.slot(this).protocol;
  }

  get host(): string {
    return locations.slot(this).host;
  }

  get hostname(): string {
    return locations.slot(this).hostname;
  }

  get port(): string {
    return locations.slot(this).port;
  }

  get pathname(): string {
    return locations.slot(this).pathname;
  }

  get search(): string {
    return locations.slot(this).search;
  }

  get hash(): string {
    return locations.slot(this).hash;
  }

  toString(): string {
    return locations.slot(this).href;
  }
}

idl(WorkerLocation);

export function workerLocation(url: Address): WorkerLocation {
  return new WorkerLocation(WORKER_LOCATION, url);
}

function failure(name: string): string {
  return `Failed to execute '${name}' on 'DedicatedWorkerGlobalScope': `;
}

function animationFrames(
  report: (error: unknown) => void,
): Record<string, Callback> {
  const pending = new Map<number, Callback>();
  const state = { next: 0, isScheduled: false, time: -FRAME };
  function schedule(): void {
    state.isScheduled = true;
    setTimeout(run, Math.max(1, FRAME - (performance.now() % FRAME)));
  }
  function run(): void {
    const time = Math.floor(performance.now() / FRAME) * FRAME;
    if (time <= state.time) {
      schedule();
      return;
    }
    state.isScheduled = false;
    state.time = time;
    const batch = [...pending.values()];
    pending.clear();
    for (const callback of batch)
      try {
        Reflect.apply(callback, globalThis, [time]);
      } catch (error) {
        report(error);
      }
  }
  return {
    requestAnimationFrame(...args: Array<unknown>): number {
      if (args.length === 0)
        throw new TypeError(
          `${failure("requestAnimationFrame")}1 argument required, but only 0 present.`,
        );
      const [callback] = args;
      if (typeof callback !== "function")
        throw new TypeError(
          `${failure("requestAnimationFrame")}parameter 1 is not of type 'Function'.`,
        );
      state.next += 1;
      pending.set(state.next, callback as Callback);
      if (!state.isScheduled) schedule();
      return state.next;
    },
    cancelAnimationFrame(...args: Array<unknown>): void {
      if (args.length === 0)
        throw new TypeError(
          `${failure("cancelAnimationFrame")}1 argument required, but only 0 present.`,
        );
      pending.delete(Number(args[0]) >>> 0);
    },
  };
}

function scopeDescriptors(
  values: Record<string, unknown>,
): PropertyDescriptorMap {
  const read = (name: string): (() => unknown) | null => {
    const taken = take(name);
    return Object.hasOwn(values, name) ? () => values[name] : taken;
  };
  const descriptors: PropertyDescriptorMap = {};
  for (const [name, length] of Object.entries(METHODS)) {
    const isLazy =
      !Object.hasOwn(values, name) &&
      Object.getOwnPropertyDescriptor(globalThis, name)?.get != null;
    const get = read(name);
    const value =
      isLazy && get != null
        ? (...args: Array<unknown>): unknown =>
            Reflect.apply(get() as Callback, globalThis, args)
        : get?.();
    if (typeof value === "function")
      descriptors[name] = {
        value: method(name, length, value as Callback),
        writable: true,
        enumerable: true,
        configurable: true,
      };
  }
  for (const name of READ_ONLY) {
    const get = read(name);
    if (get != null)
      descriptors[name] = {
        get: reader(name, get),
        enumerable: true,
        configurable: true,
      };
  }
  for (const name of REPLACEABLE) {
    const get = read(name);
    if (get != null) descriptors[name] = replaceable(globalThis, name, get);
  }
  for (const name of HANDLERS) {
    Reflect.deleteProperty(globalThis, name);
    descriptors[name] = handlerAccessor(name, "");
  }
  return descriptors;
}

type OwnMembers = {
  name: string;
  handlers: Array<string>;
  report: ((error: unknown) => void) | null;
};

function shapeOwn({ name, handlers, report }: OwnMembers): void {
  for (const handler of handlers) {
    Reflect.deleteProperty(globalThis, handler);
    Object.defineProperty(
      globalThis,
      handler,
      handlerAccessor(handler, "", globalThis),
    );
  }
  Reflect.deleteProperty(globalThis, "name");
  Object.defineProperty(
    globalThis,
    "name",
    replaceable(globalThis, "name", () => name),
  );
  const own: Record<string, unknown> =
    report == null ? {} : { ...animationFrames(report) };
  for (const key of ["postMessage", "close"]) {
    const value: unknown = Reflect.get(globalThis, key);
    if (typeof value === "function") own[key] = value;
  }
  for (const [key, value] of Object.entries(own))
    Object.defineProperty(globalThis, key, {
      value: method(key, key === "close" ? 0 : 1, value as Callback),
      writable: true,
      enumerable: true,
      configurable: true,
    });
}

export function shapeWorkerScope(
  prototype: object,
  values: Record<string, unknown>,
  own: OwnMembers | null,
): void {
  Object.defineProperties(prototype, scopeDescriptors(values));
  for (const name of [
    "addEventListener",
    "removeEventListener",
    "dispatchEvent",
  ])
    Reflect.deleteProperty(globalThis, name);
  if (own != null) shapeOwn(own);
}
