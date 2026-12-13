import type { Runtime } from "./runtime.ts";
import { isObject, toIndex, valueTypeName } from "./convert.ts";
import { CREATE, STATUS } from "./host.ts";

type FuncType = { params: Array<string>; results: Array<string> };

const EXCEPTION = "WebAssembly.Exception";

type Raw = new (...args: Array<unknown>) => object;
type Handled = Raw & { handle: (value: unknown) => number | undefined };

function parameters(descriptor: unknown): Array<string> {
  const context = "WebAssembly.Tag()";
  if (!isObject(descriptor))
    throw new TypeError(`${context}: Argument 0 must be a tag type`);
  const list: unknown = Reflect.get(descriptor, "parameters");
  if (
    !isObject(list) ||
    typeof Reflect.get(list, Symbol.iterator) !== "function"
  )
    throw new TypeError(
      `${context}: Argument 0 must be a tag type with 'parameters'`,
    );
  const types: Array<string> = [];
  for (const [index, name] of [...(list as Iterable<unknown>)].entries()) {
    const type = valueTypeName(String(name));
    if (type == null)
      throw new TypeError(
        `${context}: Argument 0 parameter type at index #${index} must be a value type`,
      );
    types.push(type);
  }
  return types;
}

export function createExceptions(runtime: Runtime): {
  RawTag: Handled & {
    of: (handle: number) => object;
    type: (handle: number) => FuncType;
  };
  RawException: Handled;
  jsTag: object;
} {
  const { host } = runtime;

  class RawTag {
    static readonly #known = new Map<number, RawTag>();

    static handle(value: unknown): number | undefined {
      return isObject(value) && #handle in value ? value.#handle : undefined;
    }

    static of(handle: number): RawTag {
      return RawTag.#known.get(handle) ?? new RawTag(CREATE, handle);
    }

    static type(handle: number): FuncType {
      return runtime.json<FuncType>(host.tagType(handle));
    }

    static #create(descriptor: unknown): number {
      const handle = host.tagNew(parameters(descriptor).join(","));
      if (handle === 0)
        throw new TypeError(`WebAssembly.Tag(): ${host.text()}`);
      return handle;
    }

    readonly #handle: number;

    constructor(...args: Array<unknown>) {
      this.#handle =
        args[0] === CREATE ? Number(args[1]) : RawTag.#create(args[0]);
      RawTag.#known.set(this.#handle, this);
    }
  }

  const jsTagHandle = host.jsTag();
  const jsTag = RawTag.of(jsTagHandle);

  const tagArgument = (value: unknown, context: string): number => {
    const handle = RawTag.handle(value);
    if (handle == null)
      throw new TypeError(`${context}: Argument 0 must be a WebAssembly.Tag`);
    return handle;
  };

  const lifetimes = new FinalizationRegistry<number>((handle) => {
    RawException.collect(handle);
  });

  class RawException {
    static readonly #known = new Map<number, WeakRef<RawException>>();

    static handle(value: unknown): number | undefined {
      return isObject(value) && #handle in value ? value.#handle : undefined;
    }

    static of(handle: number): RawException {
      return (
        RawException.#known.get(handle)?.deref() ??
        new RawException(CREATE, handle)
      );
    }

    static collect(handle: number): void {
      if (RawException.#known.get(handle)?.deref() != null) return;
      RawException.#known.delete(handle);
      host.release(handle);
    }

    static #check(value: unknown, context: string): RawException {
      if (!isObject(value) || !(#handle in value))
        throw new TypeError(
          `${context}: Receiver is not a WebAssembly.Exception`,
        );
      return value;
    }

    static #create(args: Array<unknown>): number {
      const context = `${EXCEPTION}()`;
      const [tag, payload] = args;
      const handle = RawTag.handle(tag);
      if (handle == null)
        throw new TypeError(`${context}: Argument 0 must be a WebAssembly tag`);
      if (handle === jsTagHandle)
        throw new TypeError(
          `${context}: Argument 0 cannot be WebAssembly.JSTag`,
        );
      if (
        !isObject(payload) ||
        typeof Reflect.get(payload, Symbol.iterator) !== "function"
      )
        throw new TypeError(
          `${context}: Exception values must be an iterable object`,
        );
      const values = [...(payload as Iterable<unknown>)];
      const { params } = RawTag.type(handle);
      if (values.length !== params.length)
        throw new TypeError(
          `${context}: Number of exception values does not match signature length`,
        );
      const base = runtime.reserve(Math.max(params.length, 1));
      try {
        for (const [index, type] of params.entries())
          runtime.write(base + index, type, values[index]);
        const exception = host.exceptionNew(handle, base);
        if (exception === 0) runtime.fail(STATUS.type);
        return exception;
      } finally {
        runtime.restore(base);
      }
    }

    readonly #handle: number;
    #tag = 0;

    constructor(...args: Array<unknown>) {
      this.#handle =
        args[0] === CREATE ? Number(args[1]) : RawException.#create(args);
      RawException.#known.set(this.#handle, new WeakRef(this));
      lifetimes.register(this, this.#handle);
      const options = args[2];
      if (
        args[0] !== CREATE &&
        isObject(options) &&
        Reflect.get(options, "traceStack") === true
      ) {
        Object.defineProperty(this, "stack", {
          value: new Error("WebAssembly.Exception").stack ?? "",
          writable: true,
          configurable: true,
        });
      }
    }

    #tagHandle(): number {
      if (this.#tag === 0) this.#tag = host.exceptionTag(this.#handle);
      return this.#tag;
    }

    get stack(): unknown {
      return undefined;
    }

    getArg(tag: unknown, index: unknown): unknown {
      const context = `${EXCEPTION}.getArg()`;
      const exception = RawException.#check(this, context);
      const handle = tagArgument(tag, context);
      if (handle !== exception.#tagHandle())
        throw new TypeError(
          `${context}: First argument does not match the exception tag`,
        );
      const position = toIndex(index, context);
      const { params } = RawTag.type(handle);
      const type = params[position];
      if (type == null) throw new RangeError(`${context}: Index out of range`);
      const base = runtime.reserve(1);
      try {
        const status = host.exceptionGet(exception.#handle, position, base);
        if (status !== STATUS.ok) runtime.fail(status);
        return runtime.read(base, type);
      } finally {
        runtime.restore(base);
      }
    }

    is(tag: unknown): boolean {
      const context = `${EXCEPTION}.is()`;
      const exception = RawException.#check(this, context);
      return tagArgument(tag, context) === exception.#tagHandle();
    }
  }

  runtime.exceptionHandle = (value) => RawException.handle(value);
  runtime.exceptionOf = (handle) => RawException.of(handle);
  return { RawTag, RawException, jsTag };
}
