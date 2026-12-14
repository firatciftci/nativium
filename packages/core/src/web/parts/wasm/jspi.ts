import { looksNative } from "#web/idl";
import type { Callable } from "./convert.ts";
import type { Runtime } from "./runtime.ts";
import { isObject } from "./convert.ts";

export function createJspi(runtime: Runtime): {
  RawSuspending: new (target: unknown) => object;
  suspending: (value: unknown) => Callable | undefined;
  promising: (value: unknown) => Callable;
} {
  class RawSuspending {
    static target(this: void, value: unknown): Callable | undefined {
      return isObject(value) && #target in value ? value.#target : undefined;
    }

    readonly #target: Callable;

    constructor(target: unknown) {
      if (typeof target !== "function")
        throw new TypeError(
          "WebAssembly.Suspending(): Argument 0 must be a function",
        );
      this.#target = target as Callable;
    }
  }

  const promising = (value: unknown): Callable => {
    if (typeof value !== "function")
      throw new TypeError(
        "WebAssembly.promising(): Argument 0 must be a function",
      );
    const handle = runtime.functionHandle(value);
    if (handle == null)
      throw new TypeError(
        "WebAssembly.promising(): Argument 0 must be a WebAssembly exported function",
      );
    const wrapper = async function (...args: Array<unknown>): Promise<unknown> {
      return runtime.promising(handle, args);
    };
    Object.defineProperty(wrapper, "length", { value: value.length });
    looksNative(wrapper, value.name);
    return wrapper;
  };

  return { RawSuspending, suspending: RawSuspending.target, promising };
}
