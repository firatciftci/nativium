import { nativeHost } from "#connection";
import { hasFamily } from "#native/linked";
import { registerLazyHostType } from "./host-types.ts";
import { part } from "./parts.ts";

const TRAPS = [
  "defineProperty",
  "deleteProperty",
  "get",
  "getOwnPropertyDescriptor",
  "getPrototypeOf",
  "has",
  "isExtensible",
  "ownKeys",
  "preventExtensions",
  "set",
  "setPrototypeOf",
] as const;

export function installWebAssembly(): void {
  if (nativeHost()?.wasm == null || !hasFamily("wasm")) return;
  const original: unknown = Reflect.get(globalThis, "WebAssembly");
  const target = {};
  let isLoaded = false;
  let namespace: object | undefined;
  const load = (): void => {
    if (isLoaded) return;
    isLoaded = true;
    const factory = nativeHost()?.wasm?.() ?? null;
    if (factory == null) {
      if (Reflect.get(globalThis, "WebAssembly") !== namespace) return;
      if (original === undefined)
        Reflect.deleteProperty(globalThis, "WebAssembly");
      else Reflect.set(globalThis, "WebAssembly", original);
      return;
    }
    const isWindow = typeof Reflect.get(globalThis, "document") === "object";
    const loaded = part("wasm").createWebAssembly(factory, isWindow);
    Object.defineProperties(target, Object.getOwnPropertyDescriptors(loaded));
  };
  const handler: ProxyHandler<object> = {};
  for (const trap of TRAPS)
    Reflect.set(handler, trap, (...args: Array<unknown>) => {
      load();
      return Reflect.apply(Reflect[trap], undefined, args) as unknown;
    });
  namespace = new Proxy(target, handler);
  for (const name of ["WebAssembly.Module", "WebAssembly.Memory"])
    registerLazyHostType(name, load);
  Object.defineProperty(globalThis, "WebAssembly", {
    value: namespace,
    writable: true,
    configurable: true,
  });
}
