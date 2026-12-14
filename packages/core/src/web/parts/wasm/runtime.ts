import { looksNative } from "#web/idl";
import type { Callable } from "./convert.ts";
import type { WasmFactory, WasmHost } from "./host.ts";
import { incompatible, isObject, toBigInt, toNumber } from "./convert.ts";
import { EPOCH_SLOT, FIRST_SLOT, STATUS, STATUS_SLOT } from "./host.ts";

export type FuncType = { params: Array<string>; results: Array<string> };

type ErrorType = new (message: string) => Error;

type Suspension = { promise: Promise<unknown>; results: Array<string> };

type Outcome = { value: unknown } | { id: number; suspension: Suspension };

function heapOf(type: string): string {
  return type.replace(/^ref (?:null )?/, "");
}

const KIND_I31 = 1;
const CODES_PER_CALL = 1024;
const KIND_GC = 2;
const I31_LIMIT = 2 ** 30;
const ANY_HEAPS = new Set([
  "any",
  "i16-array",
  "eq",
  "i31",
  "struct",
  "array",
  "concrete-struct",
  "concrete-array",
  "none",
]);

type GcEntry = { handle: number; object: WeakRef<object> };

const OPAQUE = "WebAssembly objects are opaque";
const opaque = new WeakSet<object>();
const opaqueTarget = Object.preventExtensions(Object.create(null) as object);
const toJSON = (): undefined => undefined;

function refuse(): never {
  throw new TypeError(OPAQUE);
}

const opaqueHandler: ProxyHandler<object> = {
  get: (_target, key) => (key === "toJSON" ? toJSON : undefined),
  set: (_target, key, value, receiver) => {
    if (isObject(receiver) && opaque.has(receiver)) refuse();
    return Reflect.set(Object.create(null) as object, key, value, receiver);
  },
  defineProperty: refuse,
  deleteProperty: refuse,
  preventExtensions: refuse,
  setPrototypeOf: () => false,
};

function isI31(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= -I31_LIMIT &&
    value < I31_LIMIT &&
    !Object.is(value, -0)
  );
}

export class Runtime {
  #top = FIRST_SLOT;
  #epoch = 0;
  #nextExtern = 1;
  #nextImport = 1;
  #pending: unknown;
  #suspension: Suspension | undefined;
  readonly #suspendable: Array<boolean> = [];
  readonly #uncatchable = new WeakSet<object>();
  readonly #runtimeError: ErrorType;
  readonly #suspendError: ErrorType;
  readonly #externs = new Map<number, unknown>();
  readonly #imports = new Map<
    number,
    { target: Callable; type: FuncType; isSuspending: boolean }
  >();
  readonly #functions = new Map<number, Callable>();
  readonly #handles = new WeakMap<object, number>();
  readonly #gcObjects = new Map<number, GcEntry>();
  readonly #gcHandles = new WeakMap<object, number>();
  readonly #gcRegistry = new FinalizationRegistry<GcEntry>((entry) => {
    if (this.#gcObjects.get(entry.handle) !== entry) return;
    this.#gcObjects.delete(entry.handle);
    this.host.release(entry.handle);
  });
  readonly #f64: Float64Array;
  readonly #f32: Float32Array;
  readonly #i32: Int32Array;
  readonly #u32: Uint32Array;
  readonly #u16: Uint16Array;
  readonly #i64: BigInt64Array;
  readonly host: WasmHost;
  onGrow: () => void = () => {};
  exceptionHandle: (value: unknown) => number | undefined = () => {};
  exceptionOf: (handle: number) => unknown = () => {};

  constructor(
    factory: WasmFactory,
    runtimeError: ErrorType,
    suspendError: ErrorType,
    canBlock: boolean,
  ) {
    this.#runtimeError = runtimeError;
    this.#suspendError = suspendError;
    this.host = factory.create(
      (index, base) => this.#dispatch(index, base),
      canBlock,
    );
    const scratch = this.host.scratch();
    this.#f64 = new Float64Array(scratch);
    this.#f32 = new Float32Array(scratch);
    this.#i32 = new Int32Array(scratch);
    this.#u32 = new Uint32Array(scratch);
    this.#u16 = new Uint16Array(scratch);
    this.#i64 = new BigInt64Array(scratch);
  }

  #externId(value: unknown): number {
    if (value === null) return 0;
    const id = this.#nextExtern;
    this.#nextExtern += 1;
    this.#externs.set(id, value);
    return id;
  }

  #gcObject(handle: number): object {
    const known = this.#gcObjects.get(handle)?.object.deref();
    if (known != null) return known;
    const object = new Proxy(opaqueTarget, opaqueHandler);
    opaque.add(object);
    (
      Reflect.get(globalThis, "__nativium") as
        | { setOpaque?: (object: object) => void }
        | undefined
    )?.setOpaque?.(object);
    const entry = { handle, object: new WeakRef(object) };
    this.#gcObjects.set(handle, entry);
    this.#gcHandles.set(object, handle);
    this.#gcRegistry.register(object, entry);
    return object;
  }

  #writeRef(slot: number, type: string, value: unknown): void {
    const heap = heapOf(type);
    this.#u32[slot * 2 + 1] = 0;
    if (value === null && !type.startsWith("ref null ")) throw incompatible();
    const gc = isObject(value) ? this.#gcHandles.get(value) : undefined;
    if (gc != null && (heap === "extern" || ANY_HEAPS.has(heap))) {
      this.#u32[slot * 2] = gc;
      this.#u32[slot * 2 + 1] = KIND_GC;
      return;
    }
    if (heap === "extern") {
      this.#u32[slot * 2] = this.#externId(value);
      return;
    }
    if (value === null) {
      this.#u32[slot * 2] = 0;
      return;
    }
    if (ANY_HEAPS.has(heap)) {
      if (!isI31(value)) {
        this.#u32[slot * 2] = this.#externId(value);
        return;
      }
      this.#i32[slot * 2] = value;
      this.#u32[slot * 2 + 1] = KIND_I31;
      return;
    }
    const handle =
      heap === "func" || heap === "concrete-func"
        ? this.functionHandle(value)
        : undefined;
    if (handle == null) throw incompatible();
    this.#u32[slot * 2] = handle;
  }

  #readRef(slot: number, type: string): unknown {
    const id = this.#u32[slot * 2] ?? 0;
    const kind = this.#u32[slot * 2 + 1];
    if (kind === KIND_I31) return this.#i32[slot * 2];
    if (kind === KIND_GC) return this.#gcObject(id);
    if (id === 0) return null;
    const heap = heapOf(type);
    if (heap === "extern" || ANY_HEAPS.has(heap)) return this.#externs.get(id);
    if (heap === "func" || heap === "concrete-func")
      return this.exportedFunction(id);
    return null;
  }

  #dispatch(index: number, base: number): number {
    const entry = this.#imports.get(index);
    if (entry == null) return STATUS.thrown;
    const { params, results } = entry.type;
    const saved = this.#top;
    const canSuspend = this.#suspendable.at(-1) === true;
    this.#top = base + Math.max(params.length, results.length);
    this.#suspendable.push(false);
    try {
      this.drain();
      if (!canSuspend && entry.isSuspending)
        throw new this.#suspendError("trying to suspend JS frames");
      const args = params.map((param, offset) =>
        this.read(base + offset, param),
      );
      const result = Reflect.apply(entry.target, undefined, args);
      if (entry.isSuspending) {
        this.#suspension = { promise: Promise.resolve(result), results };
        return STATUS.suspended;
      }
      this.#writeResults(base, results, result);
      return STATUS.ok;
    } catch (error) {
      return this.#throwInto(base, error);
    } finally {
      this.#suspendable.pop();
      this.#top = saved;
    }
  }

  #results(base: number, results: Array<string>): unknown {
    if (results.length === 1) return this.read(base, results[0] ?? "");
    if (results.length === 0) return undefined;
    return results.map((result, index) => this.read(base + index, result));
  }

  #outcome(status: number, base: number, results: Array<string>): Outcome {
    const suspension = this.#suspension;
    this.#suspension = undefined;
    if (suspension != null && status === STATUS.suspended)
      return { id: this.#u32[base * 2] ?? 0, suspension };
    const error = status === STATUS.ok ? undefined : this.error(status, base);
    this.drain();
    if (status !== STATUS.ok) throw error;
    return { value: this.#results(base, results) };
  }

  async #finish(outcome: Outcome, results: Array<string>): Promise<unknown> {
    if (!("id" in outcome)) return outcome.value;
    let isFulfilled = true;
    let value: unknown;
    try {
      value = await outcome.suspension.promise;
    } catch (error) {
      isFulfilled = false;
      value = error;
    }
    const { id, suspension } = outcome;
    return this.#finish(
      this.#resume(id, suspension.results, results, isFulfilled, value),
      results,
    );
  }

  #resume(
    id: number,
    written: Array<string>,
    results: Array<string>,
    isFulfilled: boolean,
    value: unknown,
  ): Outcome {
    const width = Math.max(written.length, results.length, 1);
    const base = this.reserve(width);
    this.#suspendable.push(true);
    try {
      let status: number = STATUS.ok;
      try {
        if (!isFulfilled) throw value;
        this.#writeResults(base, written, value);
      } catch (error) {
        status = this.#throwInto(base, error);
      }
      return this.#outcome(
        this.host.resume(id, status, base, width),
        base,
        results,
      );
    } finally {
      this.#suspendable.pop();
      this.restore(base);
    }
  }

  #enter(handle: number, type: FuncType, args: Array<unknown>): Outcome {
    const { params, results } = type;
    const base = this.reserve(Math.max(params.length, results.length, 1));
    this.#suspendable.push(true);
    try {
      for (const [index, param] of params.entries())
        this.write(base + index, param, args[index]);
      return this.#outcome(
        this.host.invokeSuspendable(handle, base),
        base,
        results,
      );
    } finally {
      this.#suspendable.pop();
      this.restore(base);
    }
  }

  #throwInto(base: number, error: unknown): number {
    if (isObject(error) && this.#uncatchable.has(error)) {
      this.#pending = error;
      return STATUS.thrown;
    }
    this.#f64[base] = 0;
    const handle = this.exceptionHandle(error);
    if (handle != null) {
      this.#u32[base * 2] = handle;
      return STATUS.exception;
    }
    this.#u32[base * 2] = this.#externId(error);
    return STATUS.js;
  }

  #copyCodes(
    handle: number,
    start: number,
    count: number,
    isWrite: boolean,
    each: (codes: Uint16Array, done: number) => void,
  ): void {
    for (let done = 0; done < count; done += CODES_PER_CALL) {
      const size = Math.min(CODES_PER_CALL, count - done);
      const base = this.reserve(Math.ceil(size / 4));
      try {
        const codes = this.#u16.subarray(base * 4, base * 4 + size);
        if (isWrite) each(codes, done);
        if (!this.host.arrayCopy(handle, start + done, size, base, isWrite))
          this.trap("array element access out of bounds");
        if (!isWrite) each(codes, done);
      } finally {
        this.restore(base);
      }
    }
  }

  #writeResults(base: number, results: Array<string>, value: unknown): void {
    if (results.length === 0) return;
    if (results.length === 1) {
      this.write(base, results[0] ?? "", value);
      return;
    }
    const values = [...(value as Iterable<unknown>)];
    if (values.length !== results.length)
      throw new TypeError("multi-return length mismatch");
    for (const [offset, type] of results.entries())
      this.write(base + offset, type, values[offset]);
  }

  json<T>(isFound: boolean): T {
    if (!isFound) throw new TypeError("invalid handle");
    return JSON.parse(this.host.text()) as T;
  }

  reserve(width: number): number {
    const base = this.#top;
    this.#top = base + width;
    return base;
  }

  restore(base: number): void {
    this.#top = base;
  }

  status(): number {
    return this.#u32[STATUS_SLOT * 2] ?? STATUS.error;
  }

  setPair(slot: number, kind: number, value: number): void {
    this.#f64[slot] = 0;
    this.#u32[slot * 2] = kind;
    this.#f64[slot + 1] = 0;
    this.#u32[(slot + 1) * 2] = value;
  }

  drain(): void {
    for (const id of this.host.released()) this.#externs.delete(id);
    const epoch = this.#u32[EPOCH_SLOT * 2] ?? 0;
    if (epoch === this.#epoch) {
      return;
    }

    this.#epoch = epoch;
    this.onGrow();
  }

  write(slot: number, type: string, value: unknown): void {
    switch (type) {
      case "i32": {
        this.#i32[slot * 2] = toNumber(value);
        return;
      }
      case "i64": {
        this.#i64[slot] = toBigInt(value);
        return;
      }
      case "f32": {
        this.#f32[slot * 2] = toNumber(value);
        return;
      }
      case "f64": {
        this.#f64[slot] = toNumber(value);
        return;
      }
      case "v128": {
        throw incompatible();
      }
      default: {
        this.#writeRef(slot, type, value);
      }
    }
  }

  read(slot: number, type: string): unknown {
    switch (type) {
      case "i32": {
        return this.#i32[slot * 2];
      }
      case "i64": {
        return this.#i64[slot];
      }
      case "f32": {
        return this.#f32[slot * 2];
      }
      case "f64": {
        return this.#f64[slot];
      }
      case "v128": {
        throw incompatible();
      }
      default: {
        return this.#readRef(slot, type);
      }
    }
  }

  error(status: number, base = 0): unknown {
    const value = this.#u32[base * 2] ?? 0;
    switch (status) {
      case STATUS.thrown: {
        const error = this.#pending;
        this.#pending = undefined;
        return error;
      }
      case STATUS.exception: {
        return this.exceptionOf(value);
      }
      case STATUS.js: {
        return value === 0 ? null : this.#externs.get(value);
      }
      case STATUS.stack: {
        return new RangeError("Maximum call stack size exceeded");
      }
      case STATUS.type: {
        return new TypeError(this.host.text());
      }
      default: {
        const error = new this.#runtimeError(this.host.text());
        this.#uncatchable.add(error);
        return error;
      }
    }
  }

  fail(status: number, base = 0): never {
    throw this.error(status, base);
  }

  call(handle: number, type: FuncType, args: Array<unknown>): unknown {
    const { params, results } = type;
    const base = this.reserve(Math.max(params.length, results.length));
    try {
      for (const [index, param] of params.entries())
        this.write(base + index, param, args[index]);
      const status = this.host.invoke(handle, base);
      const error = status === STATUS.ok ? undefined : this.error(status, base);
      this.drain();
      if (status !== STATUS.ok) throw error;
      return this.#results(base, results);
    } finally {
      this.restore(base);
    }
  }

  async promising(handle: number, args: Array<unknown>): Promise<unknown> {
    const type = this.json<FuncType>(this.host.funcType(handle));
    return this.#finish(this.#enter(handle, type, args), type.results);
  }

  trap(message: string): never {
    const error = new this.#runtimeError(message);
    this.#uncatchable.add(error);
    throw error;
  }

  gcHandle(value: unknown): number | undefined {
    return isObject(value) ? this.#gcHandles.get(value) : undefined;
  }

  arrayLength(handle: number): number {
    return this.host.arrayLength(handle);
  }

  arrayText(handle: number, start: number, count: number): string {
    const parts: Array<string> = [];
    this.#copyCodes(handle, start, count, false, (codes) => {
      parts.push(String.fromCharCode(...codes));
    });
    return parts.join("");
  }

  setArrayText(handle: number, start: number, text: string): void {
    this.#copyCodes(handle, start, text.length, true, (codes, done) => {
      for (const index of codes.keys())
        codes[index] = text.charCodeAt(done + index);
    });
  }

  functionHandle(value: unknown): number | undefined {
    return isObject(value) ? this.#handles.get(value) : undefined;
  }

  exportedFunction(handle: number, name?: string): Callable {
    const known = this.#functions.get(handle);
    if (known != null) return known;
    const type = this.json<FuncType>(this.host.funcType(handle));
    const label = name ?? String(handle);
    const call = (args: Array<unknown>): unknown =>
      this.call(handle, type, args);
    const method = {
      [label](...args: Array<unknown>): unknown {
        return call(args);
      },
    }[label];
    if (method == null) throw new TypeError("invalid function");
    Object.defineProperty(method, "length", { value: type.params.length });
    looksNative(method, label);
    this.#handles.set(method, handle);
    this.#functions.set(handle, method);
    return method;
  }

  importFunction(
    target: Callable,
    type: FuncType,
    isSuspending = false,
  ): number {
    const id = this.#nextImport;
    this.#nextImport += 1;
    this.#imports.set(id, { target, type, isSuspending });
    return id;
  }
}
