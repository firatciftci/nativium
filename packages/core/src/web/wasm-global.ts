import { nativeHost } from "#connection";
import { registerLazyHostType } from "./host-types.ts";
import { part } from "./parts.ts";

export function installWebAssembly(): void {
  for (const name of ["WebAssembly.Module", "WebAssembly.Memory"])
    registerLazyHostType(name, () => Reflect.get(globalThis, "WebAssembly"));
  const original: unknown = Reflect.get(globalThis, "WebAssembly");
  const settle = (value: unknown): void => {
    if (value === undefined) {
      Reflect.deleteProperty(globalThis, "WebAssembly");
      return;
    }
    Object.defineProperty(globalThis, "WebAssembly", {
      value,
      writable: true,
      configurable: true,
    });
  };
  Object.defineProperty(globalThis, "WebAssembly", {
    get: () => {
      const factory = nativeHost()?.wasm?.() ?? null;
      if (factory == null) {
        settle(original);
        return original;
      }
      const isWindow = typeof Reflect.get(globalThis, "document") === "object";
      const namespace = part("wasm").createWebAssembly(factory, isWindow);
      settle(namespace);
      return namespace;
    },
    set: settle,
    configurable: true,
  });
}
