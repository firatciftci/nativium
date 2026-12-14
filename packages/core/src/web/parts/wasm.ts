import { registerHostType } from "#web/host-types";
import { looksNative } from "#web/idl";
import { isCrossOriginIsolated } from "#web/isolation";
import type { Callable } from "./wasm/convert.ts";
import type { WasmFactory } from "./wasm/host.ts";
import type { FuncType } from "./wasm/runtime.ts";
import { copyBytes, headerError } from "./wasm/binary.ts";
import {
  defaultValue,
  enforceRange,
  isObject,
  tableTypeName,
  toIndex,
  valueTypeName,
} from "./wasm/convert.ts";
import { createExceptions } from "./wasm/exceptions.ts";
import { CREATE, detach, IMPORT_JS, STATUS } from "./wasm/host.ts";
import { createJspi } from "./wasm/jspi.ts";
import { Runtime } from "./wasm/runtime.ts";
import { STRING_BUILTINS, stringBuiltins } from "./wasm/strings.ts";

export type { WasmFactory, WasmHost } from "./wasm/host.ts";

type Limits = { minimum: number; maximum?: number; address: "i32" | "i64" };
type GlobalType = { value: string; mutable: boolean };
type ExternType =
  | { kind: "function"; type: FuncType }
  | { kind: "memory"; type: Limits & { shared: boolean } }
  | { kind: "table"; type: Limits & { element: string } }
  | { kind: "global"; type: GlobalType }
  | { kind: "tag"; type: FuncType };
type ImportEntry = ExternType & {
  module: string;
  name: string;
  offset?: number;
};
type ExportEntry = ExternType & { name: string; index?: number };
type Description = {
  imports: Array<ImportEntry>;
  exports: Array<ExportEntry>;
  size: number;
};
type Compiled = {
  handle: number;
  description: Description;
  provided: Array<boolean>;
  options: CompileOptions;
};
type CompileOptions = { strings: boolean; constants: string | null };
type ErrorType = new (message: string) => Error;
type Raw = new (...args: Array<unknown>) => object;
type Exports = Record<string, unknown>;

const MAX_PAGES = 65_536;
const MAX_TABLE = 10_000_000;
const MAIN_THREAD_LIMIT = 8 * 1024 * 1024;
const OFF_THREAD = 128 * 1024;
const UNLIMITED_FLAG =
  "use the flag `--enable-features=WebAssemblyUnlimitedSyncCompilation`.";
const STREAMING = "Failed to execute 'compile' on 'WebAssembly': ";

function named<T>(name: string, value: T): T {
  Object.defineProperty(value, "name", { value: name });
  return value;
}

function defineError(name: string): ErrorType {
  const holder: { type?: unknown } = {};
  const type = named(
    name,
    function (this: void, message?: unknown, options?: unknown): Error {
      const target: unknown = new.target;
      return Reflect.construct(
        Error,
        options === undefined ? [message] : [message, options],
        (target ?? holder.type) as Raw,
      ) as Error;
    },
  );
  holder.type = type;
  Object.setPrototypeOf(type, Error);
  const prototype = Object.create(Error.prototype) as object;
  Object.defineProperties(prototype, {
    constructor: { value: type, writable: true, configurable: true },
    name: { value: name, writable: true, configurable: true },
    message: { value: "", writable: true, configurable: true },
  });
  Object.defineProperties(type, {
    prototype: { value: prototype, writable: false },
    length: { value: 1 },
  });
  looksNative(type, name);
  const result: unknown = type;
  return result as ErrorType;
}

function exposeMembers(prototype: object): void {
  for (const key of Object.getOwnPropertyNames(prototype)) {
    const descriptor = Object.getOwnPropertyDescriptor(prototype, key);
    if (key === "constructor" || descriptor == null) continue;
    const members: Array<[string, unknown]> = [
      ["", Reflect.get(descriptor, "value")],
      ["get ", Reflect.get(descriptor, "get")],
      ["set ", Reflect.get(descriptor, "set")],
    ];
    for (const [part, value] of members)
      if (typeof value === "function") looksNative(value, `${part}${key}`);
    Object.defineProperty(prototype, key, { ...descriptor, enumerable: true });
  }
}

function expose(raw: Raw, name: string, length = 1): Raw {
  const label = `WebAssembly.${name}`;
  const holder: { type?: unknown } = {};
  const type = named(
    name,
    function (this: void, ...args: Array<unknown>): object {
      const target: unknown = new.target;
      if (target === undefined)
        throw new TypeError(`${label}(): ${label} must be invoked with 'new'`);
      return Reflect.construct(
        raw,
        args,
        (target === holder.type ? raw : target) as Raw,
      );
    },
  );
  holder.type = type;
  const prototype = raw.prototype as object;
  Object.defineProperties(type, {
    prototype: { value: prototype, writable: false },
    length: { value: length },
  });
  Object.defineProperty(prototype, "constructor", {
    value: type,
    writable: true,
    configurable: true,
  });
  exposeMembers(prototype);
  Object.defineProperty(prototype, Symbol.toStringTag, {
    value: label,
    configurable: true,
  });
  looksNative(type, name);
  const result: unknown = type;
  return result as Raw;
}

function defineMethods(
  target: object,
  methods: Record<string, Callable>,
): void {
  for (const [name, method] of Object.entries(methods)) {
    looksNative(method, name);
    Object.defineProperty(target, name, {
      value: method,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
}

function bufferArgument(source: unknown, context: string): Uint8Array {
  const bytes = copyBytes(source);
  if (bytes == null)
    throw new TypeError(`${context}: Argument 0 must be a buffer source`);
  return bytes;
}

async function later<T>(run: () => T): Promise<T> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
  return run();
}

const NO_OPTIONS: CompileOptions = { strings: false, constants: null };
const STRING_MODULE = "wasm:js-string";
const EXTERN_TYPES = new Set(["ref null extern", "ref extern"]);

function compileOptions(value: unknown): CompileOptions {
  if (!isObject(value)) return NO_OPTIONS;
  const builtins: unknown = Reflect.get(value, "builtins");
  const constants: unknown = Reflect.get(value, "importedStringConstants");
  const names =
    isObject(builtins) &&
    typeof Reflect.get(builtins, Symbol.iterator) === "function"
      ? [...(builtins as Iterable<unknown>)]
      : [];
  return {
    strings: names.includes("js-string"),
    constants: typeof constants === "string" ? constants : null,
  };
}

function at(entry: ImportEntry): string {
  return entry.offset == null ? "" : ` @+${entry.offset}`;
}

function provision(
  description: Description,
  options: CompileOptions,
): Array<boolean | string> {
  return description.imports.map((entry, index) => {
    const builtin =
      options.strings && entry.module === STRING_MODULE
        ? STRING_BUILTINS.get(entry.name)
        : undefined;
    if (builtin != null)
      return entry.kind === "function" &&
        JSON.stringify(entry.type) === JSON.stringify(builtin)
        ? true
        : `Imported builtin function "${STRING_MODULE}" "${entry.name}" has incorrect signature${at(entry)}`;
    if (entry.module !== options.constants) return false;
    return entry.kind === "global" &&
      !entry.type.mutable &&
      EXTERN_TYPES.has(entry.type.value)
      ? true
      : `String constant import #${index} "${entry.name}" must be an immutable global subtyping externref${at(entry)}`;
  });
}

function limits(
  descriptor: object,
  context: string,
  upper: number,
): { initial: number; maximum: number; isIndex64: boolean } {
  const isIndex64 = Reflect.get(descriptor, "address") === "i64";
  const initial: unknown = Reflect.get(descriptor, "initial");
  if (initial === undefined)
    throw new TypeError(`${context}: Property 'initial' is required`);
  const minimum = enforceRange(initial, context, "initial", upper);
  const maximumValue: unknown = Reflect.get(descriptor, "maximum");
  if (maximumValue === undefined)
    return { initial: minimum, maximum: -1, isIndex64 };
  const maximum = enforceRange(maximumValue, context, "maximum", upper);
  if (maximum < minimum)
    throw new RangeError(
      `${context}: Property 'maximum': value ${maximum} is below the lower bound ${minimum}`,
    );
  return { initial: minimum, maximum, isIndex64 };
}

function receiverError(context: string, name: string): TypeError {
  return new TypeError(`${context}: Receiver is not a WebAssembly.${name}`);
}

const growing = new WeakSet<object>();
const owners = new WeakMap<object, (length: number) => boolean>();

function growThrough(
  buffer: object,
  resize: ((length: number) => boolean) | null,
): void {
  if (resize == null) return;
  owners.set(buffer, resize);
  const prototype: unknown = Object.getPrototypeOf(buffer);
  if (!isObject(prototype) || growing.has(prototype)) return;
  growing.add(prototype);
  const isShared =
    Object.prototype.toString.call(buffer) === "[object SharedArrayBuffer]";
  const [name, label] = isShared
    ? ["grow", "SharedArrayBuffer.prototype.grow"]
    : ["resize", "ArrayBuffer.prototype.resize"];
  const original: unknown = Reflect.get(prototype, name);
  const method = {
    [name](this: object, length: unknown): void {
      const resize = owners.get(this);
      if (resize == null) {
        Reflect.apply(original as Callable, this, [length]);
        return;
      }
      if (!resize(Number(length)))
        throw new RangeError(`${label}: Invalid length parameter`);
    },
  }[name];
  if (method == null) return;
  looksNative(method, name);
  Object.defineProperty(prototype, name, { value: method });
}

export function createWebAssembly(
  factory: WasmFactory,
  isWindow: boolean,
): object {
  const CompileError = defineError("CompileError");
  const LinkError = defineError("LinkError");
  const RuntimeError = defineError("RuntimeError");
  const SuspendError = defineError("SuspendError");
  const runtime = new Runtime(factory, RuntimeError, SuspendError, !isWindow);
  const { host } = runtime;
  const { internal } = factory;
  const forward = (name: string): Callable | null =>
    internal?.isCaller() === true
      ? (Reflect.get(internal.namespace, name) as Callable)
      : null;

  const finish = (
    handle: number,
    context: string,
    options: CompileOptions,
  ): Compiled => {
    const description = runtime.json<Description>(host.describe(handle));
    const provided = provision(description, options);
    const error = provided.find((value) => typeof value === "string");
    if (error != null) {
      host.release(handle);
      throw new CompileError(`${context}: ${error}`);
    }
    return { handle, description, provided: provided.map(Boolean), options };
  };

  const compile = (
    bytes: Uint8Array,
    context: string,
    options = NO_OPTIONS,
  ): Compiled => {
    const header = headerError(bytes);
    if (header != null) throw new CompileError(`${context}: ${header}`);
    const handle = host.compile(bytes);
    if (handle === 0) throw new CompileError(`${context}: ${host.text()}`);
    return finish(handle, context, options);
  };

  const compileLater = async (
    bytes: Uint8Array,
    context: string,
    options = NO_OPTIONS,
  ): Promise<Compiled> => {
    if (bytes.length < OFF_THREAD || headerError(bytes) != null)
      return later(() => compile(bytes, context, options));
    const job = host.compileStart(bytes);
    for (;;) {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
      const handle = host.compilePoll(job);
      if (handle === 0) throw new CompileError(`${context}: ${host.text()}`);
      if (handle > 0) return finish(handle, context, options);
    }
  };

  const scratch = <T>(run: (base: number) => T): T => {
    const base = runtime.reserve(1);
    try {
      return run(base);
    } finally {
      runtime.restore(base);
    }
  };

  const check = (status: number): void => {
    if (status !== STATUS.ok) runtime.fail(status);
  };

  class RawModule {
    static compiled(value: unknown, context: string): Compiled {
      if (!isObject(value) || !(#compiled in value))
        throw new TypeError(
          `${context}: Argument 0 must be a WebAssembly.Module`,
        );
      return value.#compiled;
    }

    static is(value: unknown): boolean {
      return isObject(value) && #compiled in value;
    }

    static adopt(handle: number, options: CompileOptions): RawModule {
      return new RawModule(CREATE, finish(handle, "", options));
    }

    readonly #compiled!: Compiled;

    constructor(...args: Array<unknown>) {
      if (args[0] === CREATE) {
        this.#compiled = args[1] as Compiled;
        return;
      }
      const native = forward("Module");
      if (native != null) return Reflect.construct(native, args) as RawModule;
      const context = "WebAssembly.Module()";
      const bytes = bufferArgument(args[0], context);
      if (isWindow && bytes.length > MAIN_THREAD_LIMIT)
        throw new RangeError(
          `WebAssembly.Compile is disallowed on the main thread, if the buffer size is larger than 8MB. Use WebAssembly.compile, compile on a worker thread, or ${UNLIMITED_FLAG}`,
        );
      this.#compiled = compile(bytes, context, compileOptions(args[1]));
    }
  }

  class RawMemory {
    static readonly #known = new Map<number, RawMemory>();

    static handle(value: unknown): number | undefined {
      return isObject(value) && #handle in value ? value.#handle : undefined;
    }

    static of(handle: number): RawMemory {
      return RawMemory.#known.get(handle) ?? new RawMemory(CREATE, handle);
    }

    static refresh(): void {
      for (const memory of RawMemory.#known.values()) {
        const buffer = memory.#buffer;
        if (
          buffer == null ||
          memory.#isShared ||
          memory.#isResizable ||
          host.memoryBuffer(memory.#handle).byteLength === buffer.byteLength
        ) {
          continue;
        }

        detach(host, buffer);
        memory.#buffer = null;
      }
    }

    static shared(value: object): number | undefined {
      return isObject(value) && #isShared in value && value.#isShared
        ? value.#handle
        : undefined;
    }

    static #check(value: unknown, context: string): RawMemory {
      if (!isObject(value) || !(#handle in value))
        throw receiverError(context, "Memory");
      return value;
    }

    static #create(descriptor: unknown): number {
      const context = "WebAssembly.Memory()";
      if (!isObject(descriptor))
        throw new TypeError(
          `${context}: Argument 0 must be a memory descriptor`,
        );
      const { initial, maximum, isIndex64 } = limits(
        descriptor,
        context,
        MAX_PAGES,
      );
      const isShared = Boolean(Reflect.get(descriptor, "shared"));
      if (isShared && maximum < 0)
        throw new TypeError(
          `${context}: If shared is true, maximum property should be defined.`,
        );
      const handle = host.memoryNew(initial, maximum, isIndex64, isShared);
      if (handle === 0)
        throw new RangeError(`${context}: could not allocate memory`);
      return handle;
    }

    readonly #handle: number;
    readonly #isShared: boolean;
    readonly #hasMaximum: boolean;
    #buffer: ArrayBuffer | null = null;
    #isResizable = false;

    constructor(...args: Array<unknown>) {
      this.#handle =
        args[0] === CREATE ? Number(args[1]) : RawMemory.#create(args[0]);
      const type = runtime.json<{ shared: boolean; maximum?: number }>(
        host.memoryType(this.#handle),
      );
      this.#isShared = type.shared;
      this.#hasMaximum = type.maximum != null;
      RawMemory.#known.set(this.#handle, this);
    }

    get buffer(): ArrayBuffer {
      const memory = RawMemory.#check(this, "WebAssembly.Memory.buffer");
      runtime.drain();
      const current = memory.#buffer;
      if (current != null && memory.#isResizable) return current;
      if (memory.#isShared) {
        const fresh = host.memoryBuffer(memory.#handle);
        if (current?.byteLength === fresh.byteLength) return current;
        memory.#buffer = Object.freeze(fresh);
        return fresh;
      }
      if (current == null || current.detached)
        memory.#buffer = host.memoryBuffer(memory.#handle);
      return memory.#buffer ?? current ?? new ArrayBuffer(0);
    }

    grow(delta: unknown): number {
      const context = "WebAssembly.Memory.grow()";
      const memory = RawMemory.#check(this, context);
      const old = host.memoryGrow(memory.#handle, toIndex(delta, context));
      runtime.drain();
      if (old < 0)
        throw new RangeError(`${context}: Maximum memory size exceeded`);
      if (memory.#isResizable) return old;
      if (memory.#buffer != null && !memory.#isShared)
        detach(host, memory.#buffer);
      memory.#buffer = null;
      return old;
    }

    toFixedLengthBuffer(): ArrayBuffer {
      const memory = RawMemory.#check(
        this,
        "WebAssembly.Memory.toFixedLengthBuffer()",
      );
      if (memory.#isResizable) {
        if (memory.#buffer != null && !memory.#isShared)
          detach(host, memory.#buffer);
        memory.#buffer = null;
        memory.#isResizable = false;
      }
      return memory.buffer;
    }

    toResizableBuffer(): ArrayBuffer {
      const context = "WebAssembly.Memory.toResizableBuffer()";
      const memory = RawMemory.#check(this, context);
      runtime.drain();
      if (memory.#isResizable && memory.#buffer != null) return memory.#buffer;
      if (!memory.#hasMaximum)
        throw new TypeError(`${context}: Memory must have a maximum`);
      const resizable = host.memoryResizable(memory.#handle);
      if (resizable == null)
        throw new RangeError(`${context}: could not allocate memory`);
      if (memory.#isShared) Object.freeze(resizable);
      else if (memory.#buffer != null) detach(host, memory.#buffer);
      const handle = memory.#handle;
      growThrough(
        resizable,
        host.memoryResize == null
          ? null
          : (length) => host.memoryResize?.(handle, length) === true,
      );
      memory.#buffer = resizable;
      memory.#isResizable = true;
      return resizable;
    }
  }
  runtime.onGrow = () => {
    RawMemory.refresh();
  };

  class RawGlobal {
    static readonly #known = new Map<number, RawGlobal>();

    static handle(value: unknown): number | undefined {
      return isObject(value) && #handle in value ? value.#handle : undefined;
    }

    static of(handle: number): RawGlobal {
      return RawGlobal.#known.get(handle) ?? new RawGlobal(CREATE, handle);
    }

    static #check(value: unknown, context: string): number {
      if (!isObject(value) || !(#handle in value))
        throw receiverError(context, "Global");
      return value.#handle;
    }

    static #read(value: unknown, context: string): unknown {
      const handle = RawGlobal.#check(value, context);
      const type = runtime.json<GlobalType>(host.globalType(handle)).value;
      return scratch((base) => {
        check(host.globalGet(handle, base));
        return runtime.read(base, type);
      });
    }

    static #create(args: Array<unknown>): number {
      const context = "WebAssembly.Global()";
      const [descriptor, value] = args;
      if (!isObject(descriptor))
        throw new TypeError(
          `${context}: Argument 0 must be a global descriptor`,
        );
      const isMutable = Boolean(Reflect.get(descriptor, "mutable"));
      const type = valueTypeName(Reflect.get(descriptor, "value"));
      if (type == null)
        throw new TypeError(
          `${context}: Descriptor property 'value' must be a WebAssembly type`,
        );
      if (type === "v128")
        throw new TypeError(
          `${context}: A global of type 'v128' cannot be created in JavaScript`,
        );
      return scratch((base) => {
        runtime.write(
          base,
          type,
          value === undefined ? defaultValue(type) : value,
        );
        const handle = host.globalNew(type, isMutable, base);
        if (handle === 0) throw new TypeError(`${context}: ${host.text()}`);
        return handle;
      });
    }

    readonly #handle: number;

    constructor(...args: Array<unknown>) {
      this.#handle =
        args[0] === CREATE ? Number(args[1]) : RawGlobal.#create(args);
      RawGlobal.#known.set(this.#handle, this);
    }

    get value(): unknown {
      return RawGlobal.#read(this, "get WebAssembly.Global.value");
    }

    set value(value: unknown) {
      const context = "set WebAssembly.Global.value";
      const handle = RawGlobal.#check(this, context);
      const type = runtime.json<GlobalType>(host.globalType(handle));
      if (!type.mutable)
        throw new TypeError(
          `${context}): Can't set the value of an immutable global.`,
        );
      scratch((base) => {
        runtime.write(base, type.value, value);
        check(host.globalSet(handle, base));
      });
    }

    valueOf(): unknown {
      return RawGlobal.#read(this, "WebAssembly.Global.valueOf()");
    }
  }

  class RawTable {
    static readonly #known = new Map<number, RawTable>();

    static handle(value: unknown): number | undefined {
      return isObject(value) && #handle in value ? value.#handle : undefined;
    }

    static of(handle: number): RawTable {
      return RawTable.#known.get(handle) ?? new RawTable(CREATE, handle);
    }

    static #check(value: unknown, context: string): number {
      if (!isObject(value) || !(#handle in value))
        throw receiverError(context, "Table");
      return value.#handle;
    }

    static #element(table: number): string {
      return runtime.json<{ element: string }>(host.tableType(table)).element;
    }

    static #create(args: Array<unknown>): number {
      const context = "WebAssembly.Table()";
      const [descriptor] = args;
      if (!isObject(descriptor))
        throw new TypeError(
          `${context}: Argument 0 must be a table descriptor`,
        );
      const element = valueTypeName(Reflect.get(descriptor, "element"));
      if (element?.startsWith("ref") !== true)
        throw new TypeError(
          `${context}: Descriptor property 'element' must be a WebAssembly reference type`,
        );
      const { initial, maximum, isIndex64 } = limits(
        descriptor,
        context,
        MAX_TABLE,
      );
      const value = args.length < 2 ? defaultValue(element) : args[1];
      return scratch((base) => {
        runtime.write(base, element, value);
        const handle = host.tableNew(
          element,
          initial,
          maximum,
          isIndex64,
          base,
        );
        if (handle === 0) throw new RangeError(`${context}: ${host.text()}`);
        return handle;
      });
    }

    static #address(table: number, index: unknown, context: string): number {
      const position = toIndex(index, context);
      const size = host.tableSize(table);
      if (position < size) return position;
      const element = tableTypeName(RawTable.#element(table));
      throw new RangeError(
        `${context}: invalid address ${position} in ${element} table of size ${size}`,
      );
    }

    readonly #handle: number;

    constructor(...args: Array<unknown>) {
      this.#handle =
        args[0] === CREATE ? Number(args[1]) : RawTable.#create(args);
      RawTable.#known.set(this.#handle, this);
    }

    get length(): number {
      return host.tableSize(RawTable.#check(this, "WebAssembly.Table.length"));
    }

    grow(delta: unknown, ...rest: Array<unknown>): number {
      const context = "WebAssembly.Table.grow()";
      const handle = RawTable.#check(this, context);
      const count = toIndex(delta, context);
      const element = RawTable.#element(handle);
      const value = rest.length === 0 ? defaultValue(element) : rest[0];
      return scratch((base) => {
        runtime.write(base, element, value);
        const old = host.tableGrow(handle, count, base);
        if (old < 0)
          throw new RangeError(`${context}: failed to grow table by ${count}`);
        return old;
      });
    }

    get(index: unknown): unknown {
      const context = "WebAssembly.Table.get()";
      const handle = RawTable.#check(this, context);
      const position = RawTable.#address(handle, index, context);
      return scratch((base) => {
        check(host.tableGet(handle, position, base));
        return runtime.read(base, RawTable.#element(handle));
      });
    }

    set(index: unknown, ...rest: Array<unknown>): void {
      const context = "WebAssembly.Table.set()";
      const handle = RawTable.#check(this, context);
      const position = RawTable.#address(handle, index, context);
      const element = RawTable.#element(handle);
      const value = rest.length === 0 ? defaultValue(element) : rest[0];
      scratch((base) => {
        try {
          runtime.write(base, element, value);
        } catch {
          throw new TypeError(
            `${context}: Argument 1 is invalid for table: function-typed object must be null (if nullable) or a Wasm function object`,
          );
        }
        check(host.tableSet(handle, position, base));
      });
    }
  }

  const { RawTag, RawException, jsTag } = createExceptions(runtime);
  const { RawSuspending, suspending, promising } = createJspi(runtime);

  const importGlobal = (entry: ImportEntry, value: unknown): number => {
    const handle = RawGlobal.handle(value);
    if (handle != null) return handle;
    const { value: type, mutable: isMutable } = entry.type as GlobalType;
    const isValid =
      type === "i64"
        ? typeof value === "bigint"
        : typeof value === "number" || type.startsWith("ref");
    if (isMutable || !isValid || type === "v128") return 0;
    try {
      return scratch((base) => {
        runtime.write(base, type, value);
        return host.globalNew(type, false, base);
      });
    } catch {
      return 0;
    }
  };

  const importers: Record<
    ExternType["kind"],
    (entry: ImportEntry, value: unknown) => [number, number] | string
  > = {
    function: (entry, value) => {
      const suspended = suspending(value);
      if (suspended != null)
        return [
          IMPORT_JS,
          runtime.importFunction(suspended, entry.type as FuncType, true),
        ];
      if (typeof value !== "function")
        return "function import requires a callable";
      const handle = runtime.functionHandle(value);
      if (handle == null)
        return [
          IMPORT_JS,
          runtime.importFunction(value as Callable, entry.type as FuncType),
        ];
      const actual = host.funcType(handle) ? host.text() : "";
      return actual === JSON.stringify(entry.type)
        ? [0, handle]
        : "imported function does not match the expected type";
    },
    memory: (_entry, value) => {
      const handle = RawMemory.handle(value);
      return handle == null
        ? "memory import must be a WebAssembly.Memory object"
        : [0, handle];
    },
    table: (_entry, value) => {
      const handle = RawTable.handle(value);
      return handle == null
        ? "table import requires a WebAssembly.Table"
        : [0, handle];
    },
    global: (entry, value) => {
      const handle = importGlobal(entry, value);
      if (handle !== 0) return [0, handle];
      return (entry.type as GlobalType).mutable
        ? "imported mutable global must be a WebAssembly.Global object"
        : "global import must be a number, valid Wasm reference, or WebAssembly.Global object";
    },
    tag: (entry, value) => {
      const handle = RawTag.handle(value);
      if (handle == null) return "tag import requires a WebAssembly.Tag";
      return JSON.stringify(RawTag.type(handle)) === JSON.stringify(entry.type)
        ? [0, handle]
        : "imported tag does not match the expected type";
    },
  };

  const exporters: Record<
    ExternType["kind"],
    (handle: number, entry: ExportEntry) => unknown
  > = {
    function: (handle, entry) =>
      runtime.exportedFunction(handle, String(entry.index ?? handle)),
    memory: (handle) => RawMemory.of(handle),
    table: (handle) => RawTable.of(handle),
    global: (handle) => RawGlobal.of(handle),
    tag: (handle) => RawTag.of(handle),
  };

  const builtinIds = new Map<string, number>();
  let builtins: Map<string, Callable> | undefined;
  const provide = (entry: ImportEntry): [number, number] => {
    if (entry.kind !== "function") {
      const linked = importers.global(entry, entry.name);
      if (typeof linked === "string") throw new TypeError(linked);
      return linked;
    }
    const known = builtinIds.get(entry.name);
    if (known != null) return [IMPORT_JS, known];
    builtins ??= stringBuiltins(runtime);
    const target = builtins.get(entry.name);
    if (target == null) throw new TypeError(entry.name);
    const id = runtime.importFunction(target, entry.type);
    builtinIds.set(entry.name, id);
    return [IMPORT_JS, id];
  };

  const link = (
    compiled: Compiled,
    importObject: unknown,
    context: string,
  ): Array<[number, number]> => {
    const { description, provided } = compiled;
    const { imports } = description;
    if (importObject !== undefined && !isObject(importObject))
      throw new TypeError(`${context}: Argument 1 must be an object`);
    if (importObject === undefined && provided.includes(false))
      throw new TypeError(
        `${context}: Imports argument must be present and must be an object`,
      );
    return imports.map((entry, index) => {
      if (provided[index] === true) return provide(entry);
      const namespace: unknown = Reflect.get(importObject!, entry.module);
      if (!isObject(namespace))
        throw new TypeError(
          `${context}: Import #${index} "${entry.module}": module is not an object or function`,
        );
      const linked = importers[entry.kind](
        entry,
        Reflect.get(namespace, entry.name),
      );
      if (typeof linked === "string")
        throw new LinkError(
          `${context}: Import #${index} "${entry.module}" "${entry.name}": ${linked}`,
        );
      return linked;
    });
  };

  const instantiate = (
    compiled: Compiled,
    importObject: unknown,
    context: string,
    pairs = link(compiled, importObject, context),
  ): Exports => {
    const base = runtime.reserve(pairs.length * 2);
    try {
      for (const [index, [kind, value]] of pairs.entries())
        runtime.setPair(base + index * 2, kind, value);
      const isInstantiated = host.instantiate(compiled.handle, base);
      runtime.drain();
      if (!isInstantiated && runtime.status() === STATUS.error)
        throw new LinkError(`${context}: ${host.text()}`);
      if (!isInstantiated) runtime.fail(runtime.status(), base);
    } finally {
      runtime.restore(base);
    }
    const text = host.text();
    const handles = text === "" ? [] : text.split(",").map(Number);
    const imported = compiled.description.imports.flatMap((entry, index) =>
      entry.kind === "function" ? [pairs[index]] : [],
    );
    const exports = Object.create(null) as Exports;
    for (const [index, entry] of compiled.description.exports.entries()) {
      const reexported =
        entry.kind === "function" ? imported[entry.index ?? -1] : undefined;
      const [kind, original] = reexported ?? [IMPORT_JS, 0];
      const handle = kind === IMPORT_JS ? (handles[index] ?? 0) : original;
      exports[entry.name] = exporters[entry.kind](handle, entry);
    }
    return Object.freeze(exports);
  };

  class RawInstance {
    readonly #exports!: Exports;

    constructor(...args: Array<unknown>) {
      if (args[0] === CREATE) {
        this.#exports = args[1] as Exports;
        return;
      }
      const native = forward("Instance");
      if (native != null) return Reflect.construct(native, args) as RawInstance;
      const context = "WebAssembly.Instance()";
      const compiled = RawModule.compiled(args[0], context);
      if (isWindow && compiled.description.size > MAIN_THREAD_LIMIT)
        throw new RangeError(
          `WebAssembly.Instance is disallowed on the main thread, if the buffer size is larger than 8MB. Use WebAssembly.instantiate, or ${UNLIMITED_FLAG}`,
        );
      this.#exports = instantiate(compiled, args[1], context);
    }

    get exports(): Exports {
      if (!isObject(this) || !(#exports in this))
        throw new TypeError(
          "WebAssembly.Instance.exports(): Receiver is not a WebAssembly.Instance",
        );
      return this.#exports;
    }
  }

  const Module = expose(RawModule, "Module");
  const Instance = expose(RawInstance, "Instance");

  defineMethods(Module, {
    imports(module: unknown): unknown {
      const { description, provided } = RawModule.compiled(
        module,
        "WebAssembly.Module.imports()",
      );
      return description.imports
        .filter((_entry, index) => provided[index] !== true)
        .map(({ module: name, name: field, kind }) => ({
          module: name,
          name: field,
          kind,
        }));
    },
    exports(module: unknown): unknown {
      const { exports } = RawModule.compiled(
        module,
        "WebAssembly.Module.exports()",
      ).description;
      return exports.map(({ name, kind }) => ({ name, kind }));
    },
    customSections(module: unknown, sectionName: unknown): unknown {
      const context = "WebAssembly.Module.customSections()";
      const { handle } = RawModule.compiled(module, context);
      if (sectionName === undefined)
        throw new TypeError(`${context}: Argument 1 is required`);
      const name = String(sectionName);
      if (/[\uD800-\uDFFF]/u.test(name)) return [];
      host.customSections(handle, name);
      const text = host.text();
      if (text === "") return [];
      return text.split(",").map((hex) => {
        const section = new Uint8Array(hex.length / 2);
        for (const index of section.keys())
          section[index] = Number.parseInt(
            hex.slice(index * 2, index * 2 + 2),
            16,
          );
        return section.buffer;
      });
    },
  });

  const instantiateModule = async (
    source: object,
    importObject: unknown,
    context: string,
  ): Promise<object> => {
    const compiled = RawModule.compiled(source, context);
    const pairs = link(compiled, importObject, context);
    const exports = await later(() =>
      instantiate(compiled, importObject, context, pairs),
    );
    return new RawInstance(CREATE, exports);
  };

  const instantiateBytes = async (
    source: unknown,
    importObject: unknown,
    context: string,
    options: CompileOptions,
  ): Promise<object> => {
    const bytes = copyBytes(source);
    if (bytes == null)
      throw new TypeError(
        `${context}: Argument 0 must be a buffer source or a WebAssembly.Module object`,
      );
    if (importObject !== undefined && !isObject(importObject))
      throw new TypeError(`${context}: Argument 1 must be an object`);
    const compiled = await compileLater(bytes, context, options);
    const module = new RawModule(CREATE, compiled);
    const exports = await later(() =>
      instantiate(compiled, importObject, context),
    );
    return { module, instance: new RawInstance(CREATE, exports) };
  };

  const responseBytes = async (source: unknown): Promise<Uint8Array> => {
    const response: unknown = await source;
    const type: unknown = Reflect.get(globalThis, "Response");
    if (typeof type !== "function" || !(response instanceof type))
      throw new TypeError(
        `${STREAMING}An argument must be provided, which must be a Response or Promise<Response> object`,
      );
    const { ok, headers, bodyUsed, body } = response as Response;
    if (!ok) throw new TypeError(`${STREAMING}HTTP status code is not ok`);
    if (
      headers.get("content-type")?.trim().toLowerCase() !== "application/wasm"
    )
      throw new TypeError(
        `${STREAMING}Incorrect response MIME type. Expected 'application/wasm'.`,
      );
    if (bodyUsed || body?.locked === true)
      throw new TypeError(
        `${STREAMING}Cannot compile WebAssembly.Module from an already read Response`,
      );
    const bytes = new Uint8Array(await (response as Response).arrayBuffer());
    if (bytes.length === 0)
      throw new CompileError(`${STREAMING}Empty WebAssembly module`);
    return bytes;
  };

  registerHostType({
    name: "WebAssembly.Module",
    matches: (value) => RawModule.is(value),
    clone: (value) => {
      const { handle, options } = RawModule.compiled(
        value,
        "WebAssembly.Module",
      );
      const { strings, constants } = options;
      return [
        host.share(handle),
        Number(strings) + (constants == null ? 0 : 2),
        ...[...(constants ?? "")].map((unit) => unit.codePointAt(0) ?? 0),
      ];
    },
    create: ([token = 0, flags = 0, ...codes]) =>
      RawModule.adopt(host.adopt(token), {
        strings: (flags & 1) !== 0,
        constants: (flags & 2) === 0 ? null : String.fromCodePoint(...codes),
      }),
  });
  registerHostType({
    name: "WebAssembly.Memory",
    matches: (value) => RawMemory.handle(value) != null,
    refuse: (value) => {
      if (RawMemory.shared(value) == null)
        return "#<Memory> could not be cloned.";
      return isCrossOriginIsolated()
        ? null
        : "SharedArrayBuffer transfer requires self.crossOriginIsolated.";
    },
    clone: (value) => [host.share(RawMemory.shared(value) ?? 0)],
    create: ([token = 0]) => RawMemory.of(host.adopt(token)),
  });

  const namespace = {};
  defineMethods(namespace, {
    promising(func: unknown): unknown {
      return promising(func);
    },
    async compile(source: unknown, ...rest: Array<unknown>): Promise<unknown> {
      const native = forward("compile");
      if (native != null) return native(source, ...rest);
      const context = "WebAssembly.compile()";
      const bytes = bufferArgument(source, context);
      const options = compileOptions(rest[0]);
      const compiled = await compileLater(bytes, context, options);
      return new RawModule(CREATE, compiled);
    },
    validate(source: unknown, ...rest: Array<unknown>): boolean {
      const context = "WebAssembly.validate()";
      const bytes = bufferArgument(source, context);
      if (headerError(bytes) != null || !host.validate(bytes)) return false;
      const options = compileOptions(rest[0]);
      if (options === NO_OPTIONS) return true;
      try {
        host.release(compile(bytes, context, options).handle);
        return true;
      } catch {
        return false;
      }
    },
    async instantiate(
      source: unknown,
      ...rest: Array<unknown>
    ): Promise<unknown> {
      const [importObject, options] = rest;
      const native = forward("instantiate");
      if (native != null) return native(source, ...rest);
      const context = "WebAssembly.instantiate()";
      return RawModule.is(source)
        ? instantiateModule(source as object, importObject, context)
        : instantiateBytes(
            source,
            importObject,
            context,
            compileOptions(options),
          );
    },
    async compileStreaming(
      source: unknown,
      ...rest: Array<unknown>
    ): Promise<unknown> {
      const bytes = await responseBytes(source);
      const compiled = compile(
        bytes,
        "WebAssembly.compileStreaming()",
        compileOptions(rest[0]),
      );
      return new RawModule(CREATE, compiled);
    },
    async instantiateStreaming(
      source: unknown,
      ...rest: Array<unknown>
    ): Promise<unknown> {
      const [importObject, options] = rest;
      const context = "WebAssembly.instantiateStreaming()";
      if (importObject !== undefined && !isObject(importObject))
        throw new TypeError(`${context}: Argument 1 must be an object`);
      const compiled = compile(
        await responseBytes(source),
        context,
        compileOptions(options),
      );
      const module = new RawModule(CREATE, compiled);
      const exports = await later(() =>
        instantiate(compiled, importObject, context),
      );
      return { module, instance: new RawInstance(CREATE, exports) };
    },
  });
  const members = {
    Module,
    Instance,
    Memory: expose(RawMemory, "Memory"),
    Table: expose(RawTable, "Table"),
    Global: expose(RawGlobal, "Global"),
    Tag: expose(RawTag, "Tag"),
    Exception: expose(RawException, "Exception", 2),
    Suspending: expose(RawSuspending, "Suspending"),
    CompileError,
    LinkError,
    RuntimeError,
    SuspendError,
  };
  for (const [name, value] of Object.entries(members))
    Object.defineProperty(namespace, name, {
      value,
      writable: true,
      configurable: true,
    });
  Object.defineProperties(namespace, {
    JSTag: { value: jsTag, configurable: true },
    [Symbol.toStringTag]: { value: "WebAssembly", configurable: true },
  });
  return namespace;
}
