import type { DefaultTreeAdapterMap } from "parse5";
import { parse, parseFragment, serialize } from "parse5";
import type { EventInit, MouseEventInit } from "./events.ts";
import Host from "./clipboard.native.ts";
import {
  DOMException,
  Event,
  EventTarget,
  family,
  missingArguments,
  MouseEvent,
  userActivation,
  withEventHandlers,
} from "./events.ts";
import { Blob, File, FileList } from "./form-data.ts";
import { idl } from "./idl.ts";

type ItemValue = string | Blob;
type ItemInput = ItemValue | PromiseLike<ItemValue>;
type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];

export type ClipboardEntry = { type: string; data: Uint8Array };

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const WRITABLE = new Set([
  "text/plain",
  "text/html",
  "image/png",
  "image/svg+xml",
]);
const WEBKIT_DENIED =
  "The request is not allowed by the user agent or the platform in the current context, possibly because the user denied permission.";
const PNG = [137, 80, 78, 71, 13, 10, 26, 10];
const REMOVED = new Set([
  "script",
  "object",
  "embed",
  "meta",
  "base",
  "applet",
  "link",
]);
const URL_ATTRIBUTES = new Map(
  Object.entries({
    href: ["a", "area", "link", "base"],
    src: [
      "img",
      "video",
      "audio",
      "source",
      "track",
      "input",
      "iframe",
      "frame",
      "embed",
      "script",
    ],
    longdesc: ["img", "iframe", "frame"],
    lowsrc: ["img"],
    poster: ["video"],
    cite: ["blockquote", "q", "ins", "del"],
    background: ["body", "table", "td", "th"],
    action: ["form"],
    formaction: ["button", "input"],
    data: ["object"],
    codebase: ["object"],
  }).map(([name, tags]) => [name, new Set(tags)]),
);

function isUrlAttribute(element: Element, name: string): boolean {
  return URL_ATTRIBUTES.get(name)?.has(element.tagName) ?? false;
}

function isWebFormat(type: string): boolean {
  return (
    type.startsWith("web ") &&
    /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/u.test(type.slice(4))
  );
}

function isSupported(type: string): boolean {
  return WRITABLE.has(type) || isWebFormat(type);
}

const state = { isReading: false };

export class ClipboardItem {
  static supports(...args: Array<unknown>): boolean {
    if (args.length === 0)
      throw new TypeError(
        "Failed to execute 'supports' on 'ClipboardItem': 1 argument required, but only 0 present.",
      );
    return isSupported(String(args[0]));
  }

  readonly #items: Map<string, ItemInput>;

  constructor(...args: Array<unknown>) {
    if (args.length === 0)
      throw new TypeError(
        "Failed to construct 'ClipboardItem': 1 argument required, but only 0 present.",
      );
    const [items] = args;
    if (typeof items !== "object" || items == null)
      throw new TypeError(
        "Failed to construct 'ClipboardItem': Only objects can be converted to record<K,V> types",
      );
    this.#items = new Map(
      Object.entries(items).map(([type, value]) => [
        type,
        isThenable(value) || isBlob(value) ? value : String(value),
      ]),
    );
    if (!state.isReading && this.#items.size === 0)
      throw new TypeError(
        "Failed to construct 'ClipboardItem': Empty dictionary argument",
      );
  }

  get types(): ReadonlyArray<string> {
    return Object.freeze([...this.#items.keys()]);
  }

  async getType(type: string): Promise<Blob> {
    const value = this.#items.get(type);
    if (value == null)
      throw new DOMException(
        "Failed to execute 'getType' on 'ClipboardItem': The type was not found",
        "NotFoundError",
      );
    const resolved = await value;
    return isBlob(resolved) ? resolved : new Blob([resolved], { type });
  }
}

idl(ClipboardItem);

function isBlob(value: unknown): value is Blob {
  return (
    typeof value === "object" &&
    value != null &&
    typeof Reflect.get(value, "arrayBuffer") === "function" &&
    typeof Reflect.get(value, "type") === "string"
  );
}

function isThenable(value: unknown): value is PromiseLike<ItemValue> {
  return (
    typeof value === "object" &&
    value != null &&
    typeof Reflect.get(value, "then") === "function"
  );
}

function isPng(bytes: Uint8Array): boolean {
  if (bytes.length < 8 || PNG.some((byte, index) => bytes[index] !== byte))
    return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let isFirst = true;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const name = decoder.decode(bytes.subarray(offset + 4, offset + 8));
    if (isFirst && (name !== "IHDR" || length !== 13)) return false;
    isFirst = false;
    offset += 12 + length;
    if (name === "IEND") return offset <= bytes.length;
  }
  return false;
}

function attribute(element: Element, name: string): string | null {
  return element.attrs.find((entry) => entry.name === name)?.value ?? null;
}

function childrenOf(node: Node): Array<Node> {
  const children: Array<Node> =
    "childNodes" in node ? [...node.childNodes] : [];
  if ("content" in node) children.push(...node.content.childNodes);
  return children;
}

function findBase(node: Node): string | null {
  if ("tagName" in node && node.tagName === "base") {
    const href = attribute(node, "href");
    if (href != null) return href;
  }
  for (const child of childrenOf(node)) {
    const found = findBase(child);
    if (found != null) return found;
  }
  return null;
}

function absolute(value: string, base: string): string {
  try {
    return new URL(value.trim(), base).href;
  } catch {
    return value;
  }
}

function resolve(value: string, base: string): string | null {
  return /^\s*javascript:/iu.test(value) ? null : absolute(value, base);
}

function baseOf(node: Node, baseURL: string): string {
  const declared = findBase(node);
  return declared == null ? baseURL : (resolve(declared, baseURL) ?? baseURL);
}

function completeUrls(node: Node, base: string): void {
  for (const child of childrenOf(node)) {
    if ("tagName" in child)
      for (const entry of child.attrs)
        if (isUrlAttribute(child, entry.name))
          entry.value = absolute(entry.value, base);
    completeUrls(child, base);
  }
}

function clean(node: Node, base: string): void {
  if (!("childNodes" in node)) return;
  node.childNodes = node.childNodes.filter(
    (child) => !("tagName" in child) || !REMOVED.has(child.tagName),
  );
  for (const child of node.childNodes) {
    if ("tagName" in child) {
      child.attrs = safeAttributes(child, base);
      if ("content" in child) clean(child.content, base);
    }
    clean(child, base);
  }
}

function safeAttributes(element: Element, base: string): Element["attrs"] {
  const kept: Element["attrs"] = [];
  for (const entry of element.attrs) {
    if (entry.name.startsWith("on")) continue;
    const value = isUrlAttribute(element, entry.name)
      ? resolve(entry.value, base)
      : entry.value;
    if (value != null) kept.push({ ...entry, value });
  }
  return kept;
}

function hasStyleElement(node: Node): boolean {
  if ("tagName" in node && node.tagName === "style") return true;
  for (const child of childrenOf(node)) if (hasStyleElement(child)) return true;
  return false;
}

function sanitizeHtml(markup: string, baseURL: string): string {
  const fragment = parseFragment(markup);
  clean(fragment, baseOf(fragment, baseURL));
  return serialize(fragment);
}

function documentHtml(markup: string, baseURL: string): string {
  const document = parse(markup);
  completeUrls(document, baseOf(document, baseURL));
  return serialize(document);
}

export function writeClipboard(entries: Array<ClipboardEntry>): void {
  Host.write(
    entries.map(({ type, data }) => ({
      type,
      data: Uint8Array.from(data).buffer,
    })),
  );
}

export function textEntries(text: string, html: string): Array<ClipboardEntry> {
  const entries: Array<ClipboardEntry> = [];
  if (text !== "")
    entries.push({ type: "text/plain", data: encoder.encode(text) });
  if (html !== "")
    entries.push({ type: "text/html", data: encoder.encode(html) });
  return entries;
}

async function readHost(): Promise<Array<ClipboardEntry> | null> {
  const items = await Host.read();
  return (
    items?.map(({ type, data }) => ({ type, data: new Uint8Array(data) })) ??
    null
  );
}

type Context = {
  profile: () => "android" | "ios";
  hasFocus: () => boolean;
  baseURL: () => string;
  stage: (markup: string) => string;
};

function failure(
  method: string,
  message: string,
  name = "NotAllowedError",
): DOMException {
  return new DOMException(
    `Failed to execute '${method}' on 'Clipboard': ${message}`,
    name,
  );
}

const clipboards = new WeakSet<object>();

class Clipboard extends EventTarget {
  readonly #context: Context;

  constructor(context: Context) {
    super();
    this.#context = context;
    clipboards.add(this);
  }

  #check(method: string): void {
    if (this.#context.profile() === "ios") {
      if (!userActivation.isActive)
        throw new DOMException(WEBKIT_DENIED, "NotAllowedError");
      return;
    }
    if (!this.#context.hasFocus())
      throw failure(method, "Document is not focused.");
  }

  async #read(method: string): Promise<Array<ClipboardEntry>> {
    const entries = await readHost();
    if (entries != null) return entries;
    throw this.#context.profile() === "ios"
      ? new DOMException(WEBKIT_DENIED, "NotAllowedError")
      : failure(method, "Read permission denied.");
  }

  #sanitized(markup: string): string {
    const html = sanitizeHtml(markup, this.#context.baseURL());
    return hasStyleElement(parseFragment(html))
      ? this.#context.stage(html)
      : html;
  }

  async read(...args: Array<unknown>): Promise<Array<ClipboardItem>> {
    const [formats] = args;
    if (formats != null && typeof formats !== "object")
      throw new TypeError(
        "Failed to execute 'read' on 'Clipboard': The provided value is not of type 'ClipboardUnsanitizedFormats'.",
      );
    const unsanitized: unknown =
      formats == null ? undefined : Reflect.get(formats, "unsanitized");
    const raw = Array.isArray(unsanitized) ? unsanitized.map(String) : [];
    for (const type of raw)
      if (type !== "text/html")
        throw failure("read", `The unsanitized type ${type} is not supported.`);
    this.#check("read");
    const entries = await this.#read("read");
    const items: Record<string, Blob> = {};
    for (const { type, data } of entries) {
      if (type === "text/html" && !raw.includes("text/html")) {
        const html = this.#sanitized(decoder.decode(data));
        items[type] = new Blob([html], { type });
      } else items[type] = new Blob([data], { type });
    }
    return [readItem(items)];
  }

  async readText(): Promise<string> {
    this.#check("readText");
    const entries = await this.#read("readText");
    const text = entries.find((entry) => entry.type === "text/plain");
    return text == null ? "" : decoder.decode(text.data);
  }

  async write(...args: Array<unknown>): Promise<void> {
    const list = itemsToWrite(args);
    this.#check("write");
    if (list.length > 1)
      throw failure(
        "write",
        "Support for multiple ClipboardItems is not implemented.",
      );
    const [item] = list;
    const types = item?.types ?? [];
    for (const type of types)
      if (!isSupported(type))
        throw failure("write", `Type ${type} not supported on write.`);
    const entries: Array<ClipboardEntry> = [];
    for (const type of types) {
      const entry =
        item == null
          ? null
          : await entryToWrite(item, type, this.#context.baseURL());
      if (entry != null) entries.push(entry);
    }
    writeClipboard(entries);
  }

  async writeText(...args: Array<unknown>): Promise<void> {
    if (args.length === 0)
      throw new TypeError(
        "Failed to execute 'writeText' on 'Clipboard': 1 argument required, but only 0 present.",
      );
    this.#check("writeText");
    writeClipboard(textEntries(String(args[0]), ""));
  }
}

withEventHandlers(Clipboard, ["clipboardchange"]);
for (const [key, length] of [
  ["read", 0],
  ["readText", 0],
  ["write", 1],
  ["writeText", 1],
] as const) {
  const method = Reflect.get(Clipboard.prototype, key) as (
    ...args: Array<unknown>
  ) => Promise<unknown>;
  const checked = {
    async [key](this: unknown, ...args: Array<unknown>): Promise<unknown> {
      if (typeof this !== "object" || this == null || !clipboards.has(this))
        throw new TypeError(
          `Failed to execute '${key}' on 'Clipboard': Illegal invocation`,
        );
      return Reflect.apply(method, this, args);
    },
  }[key];
  Object.defineProperty(checked, "length", { value: length });
  Reflect.deleteProperty(Clipboard.prototype, key);
  Object.defineProperty(Clipboard.prototype, key, {
    value: checked,
    writable: true,
    configurable: true,
  });
}
const constructor = Object.getOwnPropertyDescriptor(
  Clipboard.prototype,
  "constructor",
);
Reflect.deleteProperty(Clipboard.prototype, "constructor");
Object.defineProperty(Clipboard.prototype, "constructor", constructor ?? {});
idl(Clipboard);

export { Clipboard };

function itemsToWrite(args: Array<unknown>): Array<ClipboardItem> {
  if (args.length === 0)
    throw new TypeError(
      "Failed to execute 'write' on 'Clipboard': 1 argument required, but only 0 present.",
    );
  const [items] = args;
  if (
    typeof items !== "object" ||
    items == null ||
    typeof Reflect.get(items, Symbol.iterator) !== "function"
  )
    throw new TypeError(
      "Failed to execute 'write' on 'Clipboard': The provided value cannot be converted to a sequence.",
    );
  const list = [...(items as Iterable<unknown>)];
  const checked: Array<ClipboardItem> = [];
  for (const item of list) {
    if (!(item instanceof ClipboardItem))
      throw new TypeError(
        "Failed to execute 'write' on 'Clipboard': Failed to convert value to 'ClipboardItem'.",
      );
    checked.push(item);
  }
  return checked;
}

async function entryToWrite(
  item: ClipboardItem,
  type: string,
  baseURL: string,
): Promise<ClipboardEntry | null> {
  const blob = await item.getType(type);
  if (blob.type !== type)
    throw failure(
      "write",
      `Type ${type} does not match the blob's type ${blob.type}`,
    );
  const data = new Uint8Array(await blob.arrayBuffer());
  if (type === "image/png" && !isPng(data))
    throw failure(
      "write",
      `Failed to read or decode ClipboardItemData for type ${type}.`,
      "DataError",
    );
  if (data.length === 0) return null;
  return {
    type,
    data:
      type === "text/html"
        ? encoder.encode(documentHtml(decoder.decode(data), baseURL))
        : data,
  };
}

function readItem(items: Record<string, Blob>): ClipboardItem {
  state.isReading = true;
  try {
    return new ClipboardItem(items);
  } finally {
    state.isReading = false;
  }
}

export function installClipboard(context: Context): Record<string, unknown> {
  return { clipboard: new Clipboard(context) };
}

type Mode = "readwrite" | "readonly";
type Entry =
  | { kind: "string"; type: string; value: string }
  | { kind: "file"; type: string; file: File };

function normalized(format: string): string {
  const lower = format.toLowerCase();
  if (lower === "text") return "text/plain";
  if (lower === "url") return "text/uri-list";
  return lower;
}

const ITEM = Symbol("DataTransferItem");

export class DataTransferItem {
  readonly #entry: Entry;

  constructor(token?: symbol, entry?: Entry) {
    if (token !== ITEM || entry == null)
      throw new TypeError(
        "Failed to construct 'DataTransferItem': Illegal constructor",
      );
    this.#entry = entry;
  }

  get kind(): string {
    return this.#entry.kind;
  }

  get type(): string {
    return this.#entry.type;
  }

  getAsString(callback: ((value: string) => void) | null): void {
    const entry = this.#entry;
    if (callback == null || entry.kind !== "string") return;
    setTimeout(() => {
      callback(entry.value);
    }, 0);
  }

  getAsFile(): File | null {
    return this.#entry.kind === "file" ? this.#entry.file : null;
  }

  webkitGetAsEntry(): null {
    if (!(#entry in this)) throw new TypeError("Illegal invocation");
    return null;
  }
}

idl(DataTransferItem);

const lists = new WeakMap<object, DataTransfer>();

function owner(list: object): DataTransfer {
  const transfer = lists.get(list);
  if (transfer == null) throw new TypeError("Illegal invocation");
  return transfer;
}

export class DataTransferItemList {
  [index: number]: DataTransferItem;

  constructor(token?: symbol, transfer?: DataTransfer) {
    if (token !== ITEM || transfer == null)
      throw new TypeError(
        "Failed to construct 'DataTransferItemList': Illegal constructor",
      );
    const list = new Proxy(this, {
      get: (target, key, receiver) => {
        if (typeof key === "string" && /^\d+$/u.test(key)) {
          const entry = entriesOf(transfer)[Number(key)];
          return entry == null ? undefined : new DataTransferItem(ITEM, entry);
        }
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    lists.set(list, transfer);
    return list;
  }

  get length(): number {
    return entriesOf(owner(this)).length;
  }

  add(data: string | File, type = ""): DataTransferItem | null {
    const entries = writableEntries(owner(this));
    if (entries == null) return null;
    if (data instanceof File) {
      const entry: Entry = { kind: "file", type: data.type, file: data };
      entries.push(entry);
      return new DataTransferItem(ITEM, entry);
    }
    const format = normalized(type);
    if (
      entries.some((entry) => entry.kind === "string" && entry.type === format)
    )
      throw new DOMException(
        `Failed to execute 'add' on 'DataTransferItemList': An item already exists for type '${format}'.`,
        "NotSupportedError",
      );
    const entry: Entry = { kind: "string", type: format, value: data };
    entries.push(entry);
    return new DataTransferItem(ITEM, entry);
  }

  remove(index: number): void {
    writableEntries(owner(this))?.splice(index, 1);
  }

  clear(): void {
    writableEntries(owner(this))?.splice(0);
  }

  *[Symbol.iterator](): IterableIterator<DataTransferItem> {
    const entries = entriesOf(owner(this));
    for (const entry of entries) yield new DataTransferItem(ITEM, entry);
  }
}

idl(DataTransferItemList);

const DROP_EFFECTS = new Set(["none", "copy", "link", "move"]);
const ALLOWED_EFFECTS = new Set([
  "none",
  "copy",
  "copyLink",
  "copyMove",
  "link",
  "linkMove",
  "move",
  "all",
  "uninitialized",
]);

const transfers = new WeakMap<
  DataTransfer,
  {
    entries: Array<Entry>;
    mode: Mode;
    dropEffect: string;
    effectAllowed: string;
    items: DataTransferItemList;
  }
>();

function transferOf(transfer: DataTransfer): {
  dropEffect: string;
  effectAllowed: string;
  items: DataTransferItemList;
} {
  const found = transfers.get(transfer);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

function entriesOf(transfer: DataTransfer): Array<Entry> {
  return transfers.get(transfer)?.entries ?? [];
}

function writableEntries(transfer: DataTransfer): Array<Entry> | null {
  const state = transfers.get(transfer);
  return state?.mode === "readwrite" ? state.entries : null;
}

export class DataTransfer {
  constructor() {
    transfers.set(this, {
      entries: [],
      mode: "readwrite",
      dropEffect: "none",
      effectAllowed: "uninitialized",
      items: new DataTransferItemList(ITEM, this),
    });
  }

  get dropEffect(): string {
    return transferOf(this).dropEffect;
  }

  set dropEffect(value: unknown) {
    const slot = transferOf(this);
    const effect = String(value);
    if (DROP_EFFECTS.has(effect)) slot.dropEffect = effect;
  }

  get effectAllowed(): string {
    return transferOf(this).effectAllowed;
  }

  set effectAllowed(value: unknown) {
    const slot = transferOf(this);
    const effect = String(value);
    if (ALLOWED_EFFECTS.has(effect)) slot.effectAllowed = effect;
  }

  get items(): DataTransferItemList {
    return transferOf(this).items;
  }

  get types(): ReadonlyArray<string> {
    const types: Array<string> = [];
    for (const entry of entriesOf(this))
      if (entry.kind === "string") types.push(entry.type);
    if (entriesOf(this).some((entry) => entry.kind === "file"))
      types.push("Files");
    return Object.freeze(types);
  }

  get files(): FileList {
    const files: Array<File> = [];
    for (const entry of entriesOf(this))
      if (entry.kind === "file") files.push(entry.file);
    return new FileList(files);
  }

  getData(format: string): string {
    const type = normalized(format);
    const entry = entriesOf(this).find(
      (candidate) => candidate.kind === "string" && candidate.type === type,
    );
    const value = entry?.kind === "string" ? entry.value : "";
    if (format.toLowerCase() !== "url") return value;
    for (const line of value.split(/\r?\n/u)) {
      if (line === "" || line.startsWith("#")) continue;
      try {
        return new URL(line).href === line ? line : "";
      } catch {
        return "";
      }
    }
    return "";
  }

  setData(format: string, data: string): void {
    const entries = writableEntries(this);
    if (entries == null) return;
    const type = normalized(format);
    const index = entries.findIndex(
      (entry) => entry.kind === "string" && entry.type === type,
    );
    const entry: Entry = { kind: "string", type, value: data };
    if (index === -1) entries.push(entry);
    else entries[index] = entry;
  }

  clearData(format?: string): void {
    const entries = writableEntries(this);
    if (entries == null) return;
    const type = format == null ? null : normalized(format);
    const kept = entries.filter(
      (entry) => entry.kind === "file" || (type != null && entry.type !== type),
    );
    entries.splice(0, entries.length, ...kept);
  }
}

idl(DataTransfer);

export function pastedEntries(value: string): Array<ClipboardEntry> {
  const parsed = JSON.parse(value === "" ? "[]" : value) as Array<{
    type: string;
    text?: string;
    base64?: string;
  }>;
  return parsed.map(({ type, text, base64 = "" }) => ({
    type,
    data:
      text == null
        ? Uint8Array.from(
            atob(base64),
            (character) => character.codePointAt(0) ?? 0,
          )
        : encoder.encode(text),
  }));
}

export function pastedData(entries: Array<ClipboardEntry>): DataTransfer {
  const transfer = new DataTransfer();
  const state = transfers.get(transfer);
  for (const { type, data } of entries)
    state?.entries.push(
      type.startsWith("text/")
        ? { kind: "string", type, value: decoder.decode(data) }
        : {
            kind: "file",
            type,
            file: new File(
              [data],
              `image.${type === "image/png" ? "png" : "svg"}`,
              { type },
            ),
          },
    );
  if (state != null) state.mode = "readonly";
  return transfer;
}

const clipboardEvents = family<{ clipboardData: DataTransfer | null }>(
  "clipboardData",
);

export class ClipboardEvent extends Event {
  constructor(
    type: string,
    init: EventInit & { clipboardData?: DataTransfer | null } = {},
  ) {
    if (arguments.length === 0) throw missingArguments("ClipboardEvent", 1, 0);
    super(type, init);
    clipboardEvents.init(this, { clipboardData: init.clipboardData ?? null });
  }

  get clipboardData(): DataTransfer | null {
    return clipboardEvents.of(this).clipboardData;
  }
}

const dragEvents = family<{ dragData: DataTransfer | null }>("dragData");

export class DragEvent extends MouseEvent {
  constructor(
    type: string,
    init: MouseEventInit & { dataTransfer?: DataTransfer | null } = {},
  ) {
    if (arguments.length === 0) throw missingArguments("DragEvent", 1, 0);
    const { dataTransfer = null } = init;
    if (dataTransfer != null && !(dataTransfer instanceof DataTransfer))
      throw new TypeError(
        "Failed to construct 'DragEvent': Failed to read the 'dataTransfer' property from 'DragEventInit': Failed to convert value to 'DataTransfer'.",
      );
    super(type, init);
    dragEvents.init(this, { dragData: dataTransfer });
  }

  get dataTransfer(): DataTransfer | null {
    return dragEvents.of(this).dragData;
  }
}

idl(ClipboardEvent);
idl(DragEvent);
