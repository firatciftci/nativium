import type { BodyInit, Response } from "./fetch.ts";
import { exempt, isAllowedURL, policyState } from "./csp.ts";
import {
  AbortController,
  DOMException,
  Event,
  EventTarget,
  ProgressEvent,
  withEventHandlers,
} from "./events.ts";
import { Request, setInitiator, synchronousFetch } from "./fetch.ts";
import { Blob } from "./form-data.ts";
import { idl, slotted } from "./idl.ts";
import { HTTP_WHITESPACE, trimmed } from "./trim.ts";

const UNSENT = 0;
const OPENED = 1;
const HEADERS_RECEIVED = 2;
const LOADING = 3;
const DONE = 4;
const TOKEN = /^[!#$%&'*+\-.^`|~\w]+$/;
const FORBIDDEN_METHODS = new Set(["CONNECT", "TRACE", "TRACK"]);
const NORMALIZED_METHODS = new Set([
  "DELETE",
  "GET",
  "HEAD",
  "OPTIONS",
  "POST",
  "PUT",
]);
const ACTIVE_STATES = new Set([OPENED, HEADERS_RECEIVED, LOADING]);
const RESPONSE_TYPES = new Set([
  "",
  "arraybuffer",
  "blob",
  "document",
  "json",
  "text",
]);

const MAIN_THREAD_LIMIT = 5000;
const LONGEST_TIMER = 2 ** 31 - 1;
const DEPRECATION =
  "[Deprecation] Synchronous XMLHttpRequest on the main thread is deprecated because of its detrimental effects to the end user's experience. For more help, check https://xhr.spec.whatwg.org/.";
const warning = { isLogged: false };

type ResponseType = "" | "arraybuffer" | "blob" | "document" | "json" | "text";
type Fetch = (request: Request) => Promise<Response>;

function fetcher(): Fetch {
  const value: unknown = Reflect.get(globalThis, "fetch");
  return value as Fetch;
}

function failure(member: string, message: string, name: string): DOMException {
  return new DOMException(
    `Failed to execute '${member}' on 'XMLHttpRequest': ${message}`,
    name,
  );
}

function baseURL(): string | undefined {
  const location = Reflect.get(globalThis, "location") as
    | { href?: string }
    | undefined;
  return location?.href;
}

function join(chunks: Array<Uint8Array>, length: number): Uint8Array {
  const out = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

type ProgressHandler = ((event: ProgressEvent) => void) | null;
const UPLOAD = Symbol("XMLHttpRequestUpload");

export class XMLHttpRequestEventTarget extends EventTarget {
  declare onloadstart: ProgressHandler;
  declare onprogress: ProgressHandler;
  declare onabort: ProgressHandler;
  declare onerror: ProgressHandler;
  declare onload: ProgressHandler;
  declare ontimeout: ProgressHandler;
  declare onloadend: ProgressHandler;

  constructor() {
    super();
    if (new.target === XMLHttpRequestEventTarget)
      throw new TypeError(
        "Failed to construct 'XMLHttpRequestEventTarget': Illegal constructor",
      );
  }
}

withEventHandlers(XMLHttpRequestEventTarget, [
  "loadstart",
  "progress",
  "abort",
  "error",
  "load",
  "timeout",
  "loadend",
]);
idl(XMLHttpRequestEventTarget);

export class XMLHttpRequestUpload extends XMLHttpRequestEventTarget {
  constructor(token?: symbol) {
    super();
    if (token !== UPLOAD)
      throw new TypeError(
        "Failed to construct 'XMLHttpRequestUpload': Illegal constructor",
      );
  }
}

idl(XMLHttpRequestUpload);

class Transfer {
  method = "GET";
  target = "";
  headers: Array<[string, string]> = [];
  isSent = false;
  isSync = false;
  type: ResponseType = "";
  mime: string | null = null;
  controller: AbortController | null = null;
  response_: Response | null = null;
  chunks: Array<Uint8Array> = [];
  received = 0;
  bytes: Uint8Array | null = null;
  parsed: unknown = undefined;
  isTimedOut = false;
  timer: ReturnType<typeof setTimeout> | null = null;
  generation = 0;
  wait = 0;
  readonly owner: XMLHttpRequest;
  readonly upload = new XMLHttpRequestUpload(UPLOAD);
  readyState = UNSENT;
  withCredentials = false;

  constructor(owner: XMLHttpRequest) {
    this.owner = owner;
  }

  reset(): void {
    this.chunks = [];
    this.received = 0;
    this.bytes = null;
    this.parsed = undefined;
    this.isTimedOut = false;
  }

  terminate(): void {
    this.generation++;
    if (this.timer != null) clearTimeout(this.timer);
    this.timer = null;
    this.controller?.abort();
    this.controller = null;
  }

  body(): Uint8Array {
    this.bytes ??= join(this.chunks, this.received);
    return this.bytes;
  }

  contentType(): string {
    return this.mime ?? this.response_?.headers.get("content-type") ?? "";
  }

  fire(type: string): void {
    this.owner.dispatchEvent(new Event(type));
  }

  progress(
    type: string,
    loaded: number,
    total: number,
    isComputable: boolean,
    target: EventTarget = this.owner,
  ): void {
    target.dispatchEvent(
      new ProgressEvent(type, {
        loaded,
        total,
        lengthComputable: isComputable,
      }),
    );
  }

  finish(type: "load" | "error" | "abort" | "timeout"): void {
    if (type !== "load") {
      this.progress(type, 0, 0, false);
      this.progress("loadend", 0, 0, false);
      return;
    }
    const total = this.total();
    if (!this.isSync)
      this.progress("progress", this.received, total, total > 0);
    this.progress("load", this.received, total, total > 0);
    this.progress("loadend", this.received, total, total > 0);
  }

  total(): number {
    const length = Number(this.response_?.headers.get("content-length") ?? "");
    return Number.isFinite(length) ? length : 0;
  }

  isDocument(): boolean {
    return synchronousFetch()?.isWorker !== true;
  }

  sendSync(request: Request): void {
    const transport = synchronousFetch();
    if (transport == null) return;
    const isDocument = !transport.isWorker;
    if (isDocument && !warning.isLogged) {
      warning.isLogged = true;
      console.warn(DEPRECATION);
    }
    this.isSent = true;
    this.reset();
    const generation = ++this.generation;
    const reply = transport.send(
      request,
      isDocument ? MAIN_THREAD_LIMIT : Math.min(this.wait, LONGEST_TIMER),
    );
    this.isSent = false;
    this.readyState = DONE;
    if (typeof reply === "string") {
      this.response_ = null;
      throw failure(
        "send",
        `Failed to load '${this.target}'.`,
        reply === "timeout" && !isDocument ? "TimeoutError" : "NetworkError",
      );
    }
    this.response_ = reply.response;
    this.chunks = [reply.bytes];
    this.received = reply.bytes.byteLength;
    this.fire("readystatechange");
    if (generation !== this.generation)
      throw failure("send", `Failed to load '${this.target}'.`, "NetworkError");
    this.finish("load");
  }

  uploaded(size: number): void {
    this.progress("loadstart", 0, size, true, this.upload);
    this.progress("progress", size, size, true, this.upload);
    this.progress("load", size, size, true, this.upload);
    this.progress("loadend", size, size, true, this.upload);
  }

  async run(
    fetch: Fetch,
    request: Request,
    generation: number,
    hasBody: boolean,
  ): Promise<void> {
    try {
      const payload = hasBody ? await request.clone().arrayBuffer() : null;
      const size = payload?.byteLength ?? 0;
      const response = await exempt(async () => fetch(request));
      if (generation !== this.generation) return;
      if (hasBody) this.uploaded(size);
      this.response_ = response;
      this.readyState = HEADERS_RECEIVED;
      this.fire("readystatechange");
      if (generation !== this.generation) return;
      await this.read(response, generation);
    } catch {
      if (generation !== this.generation) return;
      this.fail(this.isTimedOut ? "timeout" : "error");
    }
  }

  chunk(value: Uint8Array): void {
    this.chunks.push(value);
    this.received += value.byteLength;
    this.bytes = null;
    this.readyState = LOADING;
    this.fire("readystatechange");
    const total = this.total();
    this.progress("progress", this.received, total, total > 0);
  }

  async read(response: Response, generation: number): Promise<void> {
    const reader = response.body?.getReader();
    for (;;) {
      if (reader == null) break;
      const { done, value } = await reader.read();
      if (generation !== this.generation) return;
      if (done) break;
      this.chunk(value);
      if (generation !== this.generation) return;
    }
    if (this.timer != null) clearTimeout(this.timer);
    this.timer = null;
    this.readyState = DONE;
    this.isSent = false;
    this.fire("readystatechange");
    this.finish("load");
  }

  fail(type: "error" | "timeout"): void {
    if (this.timer != null) clearTimeout(this.timer);
    this.timer = null;
    this.response_ = null;
    this.reset();
    this.readyState = DONE;
    this.isSent = false;
    this.fire("readystatechange");
    this.finish(type);
  }

  get timeout(): number {
    return this.wait;
  }

  set timeout(value: unknown) {
    if (this.isSync && this.isDocument())
      throw new DOMException(
        "Failed to set the 'timeout' property on 'XMLHttpRequest': Timeouts cannot be set for synchronous requests made from a document.",
        "InvalidAccessError",
      );
    this.wait = (value as number) >>> 0;
  }

  get responseType(): ResponseType {
    return this.type;
  }

  set responseType(value: string) {
    if (this.readyState === LOADING || this.readyState === DONE)
      throw new DOMException(
        "Failed to set the 'responseType' property on 'XMLHttpRequest': The response type cannot be set if the object's state is LOADING or DONE.",
        "InvalidStateError",
      );
    if (this.isSync && this.isDocument())
      throw new DOMException(
        "Failed to set the 'responseType' property on 'XMLHttpRequest': The response type cannot be changed for synchronous requests made from a document.",
        "InvalidAccessError",
      );
    if (RESPONSE_TYPES.has(value)) this.type = value as ResponseType;
  }

  get status(): number {
    return this.response_?.status ?? 0;
  }

  get statusText(): string {
    return this.response_?.statusText ?? "";
  }

  get responseURL(): string {
    return this.response_?.url ?? "";
  }

  get responseText(): string {
    if (this.type !== "" && this.type !== "text")
      throw new DOMException(
        `Failed to read the 'responseText' property from 'XMLHttpRequest': The value is only accessible if the object's 'responseType' is '' or 'text' (was '${this.type}').`,
        "InvalidStateError",
      );
    if (this.readyState !== LOADING && this.readyState !== DONE) return "";
    return new TextDecoder().decode(this.body());
  }

  get response(): unknown {
    if (this.type === "" || this.type === "text") return this.responseText;
    if (this.readyState !== DONE || this.response_ == null) return null;
    if (this.parsed !== undefined) return this.parsed;
    const bytes = this.body();
    switch (this.type) {
      case "arraybuffer": {
        this.parsed = new Uint8Array(bytes).buffer;
        break;
      }
      case "blob": {
        this.parsed = new Blob([bytes], { type: this.contentType() });
        break;
      }
      case "json": {
        try {
          this.parsed = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
        } catch {
          this.parsed = null;
        }
        break;
      }
      default: {
        this.parsed = null;
      }
    }
    return this.parsed;
  }

  open(
    method: unknown,
    url: unknown,
    isAsync = true,
    username: string | null = null,
    password: string | null = null,
  ): void {
    const name = String(method);
    if (!TOKEN.test(name))
      throw failure(
        "open",
        `'${name}' is not a valid HTTP method.`,
        "SyntaxError",
      );
    const upper = name.toUpperCase();
    if (FORBIDDEN_METHODS.has(upper))
      throw failure(
        "open",
        `'${name}' HTTP method is unsupported.`,
        "SecurityError",
      );
    let parsed: URL;
    try {
      parsed = new URL(String(url), baseURL());
    } catch {
      throw failure("open", "Invalid URL", "SyntaxError");
    }
    if (!isAsync && synchronousFetch() == null)
      throw failure(
        "open",
        "Synchronous requests are not supported.",
        "InvalidAccessError",
      );
    if (!isAsync && this.isDocument() && this.wait > 0)
      throw failure(
        "open",
        "Synchronous requests must not set a timeout.",
        "InvalidAccessError",
      );
    if (!isAsync && this.isDocument() && this.type !== "")
      throw failure(
        "open",
        "Synchronous requests from a document must not set a response type.",
        "InvalidAccessError",
      );
    if (username != null || password != null) {
      parsed.username = username ?? parsed.username;
      parsed.password = password ?? parsed.password;
    }
    this.terminate();
    this.method = NORMALIZED_METHODS.has(upper) ? upper : name;
    this.target = parsed.href;
    this.headers = [];
    this.isSent = false;
    this.isSync = !isAsync;
    this.response_ = null;
    this.reset();
    if (this.readyState === OPENED) return;
    this.readyState = OPENED;
    this.fire("readystatechange");
  }

  setRequestHeader(name: unknown, value: unknown): void {
    if (this.readyState !== OPENED || this.isSent)
      throw failure(
        "setRequestHeader",
        "The object's state must be OPENED.",
        "InvalidStateError",
      );
    const key = String(name);
    if (!TOKEN.test(key))
      throw failure(
        "setRequestHeader",
        `'${key}' is not a valid HTTP header field name.`,
        "SyntaxError",
      );
    const text = trimmed(String(value), HTTP_WHITESPACE);
    const lower = key.toLowerCase();
    const existing = this.headers.find(
      ([header]) => header.toLowerCase() === lower,
    );
    if (existing == null) this.headers.push([key, text]);
    else existing[1] = `${existing[1]}, ${text}`;
  }

  overrideMimeType(mime: unknown): void {
    if (this.readyState === LOADING || this.readyState === DONE)
      throw failure(
        "overrideMimeType",
        "MimeType cannot be overridden when the state is LOADING or DONE.",
        "InvalidStateError",
      );
    this.mime = String(mime);
  }

  getResponseHeader(name: unknown): string | null {
    if (this.readyState < HEADERS_RECEIVED) return null;
    return this.response_?.headers.get(String(name)) ?? null;
  }

  getAllResponseHeaders(): string {
    if (this.readyState < HEADERS_RECEIVED || this.response_ == null) return "";
    const lines = Array.from(
      this.response_.headers.entries(),
      ([name, value]) => `${name}: ${value}\r\n`,
    );
    return lines.toSorted((left, right) => left.localeCompare(right)).join("");
  }

  send(body: unknown = null): void {
    if (this.readyState !== OPENED || this.isSent)
      throw failure(
        "send",
        "The object's state must be OPENED.",
        "InvalidStateError",
      );
    const hasBody =
      body != null && this.method !== "GET" && this.method !== "HEAD";
    const controller = new AbortController();
    const request = new Request(this.target, {
      method: this.method,
      headers: this.headers,
      body: hasBody ? (body as BodyInit) : null,
      signal: controller.signal,
      credentials: this.withCredentials ? "include" : "same-origin",
    });
    setInitiator(request, "xmlhttprequest");
    const isAllowed = isAllowedURL(
      policyState.current(),
      "connect-src",
      request.url,
    );
    if (!isAllowed && this.isSync) {
      this.readyState = DONE;
      throw failure("send", `Failed to load '${this.target}'.`, "NetworkError");
    }
    if (this.isSync) {
      this.sendSync(request);
      return;
    }
    this.isSent = true;
    this.controller = controller;
    this.reset();
    const generation = ++this.generation;
    this.progress("loadstart", 0, 0, false);
    const fetch = fetcher();
    if (this.wait > 0)
      this.timer = setTimeout(
        () => {
          if (generation !== this.generation) return;
          this.isTimedOut = true;
          controller.abort();
        },
        Math.min(this.wait, LONGEST_TIMER),
      );
    if (isAllowed) void this.run(fetch, request, generation, hasBody);
    else
      setTimeout(() => {
        if (generation === this.generation) this.fail("error");
      }, 0);
  }

  abort(): void {
    const isActive = this.isSent;
    this.terminate();
    if (isActive && ACTIVE_STATES.has(this.readyState)) {
      this.readyState = DONE;
      this.isSent = false;
      this.fire("readystatechange");
      this.finish("abort");
    }
    if (this.readyState !== DONE) return;
    this.readyState = UNSENT;
    this.response_ = null;
  }
}

const transfers = slotted<Transfer>();

export class XMLHttpRequest extends XMLHttpRequestEventTarget {
  declare static readonly UNSENT: number;
  declare static readonly OPENED: number;
  declare static readonly HEADERS_RECEIVED: number;
  declare static readonly LOADING: number;
  declare static readonly DONE: number;
  declare readonly UNSENT: number;
  declare readonly OPENED: number;
  declare readonly HEADERS_RECEIVED: number;
  declare readonly LOADING: number;
  declare readonly DONE: number;
  declare onreadystatechange: ((event: Event) => void) | null;

  constructor() {
    super();
    transfers.slots.set(this, new Transfer(this));
  }

  get readyState(): number {
    return transfers.slot(this).readyState;
  }

  get timeout(): number {
    return transfers.slot(this).timeout;
  }

  set timeout(value: unknown) {
    transfers.slot(this).timeout = value;
  }

  get withCredentials(): boolean {
    return transfers.slot(this).withCredentials;
  }

  set withCredentials(value: unknown) {
    const transfer = transfers.slot(this);
    if (
      (transfer.readyState !== UNSENT && transfer.readyState !== OPENED) ||
      transfer.isSent
    )
      throw new DOMException(
        "Failed to set the 'withCredentials' property on 'XMLHttpRequest': The value may only be set if the object's state is UNSENT or OPENED.",
        "InvalidStateError",
      );
    transfer.withCredentials = Boolean(value);
  }

  get upload(): XMLHttpRequestUpload {
    return transfers.slot(this).upload;
  }

  get responseURL(): string {
    return transfers.slot(this).responseURL;
  }

  get status(): number {
    return transfers.slot(this).status;
  }

  get statusText(): string {
    return transfers.slot(this).statusText;
  }

  get responseType(): ResponseType {
    return transfers.slot(this).responseType;
  }

  set responseType(value: string) {
    transfers.slot(this).responseType = value;
  }

  get response(): unknown {
    return transfers.slot(this).response;
  }

  get responseText(): string {
    return transfers.slot(this).responseText;
  }

  get responseXML(): null {
    transfers.slot(this);
    return null;
  }

  open(
    method: unknown,
    url: unknown,
    ...rest: [
      isAsync?: boolean,
      username?: string | null,
      password?: string | null,
    ]
  ): void {
    if (arguments.length < 2)
      throw new TypeError(
        `Failed to execute 'open' on 'XMLHttpRequest': 2 arguments required, but only ${arguments.length} present.`,
      );
    transfers.slot(this).open(method, url, ...rest);
  }

  setRequestHeader(name: unknown, value: unknown): void {
    transfers.slot(this).setRequestHeader(name, value);
  }

  send(body: unknown = null): void {
    transfers.slot(this).send(body);
  }

  abort(): void {
    transfers.slot(this).abort();
  }

  getResponseHeader(name: unknown): string | null {
    return transfers.slot(this).getResponseHeader(name);
  }

  getAllResponseHeaders(): string {
    return transfers.slot(this).getAllResponseHeaders();
  }

  overrideMimeType(mime: unknown): void {
    transfers.slot(this).overrideMimeType(mime);
  }
}

withEventHandlers(XMLHttpRequest, ["readystatechange"]);
idl(XMLHttpRequest, { UNSENT, OPENED, HEADERS_RECEIVED, LOADING, DONE });
