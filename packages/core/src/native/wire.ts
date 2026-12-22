import type { Blob as WebBlob, File as WebFile } from "#web/form-data";
import { blobBytes } from "#web/form-data";
import { indexOf, int32, show } from "./validate.ts";

type View = ArrayBufferView | ArrayBuffer;

type ViewConstructor = new (
  buffer: ArrayBuffer,
  byteOffset?: number,
  length?: number,
) => View;

const VIEWS: Record<string, ViewConstructor | undefined> = {
  Uint8Array,
  Int8Array,
  Uint8ClampedArray,
  Uint16Array,
  Int16Array,
  Uint32Array,
  Int32Array,
  Float32Array,
  Float64Array,
  BigInt64Array,
  BigUint64Array,
  DataView,
};

export const nodes: { id: (value: unknown) => number | null } = {
  id: () => null,
};

export type Objects = {
  handle: (value: unknown) => number;
  object: (handle: unknown, name: string) => unknown;
};

function noObjects(): never {
  throw new TypeError("a native object can't cross here");
}

const Json = {
  Null: 0,
  False: 1,
  True: 2,
  Number: 3,
  String: 4,
  Array: 5,
  Object: 6,
} as const;

type Grow = (size: number, writer: Writer) => ArrayBuffer;

export class Writer {
  private view: DataView;
  private bytes: Uint8Array;
  private readonly grow: Grow;
  offset = 0;
  objects: Objects | null = null;

  constructor(buffer: ArrayBuffer, grow: Grow) {
    this.view = new DataView(buffer);
    this.bytes = new Uint8Array(buffer);
    this.grow = grow;
  }

  private reserve(size: number): number {
    const at = this.offset;
    const end = at + size;
    if (end > this.bytes.byteLength)
      this.move(Math.max(end, this.bytes.byteLength * 2));
    this.offset = end;
    return at;
  }

  move(size = this.bytes.byteLength): void {
    const next = this.grow(size, this);
    const bytes = new Uint8Array(next);
    bytes.set(this.bytes.subarray(0, this.offset));
    this.view = new DataView(next);
    this.bytes = bytes;
  }

  get buffer(): ArrayBuffer {
    return this.bytes.buffer as ArrayBuffer;
  }

  reset(): this {
    this.offset = 0;
    this.objects = null;
    return this;
  }

  u8(value: number): void {
    const at = this.reserve(1);
    this.view.setUint8(at, value);
  }

  bool(isSet: boolean): void {
    const at = this.reserve(1);
    this.view.setUint8(at, isSet ? 1 : 0);
  }

  i32(value: number): void {
    const at = this.reserve(4);
    this.view.setInt32(at, int32(value), true);
  }

  len(value: number): void {
    const at = this.reserve(4);
    this.view.setUint32(at, value, true);
  }

  f64(value: number): void {
    const at = this.reserve(8);
    this.view.setFloat64(at, value, true);
  }

  i64(value: bigint): void {
    const at = this.reserve(8);
    this.view.setBigInt64(at, value, true);
  }

  str(value: string): void {
    const length = value.length;
    this.len(length);
    let at = this.reserve(length * 2);
    const view = this.view;
    for (let index = 0; index < length; index += 1) {
      view.setUint16(at, value.charCodeAt(index), true);
      at += 2;
    }
  }

  buf(value: View): void {
    const source = ArrayBuffer.isView(value)
      ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
      : new Uint8Array(value);
    this.len(source.byteLength);
    const at = this.reserve(source.byteLength);
    this.bytes.set(source, at);
  }

  obj(value: unknown): void {
    this.f64((this.objects ?? { handle: noObjects }).handle(value));
  }

  node(value: unknown): void {
    const id = nodes.id(value);
    if (id == null)
      throw new TypeError(`expected an Element, got ${show(value)}`);
    this.f64(id);
  }

  blob(value: WebBlob): void {
    this.str(value.type);
    this.buf(blobBytes(value));
  }

  file(value: WebFile): void {
    this.blob(value);
    this.str(value.name);
    this.f64(value.lastModified);
  }

  bad(): never {
    throw new TypeError("this value can't cross to native code");
  }

  index(values: Array<string>, value: unknown): number {
    return indexOf(values, value);
  }

  arr<T>(
    values: ReadonlyArray<T>,
    item: (writer: this, value: T) => void,
  ): void {
    this.len(values.length);
    for (const value of values) item(this, value);
  }

  dict<T>(
    values: Readonly<Record<string, T>>,
    item: (writer: this, value: T) => void,
  ): void {
    const entries = Object.entries(values);
    this.len(entries.length);
    for (const [key, value] of entries) {
      this.str(key);
      item(this, value);
    }
  }

  opt<T>(
    value: T | null | undefined,
    item: (writer: this, value: T) => void,
  ): void {
    if (value == null) {
      this.u8(0);
      return;
    }
    this.u8(1);
    item(this, value);
  }

  json(value: unknown): void {
    if (value == null) this.u8(Json.Null);
    else if (typeof value === "boolean")
      this.u8(value ? Json.True : Json.False);
    else if (typeof value === "number") {
      this.u8(Json.Number);
      this.f64(value);
    } else if (typeof value === "string") {
      this.u8(Json.String);
      this.str(value);
    } else if (Array.isArray(value)) {
      this.u8(Json.Array);
      this.arr(value as Array<unknown>, (writer, item) => writer.json(item));
    } else if (typeof value === "object") {
      this.u8(Json.Object);
      this.dict(value as Record<string, unknown>, (writer, item) =>
        writer.json(item),
      );
    } else throw new TypeError(`a ${typeof value} can't cross to native code`);
  }
}

export class Reader {
  private readonly view: DataView;
  private offset: number;
  private readonly end: number;
  private readonly objects: Objects | null;

  constructor(
    buffer: ArrayBuffer,
    length = buffer.byteLength,
    objects: Objects | null = null,
  ) {
    this.view = new DataView(buffer);
    this.offset = 0;
    this.end = length;
    this.objects = objects;
  }

  private take(size: number): number {
    const at = this.offset;
    if (at + size > this.end) this.bad();
    this.offset = at + size;
    return at;
  }

  blob(): Blob {
    const type = this.str();
    return new Blob([this.buf("Uint8Array") as Uint8Array<ArrayBuffer>], {
      type,
    });
  }

  file(): File {
    const type = this.str();
    const bytes = this.buf("Uint8Array") as Uint8Array<ArrayBuffer>;
    const name = this.str();
    return new File([bytes], name, { type, lastModified: this.f64() });
  }

  bad(): never {
    throw new DOMException("native code sent malformed data", "DataError");
  }

  obj(name: string): unknown {
    const handle = this.f64();
    if (handle === 0) this.bad();
    return (this.objects ?? { object: noObjects }).object(handle, name);
  }

  u8(): number {
    return this.view.getUint8(this.take(1));
  }

  bool(): boolean {
    return this.view.getUint8(this.take(1)) !== 0;
  }

  i32(): number {
    return this.view.getInt32(this.take(4), true);
  }

  len(): number {
    return this.view.getUint32(this.take(4), true);
  }

  f64(): number {
    return this.view.getFloat64(this.take(8), true);
  }

  i64(): bigint {
    return this.view.getBigInt64(this.take(8), true);
  }

  str(): string {
    const length = this.len();
    let at = this.take(length * 2);
    const view = this.view;
    let text = "";
    for (let start = 0; start < length; start += 4096) {
      const count = Math.min(4096, length - start);
      const units = Array.from<number>({ length: count });
      for (let index = 0; index < count; index += 1) {
        units[index] = view.getUint16(at, true);
        at += 2;
      }
      text += String.fromCharCode(...units);
    }
    return text;
  }

  buf(type: string): View {
    const length = this.len();
    const at = this.take(length);
    const copy = this.view.buffer.slice(at, at + length) as ArrayBuffer;
    const View = VIEWS[type];
    return View == null ? copy : new View(copy);
  }

  arr<T>(item: (reader: this) => T): Array<T> {
    const length = this.len();
    const out = Array.from<T>({ length });
    for (let index = 0; index < length; index += 1) out[index] = item(this);
    return out;
  }

  dict<T>(item: (reader: this) => T): Record<string, T> {
    const length = this.len();
    const out: Record<string, T> = {};
    for (let index = 0; index < length; index += 1) {
      const key = this.str();
      out[key] = item(this);
    }
    return out;
  }

  opt<T, Absent extends null | undefined>(
    item: (reader: this) => T,
    absent: Absent,
  ): T | Absent {
    return this.u8() === 0 ? absent : item(this);
  }

  json(): unknown {
    switch (this.u8()) {
      case Json.Null: {
        return null;
      }
      case Json.False: {
        return false;
      }
      case Json.True: {
        return true;
      }
      case Json.Number: {
        return this.f64();
      }
      case Json.String: {
        return this.str();
      }
      case Json.Array: {
        return this.arr((reader) => reader.json());
      }
      case Json.Object: {
        return this.dict((reader) => reader.json());
      }
      default: {
        return this.bad();
      }
    }
  }
}
