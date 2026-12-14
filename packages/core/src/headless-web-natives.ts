import type { HeadlessNatives } from "./native/types.ts";

export type HeadlessStub = Record<
  string,
  ((...args: Array<never>) => unknown) | (new (...args: Array<never>) => object)
>;

type Observe = (type: string, emit: (detail: unknown) => unknown) => () => void;

export function webStub(web: unknown): HeadlessStub | null {
  if (typeof web !== "object" || web == null) return null;
  const implementation: unknown = Reflect.get(web, "default");
  if (typeof implementation !== "object" || implementation == null) return null;
  return new Proxy(implementation, {
    get: (target, key): unknown =>
      Reflect.get(Reflect.has(target, key) ? target : web, key),
    has: (target, key) => Reflect.has(target, key) || Reflect.has(web, key),
  }) as HeadlessStub;
}

function missing(name: string, member: string): DOMException {
  return new DOMException(
    `${name}.${member} isn't available on the web; give defineModule("${name}") a web implementation`,
    "NotSupportedError",
  );
}

export function webNatives(
  builtIns: Record<string, HeadlessStub> = {},
): HeadlessNatives {
  const stubs = new Map<string, HeadlessStub>();
  const emitters = new Map<
    string,
    (event: string, detail: unknown) => unknown
  >();
  const stops = new Map<string, () => void>();
  return {
    bind: (name, _descriptor, emit, web) => {
      emitters.set(name, emit);
      const stub = builtIns[name] ?? webStub(web);
      if (stub != null) stubs.set(name, stub);
      return stub != null;
    },
    call: (name, member, args) => {
      const stub = stubs.get(name);
      const body: unknown = stub?.[member];
      if (typeof body !== "function") throw missing(name, member);
      return Reflect.apply(body, stub, args) as unknown;
    },
    get: (name, member) => {
      const stub = stubs.get(name);
      const value: unknown = stub?.[member];
      return typeof value === "function"
        ? (Reflect.apply(value, stub, []) as unknown)
        : value;
    },
    set: (name, member, value) => {
      const stub = stubs.get(name);
      if (stub != null) Reflect.set(stub, member, value);
    },
    observe: (name, member, isActive) => {
      const key = `${name}.${member}`;
      stops.get(key)?.();
      stops.delete(key);
      const stub = stubs.get(name);
      const observe: unknown = stub?.observe;
      if (!isActive || typeof observe !== "function") return;
      stops.set(
        key,
        (observe as Observe).call(stub, member, (detail) =>
          emitters.get(name)?.(member, detail),
        ),
      );
    },
    construct: (name, owner) => {
      throw new DOMException(
        `${name}.${owner} isn't available in workers`,
        "NotSupportedError",
      );
    },
  };
}
