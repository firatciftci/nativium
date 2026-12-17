import {
  DOMException,
  Event,
  EventTarget,
  QuotaExceededError,
} from "./events.ts";
import { Blob, blobBytes, File } from "./form-data.ts";
import { hostHookNamed, hostHookOf } from "./host-types.ts";
import { fromCodeUnits } from "./keys.ts";

const Tag = {
  Undefined: 0,
  Null: 1,
  True: 2,
  False: 3,
  Number: 4,
  BigInt: 5,
  String: 6,
  Reference: 7,
  BooleanObject: 8,
  NumberObject: 9,
  StringObject: 10,
  BigIntObject: 11,
  Date: 12,
  RegExp: 13,
  ArrayBuffer: 14,
  View: 15,
  Array: 16,
  Object: 17,
  Map: 18,
  Set: 19,
  Error: 20,
  Blob: 21,
  File: 22,
  Port: 23,
  Exception: 24,
  Host: 25,
  Shared: 26,
  Quota: 27,
} as const;

export type Cloned = { bytes: Uint8Array<ArrayBuffer>; ports: Array<number> };

export type PortHooks = {
  idOf: (value: object) => number | null;
  detach: (value: object) => void;
  create: (id: number) => object;
};

export type SharedHooks = {
  share: (buffer: object) => number | null;
  take: (id: number) => object | null;
  isDetachable: (buffer: ArrayBuffer) => boolean;
};

export type Sharing = "shared" | "storage" | "unshared";

const registry: {
  hooks: PortHooks | null;
  shared: SharedHooks | null;
  storageDepth: number;
} = { hooks: null, shared: null, storageDepth: 0 };

export function setPortHooks(next: PortHooks): void {
  registry.hooks = next;
}

export function setSharedHooks(next: SharedHooks): void {
  registry.shared = next;
}

export function forStorage<T>(body: () => T): T {
  registry.storageDepth++;
  try {
    return body();
  } finally {
    registry.storageDepth--;
  }
}

type ViewConstructor = new (
  buffer: ArrayBufferLike,
  byteOffset: number,
  length?: number,
) => ArrayBufferView;

const VIEWS: Array<[string, ViewConstructor | undefined]> = [
  ["Int8Array", Int8Array],
  ["Uint8Array", Uint8Array],
  ["Uint8ClampedArray", Uint8ClampedArray],
  ["Int16Array", Int16Array],
  ["Uint16Array", Uint16Array],
  ["Int32Array", Int32Array],
  ["Uint32Array", Uint32Array],
  ["Float32Array", Float32Array],
  ["Float64Array", Float64Array],
  ["BigInt64Array", BigInt64Array],
  ["BigUint64Array", BigUint64Array],
  ["DataView", DataView],
  ["Float16Array", Reflect.get(globalThis, "Float16Array")],
];
const ERRORS = new Map<string, ErrorConstructor>([
  ["Error", Error],
  ["EvalError", EvalError],
  ["RangeError", RangeError],
  ["ReferenceError", ReferenceError],
  ["SyntaxError", SyntaxError],
  ["TypeError", TypeError],
  ["URIError", URIError],
]);
const UNCLONEABLE = new Set([
  "Promise",
  "WeakMap",
  "WeakSet",
  "WeakRef",
  "Symbol",
]);
const cloneScope = { name: "Window" };

export function setCloneScope(name: string): void {
  cloneScope.name = name;
}

const platformPrototypes = new WeakSet<object>();

const SERIALIZABLE = new Set([
  "Blob",
  "CryptoKey",
  "DOMException",
  "DOMMatrix",
  "DOMMatrixReadOnly",
  "DOMPoint",
  "DOMPointReadOnly",
  "DOMQuad",
  "DOMRect",
  "DOMRectReadOnly",
  "File",
  "FileList",
  "ImageBitmap",
  "ImageData",
  "MessagePort",
  "OffscreenCanvas",
  "QuotaExceededError",
]);

export function markPlatform(name: string, value: unknown): void {
  if (typeof value !== "function" || SERIALIZABLE.has(name)) return;
  const prototype: unknown = Reflect.get(value, "prototype");
  if (typeof prototype === "object" && prototype !== null)
    platformPrototypes.add(prototype);
}

function isPlatform(value: object): boolean {
  if (value instanceof EventTarget || value instanceof Event) return true;
  for (
    let prototype: object | null = Object.getPrototypeOf(value) as
      | object
      | null;
    prototype != null;
    prototype = Object.getPrototypeOf(prototype) as object | null
  )
    if (platformPrototypes.has(prototype)) return true;
  return false;
}

function tagOf(value: object): string {
  return Object.prototype.toString.call(value).slice(8, -1);
}

function isBuffer(value: unknown): value is ArrayBufferLike {
  return (
    value instanceof ArrayBuffer ||
    (typeof value === "object" &&
      value !== null &&
      tagOf(value) === "SharedArrayBuffer")
  );
}

function cloneError(prefix: string, message: string): DOMException {
  return new DOMException(`${prefix}${message}`, "DataCloneError");
}

function isDetached(buffer: ArrayBuffer): boolean {
  const detached: unknown = Reflect.get(buffer, "detached");
  return detached === true;
}

const pinned = new WeakSet<ArrayBuffer>();
const guard = { isInstalled: false };

export function pin(buffer: ArrayBuffer): void {
  pinned.add(buffer);
  if (guard.isInstalled) return;
  guard.isInstalled = true;
  for (const name of ["transfer", "transferToFixedLength"] as const) {
    const original = Reflect.get(ArrayBuffer.prototype, name) as (
      this: ArrayBuffer,
      ...rest: Array<unknown>
    ) => ArrayBuffer;
    const methods = {
      [name](this: ArrayBuffer, ...rest: Array<unknown>): ArrayBuffer {
        if (pinned.has(this))
          throw new TypeError(
            "ArrayBuffer is not detachable and could not be cloned.",
          );
        return Reflect.apply(original, this, rest);
      },
    };
    Reflect.defineProperty(ArrayBuffer.prototype, name, {
      value: methods[name],
      writable: true,
      configurable: true,
    });
  }
}

export function detach(buffer: ArrayBuffer): void {
  pinned.delete(buffer);
  buffer.transfer();
}

type ViewShape = { offset: number; length: number; tracking: boolean };

function measure(view: ArrayBufferView): ViewShape | null {
  if (!(view instanceof DataView))
    return {
      offset: view.byteOffset,
      length: Number(Reflect.get(view, "length")),
      tracking: false,
    };
  try {
    return {
      offset: view.byteOffset,
      length: view.byteLength,
      tracking: false,
    };
  } catch {
    return null;
  }
}

function shapeOf(view: ArrayBufferView): ViewShape | null {
  const before = measure(view);
  const buffer = view.buffer;
  const isShared = tagOf(buffer) === "SharedArrayBuffer";
  const resizable: unknown = Reflect.get(
    buffer,
    isShared ? "growable" : "resizable",
  );
  if (before == null || resizable !== true) return before;
  const size = "BYTES_PER_ELEMENT" in view ? Number(view.BYTES_PER_ELEMENT) : 1;
  const current = buffer.byteLength;
  const max = Number(Reflect.get(buffer, "maxByteLength"));
  const fits = (bytes: number, offset: number): number =>
    Math.floor((bytes - offset) / size);
  if (isShared)
    return {
      ...before,
      tracking: before.length === fits(current, before.offset),
    };
  const resizer = buffer as ArrayBuffer;
  let after = before;
  if (current < max) {
    resizer.resize(max);
    after = measure(view) ?? before;
    resizer.resize(current);
  }
  const { offset } = after;
  if (before.offset !== offset) return null;
  if (before.length === 0 && after.length > 0)
    return offset + size > current && after.length === fits(max, offset)
      ? { offset, length: 0, tracking: true }
      : null;
  if (before.length !== fits(current, offset)) return before;
  if (after.length !== before.length) return { ...before, tracking: true };
  if (before.length === 0) return before;
  const shrunk = offset + (before.length - 1) * size;
  const kept = new Uint8Array(new Uint8Array(resizer, shrunk));
  resizer.resize(shrunk);
  const isTracking = measure(view)?.length === before.length - 1;
  resizer.resize(current);
  new Uint8Array(resizer, shrunk).set(kept);
  return { ...before, tracking: isTracking };
}

function isIterable(value: object): boolean {
  return typeof Reflect.get(value, Symbol.iterator) === "function";
}

function corrupt(): DOMException {
  return new DOMException("The serialized value is corrupt.", "DataCloneError");
}

class Writer {
  private bytes = new Uint8Array(256);
  private view = new DataView(this.bytes.buffer);
  private length = 0;
  private readonly seen = new Map<object, number>();
  private readonly ports = new Map<object, number>();
  private readonly hosts: Set<object>;
  private readonly prefix: string;
  private readonly sharing: Sharing;

  constructor(
    prefix: string,
    ports: Array<object> = [],
    hosts: Array<object> = [],
    sharing: Sharing = "shared",
  ) {
    this.prefix = prefix;
    this.sharing = sharing;
    this.hosts = new Set(hosts);
    for (const port of ports) this.ports.set(port, this.ports.size);
  }

  private host(value: object): boolean {
    const hook = hostHookOf(value);
    if (hook == null) return false;
    const refusal = hook.refuse?.(value);
    if (refusal != null) throw cloneError(this.prefix, refusal);
    if (this.sharing === "storage" && hook.unstorable != null)
      throw cloneError(this.prefix, hook.unstorable);
    const encode = this.hosts.has(value) ? hook.transfer : hook.clone;
    if (encode == null)
      throw cloneError(
        this.prefix,
        hook.untransferred ?? `${hook.name} object could not be cloned.`,
      );
    const ports = this.hosts.has(value) ? (hook.ports?.(value) ?? []) : [];
    const values = encode(value);
    this.byte(Tag.Host);
    this.string(hook.name);
    this.u32(values.length);
    for (const each of values) this.f64(each);
    this.u32(ports.length);
    for (const port of ports) this.u32(this.ports.get(port) ?? 0);
    return true;
  }

  private uncloneable(what: string): DOMException {
    return cloneError(this.prefix, `${what} could not be cloned.`);
  }

  private reserve(size: number): void {
    if (this.length + size <= this.bytes.byteLength) return;
    let capacity = this.bytes.byteLength * 2;
    while (capacity < this.length + size) capacity *= 2;
    const next = new Uint8Array(capacity);
    next.set(this.bytes.subarray(0, this.length));
    this.bytes = next;
    this.view = new DataView(next.buffer);
  }

  private byte(value: number): void {
    this.reserve(1);
    this.bytes[this.length++] = value;
  }

  private u32(value: number): void {
    this.reserve(4);
    this.view.setUint32(this.length, value, true);
    this.length += 4;
  }

  private f64(value: number): void {
    this.reserve(8);
    this.view.setFloat64(this.length, value, true);
    this.length += 8;
  }

  private optionalNumber(value: number | null): void {
    this.byte(value == null ? 0 : 1);
    if (value != null) this.f64(value);
  }

  private raw(bytes: Uint8Array): void {
    this.u32(bytes.byteLength);
    this.reserve(bytes.byteLength);
    this.bytes.set(bytes, this.length);
    this.length += bytes.byteLength;
  }

  private string(value: string): void {
    let isWide = false;
    for (let index = 0; !isWide && index < value.length; index++)
      isWide = value.charCodeAt(index) > 0xff;
    this.byte(isWide ? 1 : 0);
    this.u32(value.length);
    this.reserve(value.length * (isWide ? 2 : 1));
    for (let index = 0; index < value.length; index++) {
      const unit = value.charCodeAt(index);
      if (isWide) {
        this.view.setUint16(this.length, unit, true);
        this.length += 2;
      } else this.bytes[this.length++] = unit;
    }
  }

  private remember(value: object): boolean {
    const index = this.seen.get(value);
    if (index != null) {
      this.byte(Tag.Reference);
      this.u32(index);
      return true;
    }
    this.seen.set(value, this.seen.size);
    return false;
  }

  private properties(value: object): void {
    const keys = Object.keys(value);
    this.u32(keys.length);
    for (const key of keys) {
      this.string(key);
      this.write(Reflect.get(value, key));
    }
  }

  private blob(value: Blob): void {
    if (value instanceof File) {
      this.byte(Tag.File);
      this.string(value.name);
      this.f64(value.lastModified);
    } else this.byte(Tag.Blob);
    this.string(value.type);
    this.raw(blobBytes(value));
  }

  private arrayView(tag: string, value: ArrayBufferView): void {
    const kind = VIEWS.findIndex(([name]) => name === tag);
    if (kind === -1) throw this.uncloneable(`#<${tag}>`);
    const shape = shapeOf(value);
    if (shape == null)
      throw this.uncloneable(
        value instanceof DataView ? "#<DataView>" : "[object Object]",
      );
    this.byte(Tag.View);
    this.byte(kind);
    this.object(value.buffer);
    this.u32(shape.offset);
    this.u32(shape.length);
    this.byte(shape.tracking ? 1 : 0);
  }

  private collection(value: Map<unknown, unknown> | Set<unknown>): void {
    if (value instanceof Set) {
      this.byte(Tag.Set);
      this.u32(value.size);
      for (const item of value) this.write(item);
      return;
    }
    this.byte(Tag.Map);
    this.u32(value.size);
    for (const [key, item] of value) {
      this.write(key);
      this.write(item);
    }
  }

  private optional(value: unknown): void {
    this.byte(typeof value === "string" ? 1 : 0);
    if (typeof value === "string") this.string(value);
  }

  private error(value: object): void {
    if (value instanceof QuotaExceededError) {
      this.byte(Tag.Quota);
      this.string(value.message);
      this.optionalNumber(value.quota);
      this.optionalNumber(value.requested);
      return;
    }
    if (value instanceof DOMException || tagOf(value) === "DOMException") {
      this.byte(Tag.Exception);
      this.string(String(Reflect.get(value, "name")));
      this.string(String(Reflect.get(value, "message")));
      return;
    }
    this.byte(Tag.Error);
    const name = String(Reflect.get(value, "name"));
    this.string(ERRORS.has(name) ? name : "Error");
    const message = Object.getOwnPropertyDescriptor(value, "message");
    this.optional(message == null ? null : String(message.value));
    this.optional(Reflect.get(value, "stack"));
    const hasCause = Object.hasOwn(value, "cause");
    this.byte(hasCause ? 1 : 0);
    if (hasCause) this.write(Reflect.get(value, "cause"));
  }

  private builtin(tag: string, value: object): boolean {
    switch (tag) {
      case "ArrayBuffer": {
        if (isDetached(value as ArrayBuffer))
          throw cloneError(
            this.prefix,
            "An ArrayBuffer is detached and could not be cloned.",
          );
        const buffer = value as ArrayBuffer;
        this.byte(Tag.ArrayBuffer);
        this.raw(new Uint8Array(buffer));
        this.f64(buffer.resizable ? buffer.maxByteLength : -1);
        return true;
      }
      case "SharedArrayBuffer": {
        if (this.sharing === "storage")
          throw cloneError(
            this.prefix,
            "A SharedArrayBuffer can not be serialized for storage.",
          );
        const id =
          this.sharing === "shared" ? registry.shared?.share(value) : 0;
        if (id == null) throw this.uncloneable(`#<${tag}>`);
        this.byte(Tag.Shared);
        this.f64(id);
        return true;
      }
      case "Boolean": {
        this.byte(Tag.BooleanObject);
        this.byte(Boolean.prototype.valueOf.call(value) ? 1 : 0);
        return true;
      }
      case "Number": {
        this.byte(Tag.NumberObject);
        this.f64(Number.prototype.valueOf.call(value));
        return true;
      }
      case "String": {
        this.byte(Tag.StringObject);
        this.string(String.prototype.valueOf.call(value));
        return true;
      }
      case "BigInt": {
        this.byte(Tag.BigIntObject);
        this.string(BigInt.prototype.toString.call(value));
        return true;
      }
      case "Date": {
        this.byte(Tag.Date);
        this.f64(Date.prototype.getTime.call(value));
        return true;
      }
      case "RegExp": {
        this.byte(Tag.RegExp);
        this.string(String(Reflect.get(value, "source")));
        this.string(String(Reflect.get(value, "flags")));
        return true;
      }
      case "Map":
      case "Set": {
        this.collection(value as Map<unknown, unknown> | Set<unknown>);
        return true;
      }
      case "Error":
      case "QuotaExceededError":
      case "DOMException": {
        this.error(value);
        return true;
      }
      case "Array": {
        this.byte(Tag.Array);
        this.u32(Number(Reflect.get(value, "length")));
        this.properties(value);
        return true;
      }
      default: {
        return false;
      }
    }
  }

  private port(value: object): boolean {
    const index = this.ports.get(value);
    if (index != null) {
      this.byte(Tag.Port);
      this.u32(index);
      return true;
    }
    if (registry.hooks?.idOf(value) != null)
      throw cloneError(
        this.prefix,
        "A MessagePort could not be cloned because it was not transferred.",
      );
    return false;
  }

  private object(value: object): void {
    if (this.remember(value) || this.port(value) || this.host(value)) return;
    const tag = tagOf(value);
    if (UNCLONEABLE.has(tag)) throw this.uncloneable(`#<${tag}>`);
    if (isPlatform(value))
      throw this.uncloneable(
        `${tag === "Object" ? value.constructor.name : tag} object`,
      );
    if (value instanceof Blob) this.blob(value);
    else if (ArrayBuffer.isView(value)) this.arrayView(tag, value);
    else if (!this.builtin(tag, value)) {
      this.byte(Tag.Object);
      this.properties(value);
    }
  }

  write(value: unknown): void {
    switch (typeof value) {
      case "undefined": {
        this.byte(Tag.Undefined);
        return;
      }
      case "boolean": {
        this.byte(value ? Tag.True : Tag.False);
        return;
      }
      case "number": {
        this.byte(Tag.Number);
        this.f64(value);
        return;
      }
      case "bigint": {
        this.byte(Tag.BigInt);
        this.string(value.toString());
        return;
      }
      case "string": {
        this.byte(Tag.String);
        this.string(value);
        return;
      }
      case "symbol":
      case "function": {
        throw this.uncloneable(String(value));
      }
      case "object": {
        if (value === null) this.byte(Tag.Null);
        else this.object(value);
      }
    }
  }

  result(): Uint8Array<ArrayBuffer> {
    return this.bytes.slice(0, this.length);
  }
}

class Reader {
  private offset = 0;
  private readonly view: DataView;
  private readonly objects: Array<unknown> = [];
  private readonly bytes: Uint8Array;
  private readonly ports: Array<object>;

  constructor(bytes: Uint8Array, ports: Array<object>) {
    this.bytes = bytes;
    this.ports = ports;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  private byte(): number {
    return this.view.getUint8(this.offset++);
  }

  private u32(): number {
    const value = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return value;
  }

  private f64(): number {
    const value = this.view.getFloat64(this.offset, true);
    this.offset += 8;
    return value;
  }

  private optionalNumber(): number | null {
    return this.byte() === 1 ? this.f64() : null;
  }

  private raw(): Uint8Array<ArrayBuffer> {
    const length = this.u32();
    const out = this.bytes.slice(this.offset, this.offset + length);
    this.offset += length;
    return out;
  }

  private string(): string {
    const isWide = this.byte() === 1;
    const length = this.u32();
    const units: Array<number> = [];
    for (let index = 0; index < length; index++) {
      if (isWide) {
        units.push(this.view.getUint16(this.offset, true));
        this.offset += 2;
      } else units.push(this.byte());
    }
    return fromCodeUnits(units);
  }

  private keep<T>(value: T): T {
    this.objects.push(value);
    return value;
  }

  private fill(target: object): void {
    const count = this.u32();
    for (let index = 0; index < count; index++) {
      const key = this.string();
      Object.defineProperty(target, key, {
        value: this.read(),
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
  }

  private arrayView(): ArrayBufferView {
    const index = this.objects.length;
    this.objects.push(null);
    const [, View] = VIEWS[this.byte()] ?? [];
    if (View == null) throw corrupt();
    const buffer = this.read();
    if (!isBuffer(buffer)) throw corrupt();
    const offset = this.u32();
    const length = this.u32();
    const view =
      this.byte() === 1
        ? new View(buffer, offset)
        : new View(buffer, offset, length);
    this.objects[index] = view;
    return view;
  }

  private map(): Map<unknown, unknown> {
    const map = this.keep(new Map<unknown, unknown>());
    const count = this.u32();
    for (let index = 0; index < count; index++) {
      const key = this.read();
      map.set(key, this.read());
    }
    return map;
  }

  private set(): Set<unknown> {
    const set = this.keep(new Set<unknown>());
    const count = this.u32();
    for (let index = 0; index < count; index++) set.add(this.read());
    return set;
  }

  private optional(): string | null {
    return this.byte() === 1 ? this.string() : null;
  }

  private error(): Error {
    const Constructor = ERRORS.get(this.string()) ?? Error;
    const message = this.optional();
    const error = this.keep(
      message == null ? new Constructor() : new Constructor(message),
    );
    const stack = this.optional();
    if (stack != null)
      Object.defineProperty(error, "stack", {
        value: stack,
        writable: true,
        configurable: true,
      });
    if (this.byte() === 1)
      Object.defineProperty(error, "cause", {
        value: this.read(),
        writable: true,
        configurable: true,
      });
    return error;
  }

  private file(): File {
    const name = this.string();
    const lastModified = this.f64();
    const type = this.string();
    return this.keep(new File([this.raw()], name, { type, lastModified }));
  }

  private container(tag: number): unknown {
    switch (tag) {
      case Tag.Array: {
        const array = this.keep<Array<unknown>>([]);
        array.length = this.u32();
        this.fill(array);
        return array;
      }
      case Tag.Object: {
        const object = this.keep({});
        this.fill(object);
        return object;
      }
      case Tag.Map: {
        return this.map();
      }
      case Tag.Set: {
        return this.set();
      }
      case Tag.Error: {
        return this.error();
      }
      case Tag.Blob: {
        const type = this.string();
        return this.keep(new Blob([this.raw()], { type }));
      }
      case Tag.File: {
        return this.file();
      }
      case Tag.View: {
        return this.arrayView();
      }
      case Tag.Port: {
        return this.keep(this.ports[this.u32()] ?? null);
      }
      case Tag.Exception: {
        const name = this.string();
        return this.keep(new DOMException(this.string(), name));
      }
      case Tag.Quota: {
        const message = this.string();
        const quota = this.optionalNumber();
        return this.keep(
          new QuotaExceededError(message, {
            quota: quota ?? undefined,
            requested: this.optionalNumber() ?? undefined,
          }),
        );
      }
      case Tag.Host: {
        const hook = hostHookNamed(this.string());
        const count = this.u32();
        const values: Array<number> = [];
        for (let index = 0; index < count; index++) values.push(this.f64());
        const ports: Array<object> = [];
        const portCount = this.u32();
        for (let index = 0; index < portCount; index++) {
          const port = this.ports[this.u32()];
          if (port != null) ports.push(port);
        }
        if (hook == null) throw corrupt();
        return this.keep(hook.create(values, ports));
      }
      default: {
        throw corrupt();
      }
    }
  }

  read(): unknown {
    const tag = this.byte();
    switch (tag) {
      case Tag.Undefined: {
        return undefined;
      }
      case Tag.Null: {
        return null;
      }
      case Tag.True: {
        return true;
      }
      case Tag.False: {
        return false;
      }
      case Tag.Number: {
        return this.f64();
      }
      case Tag.BigInt: {
        return BigInt(this.string());
      }
      case Tag.String: {
        return this.string();
      }
      case Tag.Reference: {
        return this.objects[this.u32()];
      }
      case Tag.BooleanObject: {
        return this.keep(new Object(this.byte() === 1));
      }
      case Tag.NumberObject: {
        return this.keep(new Object(this.f64()));
      }
      case Tag.StringObject: {
        return this.keep(new Object(this.string()));
      }
      case Tag.BigIntObject: {
        return this.keep(new Object(BigInt(this.string())));
      }
      case Tag.Date: {
        return this.keep(new Date(this.f64()));
      }
      case Tag.RegExp: {
        const source = this.string();
        return this.keep(new RegExp(source, this.string()));
      }
      case Tag.ArrayBuffer: {
        const bytes = this.raw();
        const maxByteLength = this.f64();
        if (maxByteLength < 0) return this.keep(bytes.buffer);
        const buffer = new ArrayBuffer(bytes.byteLength, { maxByteLength });
        new Uint8Array(buffer).set(bytes);
        return this.keep(buffer);
      }
      case Tag.Shared: {
        const buffer = registry.shared?.take(this.f64()) ?? null;
        if (buffer == null) throw corrupt();
        return this.keep(buffer);
      }
      default: {
        return this.container(tag);
      }
    }
  }
}

function bufferAt(
  item: unknown,
  buffers: Array<ArrayBuffer>,
  index: number,
  prefix: string,
): ArrayBuffer {
  if (item === null || (typeof item !== "object" && typeof item !== "function"))
    throw new TypeError(
      `${prefix}Failed to read the 'transfer' property from 'StructuredSerializeOptions': Failed to convert value to 'object'.`,
    );
  if (tagOf(item) !== "ArrayBuffer")
    throw cloneError(
      prefix,
      `Value at index ${index} does not have a transferable type.`,
    );
  const buffer = item as ArrayBuffer;
  if (buffers.includes(buffer))
    throw cloneError(
      prefix,
      `ArrayBuffer at index ${index} is a duplicate of an earlier ArrayBuffer.`,
    );
  if (isDetached(buffer))
    throw cloneError(
      prefix,
      `ArrayBuffer at index ${index} is already detached.`,
    );
  return buffer;
}

function didTransferHost(
  item: unknown,
  hosts: Array<object>,
  index: number,
  prefix: string,
): boolean {
  if (typeof item !== "object" || item === null) return false;
  const hook = hostHookOf(item);
  if (hook?.transfer == null) return false;
  if (hook.isDetached?.(item) === true)
    throw cloneError(
      prefix,
      hook.detached?.(index) ??
        `${hook.name} at index ${index} is already detached.`,
    );
  if (hosts.includes(item))
    throw cloneError(
      prefix,
      `${hook.name} at index ${index} is a duplicate of an earlier ${hook.name}.`,
    );
  hosts.push(item);
  return true;
}

function hostPorts(hosts: Array<object>): Array<object> {
  const ports: Array<object> = [];
  for (const item of hosts)
    ports.push(...(hostHookOf(item)?.ports?.(item) ?? []));
  return ports;
}

function split(
  transfer: Iterable<unknown>,
  prefix: string,
): {
  buffers: Array<ArrayBuffer>;
  indices: Array<number>;
  ports: Array<object>;
  hosts: Array<object>;
} {
  const buffers: Array<ArrayBuffer> = [];
  const indices: Array<number> = [];
  const ports: Array<object> = [];
  const hosts: Array<object> = [];
  let index = 0;
  for (const item of transfer) {
    if (didTransferHost(item, hosts, index, prefix)) {
      index++;
      continue;
    }
    const id =
      typeof item === "object" && item !== null
        ? registry.hooks?.idOf(item)
        : null;
    if (id == null) {
      const buffer = bufferAt(item, buffers, index, prefix);
      if (pinned.has(buffer))
        throw new TypeError(
          `${prefix}Provided key doesn't match [[ArrayBufferDetachKey]]`,
        );
      buffers.push(buffer);
      indices.push(index);
    } else if (id === -1)
      throw cloneError(prefix, `Port at index ${index} is already neutered.`);
    else if (ports.includes(item as object))
      throw cloneError(
        prefix,
        `Message port at index ${index} is a duplicate of an earlier port.`,
      );
    else ports.push(item as object);
    index++;
  }
  ports.push(...hostPorts(hosts));
  return { buffers, indices, ports, hosts };
}

export function transferList(options: unknown, prefix: string): Array<unknown> {
  if (options == null) return [];
  if (typeof options !== "object")
    throw new TypeError(
      `${prefix}The provided value cannot be converted to a sequence.`,
    );
  if (isIterable(options)) return [...(options as Iterable<unknown>)];
  const transfer = (options as { transfer?: unknown }).transfer;
  if (transfer == null) return [];
  if (typeof transfer !== "object" || !isIterable(transfer))
    throw new TypeError(
      `${prefix}Failed to read the 'transfer' property from 'StructuredSerializeOptions': The provided value cannot be converted to a sequence.`,
    );
  return [...(transfer as Iterable<unknown>)];
}

export function serializeMessage(
  value: unknown,
  transfer: Array<unknown>,
  prefix: string,
  source: object | null = null,
  sharing: Sharing = registry.storageDepth > 0 ? "storage" : "shared",
): Cloned {
  const { buffers, indices, ports, hosts } = split(transfer, prefix);
  const sourceIndex = source == null ? -1 : ports.indexOf(source);
  if (sourceIndex !== -1)
    throw cloneError(
      prefix,
      `Port at index ${sourceIndex} contains the source port.`,
    );
  const writer = new Writer(prefix, ports, hosts, sharing);
  writer.write(value);
  const ids = ports.map((port) => registry.hooks?.idOf(port) ?? 0);
  for (const [position, buffer] of buffers.entries()) {
    if (registry.shared?.isDetachable(buffer) === false)
      throw new TypeError(
        `${prefix}ArrayBuffer at index ${indices[position]} is not detachable and could not be transferred.`,
      );
    detach(buffer);
  }
  for (const port of ports) registry.hooks?.detach(port);
  return { bytes: writer.result(), ports: ids };
}

export function serialize(value: unknown): Uint8Array<ArrayBuffer> {
  const writer = new Writer("", [], [], "storage");
  writer.write(value);
  return writer.result();
}

export function deserialize(
  bytes: Uint8Array,
  ports: Array<object> = [],
): unknown {
  return new Reader(bytes, ports).read();
}

export function structuredClone(value: unknown, options?: unknown): unknown {
  const prefix = `Failed to execute 'structuredClone' on '${cloneScope.name}': `;
  if (arguments.length === 0)
    throw new TypeError(`${prefix}1 argument required, but only 0 present.`);
  const { bytes, ports } = serializeMessage(
    value,
    transferList(options, prefix),
    prefix,
  );
  return deserialize(
    bytes,
    ports.map((id) => registry.hooks?.create(id) ?? {}),
  );
}
