import type { WritableStream } from "web-streams-polyfill";
import { nativeHost } from "#connection";
import type { FileEntry } from "./file-system.native.ts";
import { StorageManager } from "./data-store.ts";
import { define } from "./define.ts";
import Native from "./file-system.native.ts";
import { bytesOfView, File, isBufferSource } from "./form-data.ts";
import { exposeInterfaces, idl, slotted } from "./idl.ts";
import { part } from "./parts.ts";

type Kind = "file" | "directory";
type Entry = { origin: string; names: Array<string>; kind: Kind };
type WriteParams = {
  type?: unknown;
  data?: unknown;
  position?: unknown;
  size?: unknown;
};
type Writing = {
  file: number;
  cursor: number;
  token: number;
  swap: string;
  target: Entry;
  isDone: boolean;
  host: ReturnType<typeof nativeHost>;
};

const TOKEN = Symbol("FileSystem");
const NOT_FOUND =
  "A requested file or directory could not be found at the time an operation was processed.";
const MISMATCH =
  "The path supplied exists, but was not an entry of requested type.";
const NOT_EMPTY = "The object can not be modified in this way.";
const LOCKED =
  "An attempt was made to modify an object where modifications are not allowed.";
const BUSY =
  "Access Handles cannot be created if there is another open Access Handle or Writable stream associated with the same file.";
const READ_ONLY = "Cannot write to access handle in 'read-only' mode";

const MIME_TYPES: Record<string, string> = {};
for (const [type, extensions] of [
  ["text/plain", "txt text"],
  ["text/html", "html htm shtml shtm"],
  ["application/xhtml+xml", "xhtml xht xhtm"],
  ["text/css", "css"],
  ["text/javascript", "js mjs"],
  ["application/json", "json"],
  ["text/xml", "xml xsl xbl"],
  ["image/svg+xml", "svg svgz"],
  ["image/png", "png"],
  ["image/apng", "apng"],
  ["image/jpeg", "jpg jpeg jfif pjpeg pjp"],
  ["image/gif", "gif"],
  ["image/webp", "webp"],
  ["image/avif", "avif"],
  ["image/bmp", "bmp"],
  ["image/x-icon", "ico"],
  ["image/tiff", "tif tiff"],
  ["image/jxl", "jxl"],
  ["application/wasm", "wasm"],
  ["application/pdf", "pdf"],
  ["application/zip", "zip"],
  ["application/gzip", "gz tgz"],
  ["audio/mpeg", "mp3"],
  ["video/mp4", "mp4 m4v"],
  ["audio/x-m4a", "m4a"],
  ["video/webm", "webm"],
  ["audio/ogg", "ogg oga opus"],
  ["video/ogg", "ogv ogm"],
  ["audio/flac", "flac"],
  ["audio/wav", "wav"],
  ["text/csv", "csv"],
  ["text/vtt", "vtt"],
  ["text/calendar", "ics"],
  ["application/epub+zip", "epub"],
  ["application/font-woff", "woff"],
  ["text/markdown", "md"],
  ["application/octet-stream", "bin exe"],
  ["multipart/related", "mht mhtml"],
  ["application/x-chrome-extension", "crx"],
  ["application/msword", "doc"],
  [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "docx",
  ],
  ["application/vnd.ms-excel", "xls"],
  ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"],
  ["application/vnd.ms-powerpoint", "ppt"],
  [
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "pptx",
  ],
  ["application/rtf", "rtf"],
  ["application/x-shockwave-flash", "swf"],
  ["application/vnd.android.package-archive", "apk"],
  ["application/x-tar", "tar"],
  ["message/rfc822", "eml"],
  ["video/mpeg", "mpeg mpg"],
  ["video/matroska", "mkv"],
  ["application/rdf+xml", "rdf"],
  ["application/rss+xml", "rss"],
] as const)
  for (const extension of extensions.split(" ")) MIME_TYPES[extension] = type;

const entries = slotted<Entry>();
const accessHandles = slotted<{
  file: number;
  cursor: number;
  token: number;
  mode: string;
  isClosed: boolean;
}>();
const writings = slotted<Writing>();
const released = new FinalizationRegistry<Writing>((writing) => {
  if (writing.host === nativeHost()) discard(writing);
});

function failure(method: string, owner: string): string {
  return `Failed to execute '${method}' on '${owner}': `;
}

function domError(message: string, name: string): DOMException {
  return new DOMException(message, name);
}

function required(
  args: ArrayLike<unknown>,
  method: string,
  owner: string,
): void {
  if (args.length === 0)
    throw new TypeError(
      `${failure(method, owner)}1 argument required, but only 0 present.`,
    );
}

function dictionary<T extends object>(
  value: unknown,
  type: string,
  method: string,
  owner: string,
): Partial<T> {
  if (value == null) return {};
  if (typeof value !== "object" && typeof value !== "function")
    throw new TypeError(
      `${failure(method, owner)}The provided value is not of type '${type}'.`,
    );
  return value;
}

const ENUMS = {
  FileSystemWritableFileStreamMode: ["exclusive", "siloed"],
  FileSystemSyncAccessHandleMode: [
    "readwrite",
    "read-only",
    "readwrite-unsafe",
  ],
  WriteCommandType: ["write", "seek", "truncate"],
};

function enumValue(
  value: unknown,
  type: keyof typeof ENUMS,
  fallback: string,
  where: string,
): string {
  if (value === undefined) return fallback;
  const text = String(value);
  if (!ENUMS[type].includes(text))
    throw new TypeError(
      `${where}The provided value '${text}' is not a valid enum value of type ${type}.`,
    );
  return text;
}

function validName(value: unknown, method: string, owner: string): string {
  const name = String(value).toWellFormed();
  if (
    name === "" ||
    name === "." ||
    name === ".." ||
    name.includes("/") ||
    name.includes("\\")
  )
    throw new TypeError(`${failure(method, owner)}Name is not allowed.`);
  return name;
}

function pathOf(entry: Entry, extra: Array<string> = []): string {
  return ["r", ...entry.names, ...extra].join("/");
}

function kindAt(entry: Entry, extra: Array<string> = []): Kind | null {
  return Native.kind(entry.origin, pathOf(entry, extra)) as Kind | null;
}

function existing(entry: Entry, kind: Kind): void {
  if (kindAt(entry) !== kind) throw domError(NOT_FOUND, "NotFoundError");
}

function isLocked(entry: Entry): boolean {
  return Native.isLocked(entry.origin, pathOf(entry));
}

function child(entry: Entry, name: string, kind: Kind): Entry {
  return { origin: entry.origin, names: [...entry.names, name], kind };
}

function handleFor(entry: Entry): FileSystemHandle {
  return entry.kind === "file"
    ? new FileSystemFileHandle(TOKEN, entry)
    : new FileSystemDirectoryHandle(TOKEN, entry);
}

function readAll(entry: Entry): Uint8Array<ArrayBuffer> {
  const file = Native.open(entry.origin, pathOf(entry));
  try {
    return new Uint8Array(Native.read(file, 0, Native.size(file)));
  } finally {
    Native.close(file);
  }
}

function discard(writing: Writing): void {
  if (writing.isDone) return;
  writing.isDone = true;
  try {
    Native.close(writing.file);
    Native.remove(writing.target.origin, writing.swap);
  } finally {
    Native.unlock(writing.token);
  }
}

export class FileSystemHandle {
  constructor(token?: symbol, entry?: Entry) {
    if (token !== TOKEN || entry == null)
      throw new TypeError(
        "Failed to construct 'FileSystemHandle': Illegal constructor",
      );
    entries.slots.set(this, entry);
  }

  get kind(): Kind {
    return entries.slot(this).kind;
  }

  get name(): string {
    return entries.slot(this).names.at(-1) ?? "";
  }

  async isSameEntry(...args: Array<unknown>): Promise<boolean> {
    const entry = entries.slot(this);
    required(args, "isSameEntry", "FileSystemHandle");
    const other = entries.slots.get(args[0] as object);
    if (other == null)
      throw new TypeError(
        `${failure("isSameEntry", "FileSystemHandle")}parameter 1 is not of type 'FileSystemHandle'.`,
      );
    return (
      other.kind === entry.kind &&
      other.origin === entry.origin &&
      pathOf(other) === pathOf(entry)
    );
  }

  async queryPermission(): Promise<PermissionState> {
    entries.slot(this);
    return "granted";
  }

  async requestPermission(): Promise<PermissionState> {
    entries.slot(this);
    return "granted";
  }

  async remove(options?: unknown): Promise<void> {
    const entry = entries.slot(this);
    const { recursive } = dictionary<{ recursive: unknown }>(
      options,
      "FileSystemRemoveOptions",
      "remove",
      "FileSystemHandle",
    );
    const kind = kindAt(entry);
    if (kind == null) {
      if (entry.kind === "directory")
        throw domError(NOT_FOUND, "NotFoundError");
      return;
    }
    if (isLocked(entry))
      throw domError(
        `${failure("remove", "FileSystemHandle")}${LOCKED}`,
        "NoModificationAllowedError",
      );
    if (
      kind === "directory" &&
      recursive !== true &&
      Native.list(entry.origin, pathOf(entry)).length > 0
    )
      throw domError(NOT_EMPTY, "InvalidModificationError");
    Native.remove(entry.origin, pathOf(entry));
  }
}

export class FileSystemFileHandle extends FileSystemHandle {
  async getFile(): Promise<File> {
    const entry = entries.slot(this);
    existing(entry, "file");
    const extension = /\.([^.]+)$/u.exec(this.name)?.[1]?.toLowerCase() ?? "";
    return new File([readAll(entry)], this.name, {
      type: MIME_TYPES[extension] ?? "",
      lastModified: Native.modified(entry.origin, pathOf(entry)),
    });
  }

  async createWritable(
    options?: unknown,
  ): Promise<FileSystemWritableFileStream> {
    const entry = entries.slot(this);
    const where = failure("createWritable", "FileSystemFileHandle");
    const parsed = dictionary<{ keepExistingData: unknown; mode: unknown }>(
      options,
      "FileSystemCreateWritableOptions",
      "createWritable",
      "FileSystemFileHandle",
    );
    const isKeep = Boolean(parsed.keepExistingData);
    const mode = enumValue(
      parsed.mode,
      "FileSystemWritableFileStreamMode",
      "siloed",
      `${where}Failed to read the 'mode' property from 'FileSystemCreateWritableOptions': `,
    );
    const token = Native.lock(entry.origin, pathOf(entry), mode);
    if (token === 0)
      throw domError(`${where}${LOCKED}`, "NoModificationAllowedError");
    try {
      const parent = entry.names.slice(0, -1);
      const taken = new Set(
        kindAt({ ...entry, names: parent }) === "directory"
          ? Native.list(entry.origin, pathOf({ ...entry, names: parent })).map(
              ({ name }: FileEntry) => name,
            )
          : [],
      );
      let swapName = `${this.name}.crswap`;
      for (let index = 1; taken.has(swapName); index += 1)
        swapName = `${this.name}.${index}.crswap`;
      const swap = pathOf({ ...entry, names: [...parent, swapName] });
      if (isKeep && kindAt(entry) === "file")
        Native.copy(entry.origin, pathOf(entry), swap);
      else Native.createFile(entry.origin, swap);
      const writing: Writing = {
        file: Native.open(entry.origin, swap),
        cursor: 0,
        token,
        swap,
        target: { ...entry, names: [...entry.names] },
        isDone: false,
        host: nativeHost(),
      };
      return createWritableStream(writing, mode);
    } catch (error) {
      Native.unlock(token);
      throw error;
    }
  }

  async move(...args: Array<unknown>): Promise<void> {
    const entry = entries.slot(this);
    required(args, "move", "FileSystemFileHandle");
    const where = failure("move", "FileSystemFileHandle");
    const destination = entries.slots.get(args[0] as object);
    const isDirectory = destination?.kind === "directory";
    const parent = isDirectory
      ? destination
      : {
          ...entry,
          names: entry.names.slice(0, -1),
          kind: "directory" as const,
        };
    let name: string;
    try {
      name = validName(
        isDirectory ? (args[1] ?? this.name) : args[0],
        "move",
        "FileSystemFileHandle",
      );
    } catch {
      throw new TypeError(where.slice(0, -2));
    }
    existing(entry, "file");
    if (isLocked(entry))
      throw domError(
        `${where}Failed to move ${this.name}. A FileSystemHandle cannot be moved while it is locked.`,
        "NoModificationAllowedError",
      );
    existing(parent, "directory");
    const target = child(parent, name, "file");
    if (kindAt(target) === "directory" || isLocked(target))
      throw domError(
        `${where}Failed to move ${this.name} to ${name}. A FileSystemHandle cannot be moved to a destination which is locked.`,
        "NoModificationAllowedError",
      );
    Native.move(entry.origin, pathOf(entry), pathOf(target));
    entry.names = target.names;
  }

  async createSyncAccessHandle(
    options?: unknown,
  ): Promise<FileSystemSyncAccessHandle> {
    const entry = entries.slot(this);
    const where = failure("createSyncAccessHandle", "FileSystemFileHandle");
    const parsed = dictionary<{ mode: unknown }>(
      options,
      "FileSystemCreateSyncAccessHandleOptions",
      "createSyncAccessHandle",
      "FileSystemFileHandle",
    );
    const mode = enumValue(
      parsed.mode,
      "FileSystemSyncAccessHandleMode",
      "readwrite",
      `${where}Failed to read the 'mode' property from 'FileSystemCreateSyncAccessHandleOptions': `,
    );
    const token = Native.lock(
      entry.origin,
      pathOf(entry),
      mode === "readwrite" ? "exclusive" : mode,
    );
    if (token === 0)
      throw domError(`${where}${BUSY}`, "NoModificationAllowedError");
    try {
      const isMissing = kindAt(entry) == null;
      if (isMissing) Native.createFile(entry.origin, pathOf(entry));
      const file = Native.open(entry.origin, pathOf(entry));
      if (isMissing) Native.remove(entry.origin, pathOf(entry));
      return new FileSystemSyncAccessHandle(TOKEN, {
        file,
        cursor: 0,
        token,
        mode,
        isClosed: false,
      });
    } catch (error) {
      Native.unlock(token);
      throw error;
    }
  }
}

const iterators = new WeakMap<object, () => Promise<IteratorResult<unknown>>>();
const ITERATOR = Object.create(
  Object.getPrototypeOf(
    Object.getPrototypeOf(
      Object.getPrototypeOf((async function* () {})()) as object,
    ) as object,
  ) as object,
  {
    next: {
      value: async function next(this: object) {
        const step = iterators.get(this);
        if (step == null) throw new TypeError("Illegal invocation");
        return step();
      },
      writable: true,
      enumerable: true,
      configurable: true,
    },
    [Symbol.toStringTag]: {
      value: "FileSystemDirectoryHandle AsyncIterator",
      configurable: true,
    },
  },
) as object;

function directoryIterator(
  entry: Entry,
  shape: "entries" | "keys" | "values",
): AsyncIterator<unknown> {
  const state: { list: Array<FileEntry> | null; index: number } = {
    list: null,
    index: 0,
  };
  const iterator = Object.create(ITERATOR) as AsyncIterator<unknown>;
  iterators.set(iterator, async () => {
    if (state.list == null) {
      existing(entry, "directory");
      state.list = Native.list(entry.origin, pathOf(entry));
    }
    const found = state.list[state.index];
    if (found == null) return { done: true, value: undefined };
    state.index += 1;
    const name = found.name;
    if (shape === "keys") return { done: false, value: name };
    const handle = handleFor(
      child(entry, name, found.isDirectory ? "directory" : "file"),
    );
    return { done: false, value: shape === "values" ? handle : [name, handle] };
  });
  return iterator;
}

export class FileSystemDirectoryHandle extends FileSystemHandle {
  entries(): AsyncIterator<unknown> {
    return directoryIterator(entries.slot(this), "entries");
  }

  keys(): AsyncIterator<unknown> {
    return directoryIterator(entries.slot(this), "keys");
  }

  values(): AsyncIterator<unknown> {
    return directoryIterator(entries.slot(this), "values");
  }

  async getFileHandle(...args: Array<unknown>): Promise<FileSystemFileHandle> {
    return lookup(
      this,
      args,
      "file",
      "getFileHandle",
    ) as Promise<FileSystemFileHandle>;
  }

  async getDirectoryHandle(
    ...args: Array<unknown>
  ): Promise<FileSystemDirectoryHandle> {
    return lookup(
      this,
      args,
      "directory",
      "getDirectoryHandle",
    ) as Promise<FileSystemDirectoryHandle>;
  }

  async removeEntry(...args: Array<unknown>): Promise<void> {
    const entry = entries.slot(this);
    const method = "removeEntry";
    const owner = "FileSystemDirectoryHandle";
    required(args, method, owner);
    const name = validName(args[0], method, owner);
    const { recursive } = dictionary<{ recursive: unknown }>(
      args[1],
      "FileSystemRemoveOptions",
      method,
      owner,
    );
    existing(entry, "directory");
    const kind = kindAt(entry, [name]);
    if (kind == null) throw domError(NOT_FOUND, "NotFoundError");
    const target = child(entry, name, kind);
    if (isLocked(target))
      throw domError(
        `${failure(method, owner)}${LOCKED}`,
        "NoModificationAllowedError",
      );
    if (
      kind === "directory" &&
      recursive !== true &&
      Native.list(entry.origin, pathOf(target)).length > 0
    )
      throw domError(NOT_EMPTY, "InvalidModificationError");
    Native.remove(entry.origin, pathOf(target));
  }

  async resolve(...args: Array<unknown>): Promise<Array<string> | null> {
    const entry = entries.slot(this);
    required(args, "resolve", "FileSystemDirectoryHandle");
    const other = entries.slots.get(args[0] as object);
    if (other == null)
      throw new TypeError(
        `${failure("resolve", "FileSystemDirectoryHandle")}parameter 1 is not of type 'FileSystemHandle'.`,
      );
    if (
      other.origin !== entry.origin ||
      entry.names.some((name, index) => other.names[index] !== name) ||
      other.names.length < entry.names.length
    )
      return null;
    return other.names.slice(entry.names.length);
  }
}

async function lookup(
  self: object,
  args: Array<unknown>,
  kind: Kind,
  method: string,
): Promise<FileSystemHandle> {
  const entry = entries.slot(self);
  const owner = "FileSystemDirectoryHandle";
  required(args, method, owner);
  const name = validName(args[0], method, owner);
  const { create } = dictionary<{ create: unknown }>(
    args[1],
    kind === "file"
      ? "FileSystemGetFileOptions"
      : "FileSystemGetDirectoryOptions",
    method,
    owner,
  );
  existing(entry, "directory");
  const target = child(entry, name, kind);
  const found = kindAt(target);
  if (found != null && found !== kind)
    throw domError(MISMATCH, "TypeMismatchError");
  if (found == null) {
    if (create !== true) throw domError(NOT_FOUND, "NotFoundError");
    if (kind === "file") Native.createFile(entry.origin, pathOf(target));
    else Native.createDirectory(entry.origin, pathOf(target));
  }
  return handleFor(target);
}

export class FileSystemSyncAccessHandle {
  constructor(
    token?: symbol,
    state?: {
      file: number;
      cursor: number;
      token: number;
      mode: string;
      isClosed: boolean;
    },
  ) {
    if (token !== TOKEN || state == null)
      throw new TypeError(
        "Failed to construct 'FileSystemSyncAccessHandle': Illegal constructor",
      );
    accessHandles.slots.set(this, state);
  }

  get mode(): string {
    return accessHandles.slot(this).mode;
  }

  read(...args: Array<unknown>): number {
    return transfer(this, args, "read");
  }

  write(...args: Array<unknown>): number {
    return transfer(this, args, "write");
  }

  truncate(...args: Array<unknown>): void {
    const state = accessHandles.slot(this);
    const where = failure("truncate", "FileSystemSyncAccessHandle");
    required(args, "truncate", "FileSystemSyncAccessHandle");
    const size = unsigned(args[0], where);
    ensureWritable(state, where);
    Native.truncate(state.file, size);
    state.cursor = Math.min(state.cursor, size);
  }

  getSize(): number {
    const state = accessHandles.slot(this);
    if (state.isClosed)
      throw domError(
        `${failure("getSize", "FileSystemSyncAccessHandle")}The file was already closed`,
        "InvalidStateError",
      );
    return Native.size(state.file);
  }

  flush(): void {
    const state = accessHandles.slot(this);
    ensureWritable(state, failure("flush", "FileSystemSyncAccessHandle"));
    Native.flush(state.file);
  }

  close(): void {
    const state = accessHandles.slot(this);
    if (state.isClosed) return;
    state.isClosed = true;
    try {
      Native.close(state.file);
    } finally {
      Native.unlock(state.token);
    }
  }
}

function ensureWritable(
  state: { isClosed: boolean; mode: string },
  where: string,
): void {
  if (state.isClosed)
    throw domError(`${where}The file was already closed`, "InvalidStateError");
  if (state.mode === "read-only")
    throw domError(`${where}${READ_ONLY}`, "NoModificationAllowedError");
}

function transfer(
  self: object,
  args: Array<unknown>,
  method: "read" | "write",
): number {
  const state = accessHandles.slot(self);
  const where = failure(method, "FileSystemSyncAccessHandle");
  required(args, method, "FileSystemSyncAccessHandle");
  const [buffer, options] = args;
  if (!isBufferSource(buffer))
    throw new TypeError(
      `${where}The provided value is not of type '([AllowShared] ArrayBuffer or [AllowShared] ArrayBufferView)'.`,
    );
  const { at } = dictionary<{ at: unknown }>(
    options,
    "FileSystemReadWriteOptions",
    method,
    "FileSystemSyncAccessHandle",
  );
  const offset =
    at === undefined
      ? state.cursor
      : unsigned(
          at,
          `${where}Failed to read the 'at' property from 'FileSystemReadWriteOptions': `,
        );
  if (state.isClosed)
    throw domError(
      `${where}The access handle was already closed`,
      "InvalidStateError",
    );
  const view = ArrayBuffer.isView(buffer)
    ? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
    : new Uint8Array(buffer);
  if (method === "read") {
    const bytes = new Uint8Array(
      Native.read(state.file, offset, view.byteLength),
    );
    view.set(bytes);
    state.cursor = offset + bytes.byteLength;
    return bytes.byteLength;
  }
  if (state.mode === "read-only")
    throw domError(`${where}${READ_ONLY}`, "NoModificationAllowedError");
  Native.write(state.file, offset, new Uint8Array(view).buffer);
  state.cursor = offset + view.byteLength;
  return view.byteLength;
}

function unsigned(value: unknown, where: string): number {
  const number = Math.trunc(Number(value));
  if (
    !Number.isFinite(number) ||
    number < 0 ||
    number > Number.MAX_SAFE_INTEGER
  )
    throw new TypeError(
      `${where}Value is outside the 'unsigned long long' value range.`,
    );
  return number;
}

async function bytesOf(data: unknown): Promise<Uint8Array<ArrayBuffer>> {
  if (isBufferSource(data)) return bytesOfView(data);
  if (data instanceof Blob) return new Uint8Array(await data.arrayBuffer());
  return new TextEncoder().encode(String(data).toWellFormed());
}

const WRITE = failure("write", "FileSystemWritableFileStream");

function commandOf(chunk: unknown): string | null {
  if (
    typeof chunk !== "object" ||
    chunk == null ||
    isBufferSource(chunk) ||
    chunk instanceof Blob
  )
    return null;
  const { type } = chunk as WriteParams;
  const at = `${WRITE}Failed to read the 'type' property from 'WriteParams': `;
  if (type === undefined)
    throw new TypeError(`${at}Required member is undefined.`);
  return enumValue(type, "WriteCommandType", "write", at);
}

async function writeChunk(writing: Writing, chunk: unknown): Promise<void> {
  const where = WRITE;
  const type = commandOf(chunk);
  if (type == null) {
    const bytes = await bytesOf(chunk);
    Native.write(writing.file, writing.cursor, bytes.buffer);
    writing.cursor += bytes.byteLength;
    return;
  }
  const params = chunk as WriteParams;
  const invalid = (argument: string): DOMException =>
    domError(
      `${where}Invalid params passed. ${type} requires a ${argument} argument`,
      "SyntaxError",
    );
  if (type === "seek") {
    if (params.position == null) throw invalid("position");
    writing.cursor = unsigned(params.position, where);
    return;
  }
  if (type === "truncate") {
    if (params.size == null) throw invalid("size");
    const size = unsigned(params.size, where);
    Native.truncate(writing.file, size);
    writing.cursor = Math.min(writing.cursor, size);
    return;
  }
  if (params.data == null) throw invalid("data");
  if (params.position != null)
    writing.cursor = unsigned(params.position, where);
  const bytes = await bytesOf(params.data);
  Native.write(writing.file, writing.cursor, bytes.buffer);
  writing.cursor += bytes.byteLength;
}

export type FileSystemWritableFileStream = WritableStream & {
  readonly mode: string;
};

const writableClass: {
  type:
    | (new (
        token: symbol,
        writing: Writing,
        mode: string,
      ) => FileSystemWritableFileStream)
    | null;
} = { type: null };

function writableType(): new (
  token: symbol,
  writing: Writing,
  mode: string,
) => FileSystemWritableFileStream {
  if (writableClass.type != null) return writableClass.type;
  const modes = slotted<{ mode: string }>();
  const global: unknown = Reflect.get(globalThis, "WritableStream");
  const Base =
    typeof global === "function"
      ? (global as typeof WritableStream)
      : part("streams").WritableStream;
  class FileSystemWritableFileStream extends Base<unknown> {
    constructor(token?: symbol, writing?: Writing, mode?: string) {
      if (token !== TOKEN || writing == null || mode == null)
        throw new TypeError(
          "Failed to construct 'FileSystemWritableFileStream': Illegal constructor",
        );
      super({
        write: async (chunk: unknown) => {
          try {
            await writeChunk(writing, chunk);
          } catch (error) {
            released.unregister(writing);
            discard(writing);
            throw error;
          }
        },
        close: async () => {
          if (writing.isDone) return;
          writing.isDone = true;
          released.unregister(writing);
          try {
            Native.close(writing.file);
            Native.move(
              writing.target.origin,
              writing.swap,
              pathOf(writing.target),
            );
          } finally {
            Native.unlock(writing.token);
          }
        },
        abort: async () => {
          released.unregister(writing);
          discard(writing);
        },
      });
      modes.slots.set(this, { mode });
      writings.slots.set(this, writing);
      released.register(this, writing, writing);
    }

    get mode(): string {
      return modes.slot(this).mode;
    }

    async write(...args: Array<unknown>): Promise<void> {
      required(args, "write", "FileSystemWritableFileStream");
      commandOf(args[0]);
      const writer = this.getWriter();
      const written = writer.write(args[0]);
      writer.releaseLock();
      return written;
    }

    async seek(...args: Array<unknown>): Promise<void> {
      required(args, "seek", "FileSystemWritableFileStream");
      return this.write({ type: "seek", position: args[0] });
    }

    async truncate(...args: Array<unknown>): Promise<void> {
      required(args, "truncate", "FileSystemWritableFileStream");
      return this.write({ type: "truncate", size: args[0] });
    }
  }
  idl(FileSystemWritableFileStream);
  setLengths(FileSystemWritableFileStream.prototype, {
    seek: 1,
    truncate: 1,
    write: 1,
  });
  writableClass.type = FileSystemWritableFileStream;
  return FileSystemWritableFileStream;
}

function createWritableStream(
  writing: Writing,
  mode: string,
): FileSystemWritableFileStream {
  const Type = writableType();
  return new Type(TOKEN, writing, mode);
}

export function rootDirectory(origin: string): FileSystemDirectoryHandle {
  const entry: Entry = { origin, names: [], kind: "directory" };
  Native.createDirectory(origin, pathOf(entry));
  return new FileSystemDirectoryHandle(TOKEN, entry);
}

for (const type of [
  FileSystemHandle,
  FileSystemFileHandle,
  FileSystemDirectoryHandle,
  FileSystemSyncAccessHandle,
])
  idl(type);

Object.defineProperty(
  FileSystemDirectoryHandle.prototype,
  Symbol.asyncIterator,
  {
    value: Object.getOwnPropertyDescriptor(
      FileSystemDirectoryHandle.prototype,
      "entries",
    )?.value as unknown,
    writable: true,
    configurable: true,
  },
);

for (const [type, lengths] of [
  [FileSystemHandle, { isSameEntry: 1, remove: 0 }],
  [
    FileSystemFileHandle,
    { createSyncAccessHandle: 0, createWritable: 0, move: 1 },
  ],
  [
    FileSystemDirectoryHandle,
    { getDirectoryHandle: 1, getFileHandle: 1, removeEntry: 1, resolve: 1 },
  ],
  [FileSystemSyncAccessHandle, { read: 1, write: 1, truncate: 1 }],
] as const)
  setLengths(type.prototype, lengths);

function setLengths(prototype: object, lengths: Record<string, number>): void {
  for (const [name, length] of Object.entries(lengths))
    Object.defineProperty(Reflect.get(prototype, name) as object, "length", {
      value: length,
      configurable: true,
    });
}

export function installFileSystem(hasSyncAccess: boolean): void {
  Object.defineProperty(StorageManager.prototype, "getDirectory", {
    value: async function getDirectory(
      this: unknown,
    ): Promise<FileSystemDirectoryHandle> {
      if (!(this instanceof StorageManager))
        throw new TypeError("Illegal invocation");
      return rootDirectory(location.origin);
    },
    writable: true,
    enumerable: true,
    configurable: true,
  });
  define("FileSystemHandle", FileSystemHandle);
  define("FileSystemFileHandle", FileSystemFileHandle);
  define("FileSystemDirectoryHandle", FileSystemDirectoryHandle);
  if (hasSyncAccess)
    define("FileSystemSyncAccessHandle", FileSystemSyncAccessHandle);
  else
    Reflect.deleteProperty(
      FileSystemFileHandle.prototype,
      "createSyncAccessHandle",
    );
  Object.defineProperty(globalThis, "FileSystemWritableFileStream", {
    get: () => {
      Object.defineProperty(globalThis, "FileSystemWritableFileStream", {
        value: writableType(),
        writable: true,
        configurable: true,
      });
      exposeInterfaces();
      return Reflect.get(globalThis, "FileSystemWritableFileStream");
    },
    set: (value: unknown) => {
      Object.defineProperty(globalThis, "FileSystemWritableFileStream", {
        value,
        writable: true,
        configurable: true,
      });
    },
    configurable: true,
  });
}

export const LAUNCH_ORIGIN = "nativium-launch";

export function launchedFileHandle(path: string): FileSystemFileHandle {
  return new FileSystemFileHandle(TOKEN, {
    origin: LAUNCH_ORIGIN,
    names: path.split("/"),
    kind: "file",
  });
}
