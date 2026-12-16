import type { ReadableStream, TransformStream } from "web-streams-polyfill";
import { idl, slotted } from "./idl.ts";
import { part } from "./parts.ts";

type BlobPart = string | ArrayBuffer | ArrayBufferView | Blob;
type FormDataValue = string | File;
type FormEntry = [string, FormDataValue];

const encoder = new TextEncoder();
const blobs = slotted<{
  bytes: Uint8Array<ArrayBuffer>;
  type: string;
  file: { name: string; lastModified: number } | null;
}>();

export function join(chunks: Array<Uint8Array>): Uint8Array<ArrayBuffer> {
  let length = 0;
  for (const chunk of chunks) length += chunk.byteLength;
  const out = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export function bytesOfView(
  value: ArrayBuffer | ArrayBufferView,
): Uint8Array<ArrayBuffer> {
  return ArrayBuffer.isView(value)
    ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice()
    : new Uint8Array(value).slice();
}

export function isBufferSource(
  value: unknown,
): value is ArrayBuffer | ArrayBufferView {
  return (
    ArrayBuffer.isView(value) ||
    Object.prototype.toString.call(value) === "[object ArrayBuffer]"
  );
}

export function blobBytes(blob: Blob): Uint8Array<ArrayBuffer> {
  return blobs.slots.get(blob)?.bytes ?? new Uint8Array(0);
}

function partBytes(part: BlobPart): Uint8Array {
  if (part instanceof Blob) return blobBytes(part);
  if (isBufferSource(part)) return bytesOfView(part);
  return encoder.encode(part);
}

function blobType(type: string): string {
  return [...type].every((character) => character >= " " && character <= "~")
    ? type.toLowerCase()
    : "";
}

function fileOf(file: File): { name: string; lastModified: number } {
  const fields = blobs.slot(file).file;
  if (fields == null) throw new TypeError("Illegal invocation");
  return fields;
}

function streamClass(): typeof ReadableStream {
  const global: unknown = Reflect.get(globalThis, "ReadableStream");
  return typeof global === "function"
    ? (global as typeof ReadableStream)
    : part("streams").ReadableStream;
}

export function transformClass(): typeof TransformStream {
  const global: unknown = Reflect.get(globalThis, "TransformStream");
  return typeof global === "function"
    ? (global as typeof TransformStream)
    : part("streams").TransformStream;
}

export function fileWithRawType(
  bytes: Uint8Array,
  name: string,
  type: string,
): File {
  const file = new File([new Uint8Array(bytes)], name);
  blobs.slot(file).type = type;
  return file;
}

export function decodeStream(
  source: ReadableStream<Uint8Array>,
): ReadableStream<string> {
  const reader = source.getReader();
  let pending: ReturnType<typeof reader.read> | null = reader.read();
  void pending.catch(() => {});
  const decoder = new TextDecoder();
  const Stream = streamClass();
  return new Stream<string>({
    async pull(controller) {
      for (;;) {
        const { done, value }: { done: boolean; value?: unknown } =
          await (pending ?? reader.read());
        pending = null;
        if (done) {
          const tail = decoder.decode();
          if (tail !== "") controller.enqueue(tail);
          controller.close();
          return;
        }
        if (!isBufferSource(value)) {
          const error = new TypeError(
            "The provided value is not of type '(ArrayBuffer or ArrayBufferView)'.",
          );
          await reader.cancel(error);
          throw error;
        }
        const text = decoder.decode(value, { stream: true });
        if (text !== "") {
          controller.enqueue(text);
          return;
        }
      }
    },
    async cancel(reason) {
      await reader.cancel(reason);
    },
  });
}

export class Blob {
  constructor(parts: Iterable<BlobPart> = [], options: { type?: string } = {}) {
    const chunks: Array<Uint8Array> = Array.from(parts, (part) =>
      partBytes(part),
    );
    blobs.slots.set(this, {
      bytes: join(chunks),
      type: blobType(options.type ?? ""),
      file: null,
    });
  }

  get size(): number {
    return blobs.slot(this).bytes.byteLength;
  }

  get type(): string {
    return blobs.slot(this).type;
  }

  slice(start?: number, end?: number, type?: string): Blob {
    const { bytes } = blobs.slot(this);
    const blob = new Blob([], type == null ? {} : { type });
    blobs.slot(blob).bytes = bytes.slice(start, end);
    return blob;
  }

  stream(): ReadableStream<Uint8Array> {
    const { bytes } = blobs.slot(this);
    const Stream = streamClass();
    return new Stream({
      start(controller) {
        if (bytes.byteLength > 0) controller.enqueue(new Uint8Array(bytes));
        controller.close();
      },
    });
  }

  textStream(): ReadableStream<string> {
    blobs.slot(this);
    return decodeStream(this.stream());
  }

  async text(): Promise<string> {
    return new TextDecoder().decode(blobs.slot(this).bytes);
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    return new Uint8Array(blobs.slot(this).bytes).buffer;
  }

  async bytes(): Promise<Uint8Array<ArrayBuffer>> {
    return new Uint8Array(blobs.slot(this).bytes);
  }
}

export class File extends Blob {
  constructor(
    parts: Iterable<BlobPart>,
    name: string,
    options: { type?: string; lastModified?: number } = {},
  ) {
    super(parts, options);
    blobs.slot(this).file = {
      name,
      lastModified: options.lastModified ?? Date.now(),
    };
  }

  get name(): string {
    return fileOf(this).name;
  }

  get lastModified(): number {
    return fileOf(this).lastModified;
  }

  get webkitRelativePath(): string {
    fileOf(this);
    return "";
  }
}

const fileLists = slotted<Array<File>>();

export class FileList {
  [index: number]: File;

  constructor(files: Array<File> = []) {
    fileLists.slots.set(this, files);
    for (const [index, file] of files.entries())
      Object.defineProperty(this, index, {
        value: file,
        enumerable: true,
        configurable: true,
      });
  }

  item(index: number): File | null {
    return fileLists.slot(this)[index] ?? null;
  }

  get length(): number {
    return fileLists.slot(this).length;
  }

  [Symbol.iterator](): IterableIterator<File> {
    return fileLists.slot(this).values();
  }
}

idl(Blob);
idl(File);
idl(FileList);

function entry(name: unknown, value: unknown, filename?: unknown): FormEntry {
  const key = String(name);
  if (!(value instanceof Blob)) {
    if (filename !== undefined)
      throw new TypeError(
        "Failed to execute 'append' on 'FormData': parameter 2 is not of type 'Blob'.",
      );
    return [key, String(value)];
  }
  if (filename === undefined && value instanceof File) return [key, value];
  return [
    key,
    new File(
      [value],
      filename === undefined
        ? value instanceof File
          ? value.name
          : "blob"
        : String(filename),
      value instanceof File
        ? { type: value.type, lastModified: value.lastModified }
        : { type: value.type },
    ),
  ];
}

export const FORM_ENTRIES = Symbol("formEntries");
export const FORM_DATA = Symbol("formData");

function isForm(
  value: unknown,
): value is {
  [FORM_ENTRIES]: (submitter: unknown) => Array<FormEntry>;
  [FORM_DATA]: (formData: object) => void;
} {
  return (
    typeof value === "object" &&
    value != null &&
    typeof Reflect.get(value, FORM_ENTRIES) === "function" &&
    typeof Reflect.get(value, FORM_DATA) === "function"
  );
}

const formLists = slotted<Array<FormEntry>>();

export class FormData {
  constructor(form?: unknown, submitter?: unknown) {
    const list: Array<FormEntry> = [];
    formLists.slots.set(this, list);
    if (form === undefined) return;
    if (!isForm(form))
      throw new TypeError(
        "Failed to construct 'FormData': parameter 1 is not of type 'HTMLFormElement'.",
      );
    list.push(...form[FORM_ENTRIES](submitter ?? null));
    form[FORM_DATA](this);
  }

  append(name: string, value: string | Blob, filename?: string): void {
    formLists.slot(this).push(entry(name, value, filename));
  }

  delete(name: string): void {
    const list = formLists.slot(this);
    const kept = list.filter(([key]) => key !== name);
    list.splice(0, list.length, ...kept);
  }

  get(name: string): FormDataValue | null {
    return formLists.slot(this).find(([key]) => key === name)?.[1] ?? null;
  }

  getAll(name: string): Array<FormDataValue> {
    const values: Array<FormDataValue> = [];
    for (const [key, value] of formLists.slot(this))
      if (key === name) values.push(value);
    return values;
  }

  has(name: string): boolean {
    return formLists.slot(this).some(([key]) => key === name);
  }

  set(name: string, value: string | Blob, filename?: string): void {
    const list = formLists.slot(this);
    const next = entry(name, value, filename);
    const index = list.findIndex(([key]) => key === next[0]);
    if (index === -1) {
      list.push(next);
      return;
    }
    this.delete(next[0]);
    list.splice(index, 0, next);
  }

  *entries(): IterableIterator<FormEntry> {
    for (const [name, value] of formLists.slot(this)) yield [name, value];
  }

  *keys(): IterableIterator<string> {
    for (const [name] of formLists.slot(this)) yield name;
  }

  *values(): IterableIterator<FormDataValue> {
    for (const [, value] of formLists.slot(this)) yield value;
  }

  forEach(
    callback: (value: FormDataValue, name: string, form: FormData) => void,
    thisArg?: unknown,
  ): void {
    for (const [name, value] of formLists.slot(this))
      callback.call(thisArg, value, name, this);
  }

  [Symbol.iterator](): IterableIterator<FormEntry> {
    return this.entries();
  }
}

idl(FormData);

const BOUNDARY =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

function crlf(text: string): string {
  return text.replaceAll(/\r\n|\r|\n/g, "\r\n");
}

function quoted(text: string): string {
  return text
    .replaceAll("\n", "%0A")
    .replaceAll("\r", "%0D")
    .replaceAll('"', "%22");
}

export function encodeMultipart(form: FormData): {
  bytes: Uint8Array<ArrayBuffer>;
  type: string;
} {
  let boundary = "----WebKitFormBoundary";
  for (let index = 0; index < 16; index++)
    boundary += BOUNDARY[Math.floor(Math.random() * BOUNDARY.length)];
  const chunks: Array<Uint8Array> = [];
  for (const [name, value] of form) {
    const head = `--${boundary}\r\nContent-Disposition: form-data; name="${quoted(crlf(name))}"`;
    if (typeof value === "string") {
      chunks.push(encoder.encode(`${head}\r\n\r\n${crlf(value)}\r\n`));
      continue;
    }
    const type = value.type === "" ? "application/octet-stream" : value.type;
    chunks.push(
      encoder.encode(
        `${head}; filename="${quoted(value.name)}"\r\nContent-Type: ${type}\r\n\r\n`,
      ),
      blobBytes(value),
      encoder.encode("\r\n"),
    );
  }
  chunks.push(encoder.encode(`--${boundary}--\r\n`));
  return {
    bytes: join(chunks),
    type: `multipart/form-data; boundary=${boundary}`,
  };
}
