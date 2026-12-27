import type {
  ReadableStream,
  ReadableStreamDefaultController,
} from "web-streams-polyfill";
import type { Host } from "#host";
import type { AbortSignal } from "./events.ts";
import type { ResourceRecord } from "./performance.ts";
import { resolveBlobURL } from "./blob-url.ts";
import { cookiesChanged } from "./cookie-store.ts";
import {
  isAllowedURL,
  isConnectExempt,
  policyState,
  sourceLocation,
} from "./csp.ts";
import { parseFormBody } from "./form-body.ts";
import {
  Blob,
  blobBytes,
  bytesOfView,
  decodeStream,
  encodeMultipart,
  FormData,
  isBufferSource,
  join,
  transformClass,
} from "./form-data.ts";
import { idl, slotted } from "./idl.ts";
import { explainLocalFailure, noteLocalURL } from "./local-network.ts";
import { logError } from "./messaging.ts";
import { isPartLoaded, part } from "./parts.ts";
import {
  currentTime,
  finishResource,
  resources,
  respondResource,
  startResource,
} from "./performance.ts";
import { embeddingRefusal, integrityRefusal } from "./response-checks.ts";
import { ASCII_WHITESPACE, HTTP_WHITESPACE, trimmed } from "./trim.ts";
import Uploads from "./uploads.native.ts";

type HeadersInit = Headers | Array<[string, string]> | Record<string, string>;
export type BodyInit =
  | string
  | ArrayBuffer
  | ArrayBufferView
  | URLSearchParams
  | Blob
  | FormData
  | ReadableStream<Uint8Array>
  | null;
type Transport = Pick<
  Host,
  "request" | "cancelRequest" | "baseURL" | "requestSync" | "worker"
>;

type SyncWire =
  | {
      status: number;
      statusText: string;
      url: string;
      headers: Array<[string, string]>;
    }
  | { error: string; isTimeout?: boolean };

export type SyncFetch = {
  isWorker: boolean;
  send: (
    request: Request,
    timeout: number,
  ) => "timeout" | "error" | { response: Response; bytes: Uint8Array };
};

const sync: { fetch: SyncFetch | null } = { fetch: null };

const initiators = new WeakMap<Request, string>();

export function setInitiator(request: Request, type: string): void {
  initiators.set(request, type);
}

export function synchronousFetch(): SyncFetch | null {
  return sync.fetch;
}

function byCodePoint(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

const TOKEN = /^[!#$%&'*+\-.^`|~\w]+$/;
const FORBIDDEN_IN_VALUE = /[\0\n\r]/;

function headerName(name: string, context: string): string {
  if (!TOKEN.test(name)) throw new TypeError(`${context}Invalid name`);
  return name.toLowerCase();
}

function headerValue(value: string, context: string): string {
  const normalized = trimmed(value, HTTP_WHITESPACE);
  if (FORBIDDEN_IN_VALUE.test(normalized))
    throw new TypeError(`${context}Invalid value`);
  return normalized;
}

function executing(method: string, owner: string): string {
  return `Failed to execute '${method}' on '${owner}': `;
}

const headerLists = slotted<Map<string, Array<string>>>();
const guarded = new WeakSet<Headers>();
const FORBIDDEN_REQUEST_HEADERS = new Set([
  "accept-charset",
  "accept-encoding",
  "access-control-request-headers",
  "access-control-request-method",
  "connection",
  "content-length",
  "cookie",
  "cookie2",
  "date",
  "dnt",
  "expect",
  "host",
  "keep-alive",
  "origin",
  "referer",
  "set-cookie",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "user-agent",
  "via",
]);
const METHOD_OVERRIDES = new Set([
  "x-http-method",
  "x-http-method-override",
  "x-method-override",
]);
const FORBIDDEN_METHODS = new Set(["CONNECT", "TRACE", "TRACK"]);

function isForbiddenRequestHeader(name: string, value: string): boolean {
  if (
    FORBIDDEN_REQUEST_HEADERS.has(name) ||
    name.startsWith("proxy-") ||
    name.startsWith("sec-")
  )
    return true;
  if (!METHOD_OVERRIDES.has(name)) return false;
  for (const method of value.split(","))
    if (FORBIDDEN_METHODS.has(method.trim().toUpperCase())) return true;
  return false;
}

function isDropped(headers: Headers, name: string, value: string): boolean {
  return guarded.has(headers) && isForbiddenRequestHeader(name, value);
}

function addHeader(
  headers: Headers,
  name: string,
  value: string,
  context: string,
): void {
  const key = headerName(name, context);
  const normalized = headerValue(value, context);
  if (isDropped(headers, key, normalized)) return;
  const list = headerLists.slot(headers);
  list.set(key, [...(list.get(key) ?? []), normalized]);
}

function fillHeaders(
  headers: Headers,
  init: HeadersInit,
  context: string,
): void {
  const entries =
    init instanceof Headers
      ? init.entries()
      : Array.isArray(init)
        ? init
        : Object.entries(init);
  for (const [name, value] of entries) addHeader(headers, name, value, context);
}

function* headerEntries(
  list: Map<string, Array<string>>,
): IterableIterator<[string, string]> {
  const names = [...list.keys()].toSorted(byCodePoint);
  for (const name of names) {
    const values = list.get(name) ?? [];
    if (name === "set-cookie") {
      for (const value of values) yield [name, value];
    } else {
      yield [name, values.join(", ")];
    }
  }
}

export class Headers {
  constructor(init?: HeadersInit) {
    headerLists.slots.set(this, new Map());
    if (init != null)
      fillHeaders(this, init, "Failed to construct 'Headers': ");
  }

  append(name: string, value: string): void {
    addHeader(this, name, value, executing("append", "Headers"));
  }

  delete(name: string): void {
    const key = headerName(name, executing("delete", "Headers"));
    if (!isDropped(this, key, "")) headerLists.slot(this).delete(key);
  }

  get(name: string): string | null {
    const list = headerLists.slot(this);
    const key = headerName(name, executing("get", "Headers"));
    return list.get(key)?.join(", ") ?? null;
  }

  getSetCookie(): Array<string> {
    return [...(headerLists.slot(this).get("set-cookie") ?? [])];
  }

  has(name: string): boolean {
    return headerLists
      .slot(this)
      .has(headerName(name, executing("has", "Headers")));
  }

  set(name: string, value: string): void {
    const context = executing("set", "Headers");
    const key = headerName(name, context);
    const normalized = headerValue(value, context);
    if (!isDropped(this, key, normalized))
      headerLists.slot(this).set(key, [normalized]);
  }

  entries(): IterableIterator<[string, string]> {
    return headerEntries(headerLists.slot(this));
  }

  *keys(): IterableIterator<string> {
    for (const [name] of this.entries()) yield name;
  }

  *values(): IterableIterator<string> {
    for (const [, value] of this.entries()) yield value;
  }

  forEach(
    callback: (value: string, name: string, headers: Headers) => void,
  ): void {
    for (const [name, value] of this.entries()) callback(value, name, this);
  }

  [Symbol.iterator](): IterableIterator<[string, string]> {
    return this.entries();
  }
}

idl(Headers);

const encoder = new TextEncoder();
const NULL_BODY_STATUS = new Set([101, 103, 204, 205, 304]);

function bytesOf(body: Exclude<BodyInit, ReadableStream | null>): {
  bytes: Uint8Array<ArrayBuffer>;
  type: string | null;
} {
  if (body instanceof URLSearchParams)
    return {
      bytes: encoder.encode(body.toString()),
      type: "application/x-www-form-urlencoded;charset=UTF-8",
    };
  if (body instanceof FormData) return encodeMultipart(body);
  if (body instanceof Blob)
    return {
      bytes: new Uint8Array(blobBytes(body)),
      type: body.type === "" ? null : body.type,
    };
  if (isBufferSource(body)) return { bytes: bytesOfView(body), type: null };
  return { bytes: encoder.encode(body), type: "text/plain;charset=UTF-8" };
}

export function beaconBody(
  data: unknown,
): { bytes: Uint8Array<ArrayBuffer>; type: string | null } | null {
  if (isStream(data)) return null;
  if (data == null) return { bytes: new Uint8Array(0), type: null };
  return bytesOf(
    data instanceof URLSearchParams ||
      data instanceof FormData ||
      data instanceof Blob ||
      isBufferSource(data)
      ? data
      : String(data),
  );
}

function isStream(value: unknown): value is ReadableStream<Uint8Array> {
  if (!isPartLoaded("streams")) return false;
  if (value instanceof part("streams").ReadableStream) return true;
  const global = Reflect.get(globalThis, "ReadableStream") as unknown;
  return typeof global === "function" && value instanceof global;
}

type BodyOrigin = "whole" | "network" | "worker" | "page";

type Answered = { body: { cancel: () => Promise<void> } | null };

const bodyOrigins = new WeakMap<object, BodyOrigin>();

export function setBodyOrigin<T extends object>(
  stream: T,
  origin: BodyOrigin,
): T {
  bodyOrigins.set(stream, origin);
  return stream;
}

export function bodyOriginOf({ body }: Answered): BodyOrigin {
  return body == null ? "whole" : (bodyOrigins.get(body) ?? "page");
}

export function dropAnswer(answer: Answered): void {
  if (bodyOriginOf(answer) === "worker")
    void Promise.allSettled([answer.body?.cancel()]);
}

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return setBodyOrigin(
    new (part("streams").ReadableStream)<Uint8Array>({
      start(controller) {
        if (bytes.byteLength > 0) controller.enqueue(new Uint8Array(bytes));
        controller.close();
      },
    }),
    "whole",
  );
}

function isBytes(value: unknown): value is Uint8Array {
  return (
    ArrayBuffer.isView(value) &&
    Object.prototype.toString.call(value) === "[object Uint8Array]"
  );
}

type BodySlot = {
  owner: "Request" | "Response";
  headers: Headers;
  stream: ReadableStream<Uint8Array> | null;
};

function isBodyUsed({ stream }: BodySlot): boolean {
  return stream != null && Reflect.get(stream, "_disturbed") === true;
}

function isUnusable(slot: BodySlot): boolean {
  return isBodyUsed(slot) || slot.stream?.locked === true;
}

function tee(slot: BodySlot): ReadableStream<Uint8Array> | null {
  if (isUnusable(slot))
    throw new TypeError(
      `${executing("clone", slot.owner)}${slot.owner} body is already used`,
    );
  if (slot.stream == null) return null;
  const [own, copy] = slot.stream.tee();
  const origin = bodyOrigins.get(slot.stream);
  if (origin != null)
    for (const branch of [own, copy]) setBodyOrigin(branch, origin);
  slot.stream = own;
  return copy;
}

async function consume(
  slot: BodySlot,
  method: string,
): Promise<Uint8Array<ArrayBuffer>> {
  if (isUnusable(slot))
    throw new TypeError(
      `${executing(method, slot.owner)}body stream ${isBodyUsed(slot) ? "already read" : "is locked"}`,
    );
  if (slot.stream == null) return new Uint8Array(0);
  const reader = slot.stream.getReader();
  const chunks: Array<Uint8Array> = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return join(chunks);
    if (!isBytes(value)) throw new TypeError("Failed to fetch");
    chunks.push(value);
  }
}

async function consumeBlob(slot: BodySlot): Promise<Blob> {
  const bytes = await consume(slot, "blob");
  return new Blob([bytes], { type: slot.headers.get("content-type") ?? "" });
}

async function consumeText(slot: BodySlot, method: string): Promise<string> {
  return new TextDecoder().decode(await consume(slot, method));
}

type RequestInit = {
  method?: string;
  headers?: HeadersInit;
  body?: BodyInit;
  signal?: AbortSignal | null;
  credentials?: string;
  mode?: string;
  cache?: string;
  redirect?: string;
  referrer?: string;
  referrerPolicy?: string;
  keepalive?: unknown;
  duplex?: unknown;
  integrity?: unknown;
  targetAddressSpace?: unknown;
};

const NORMALIZED = new Set(["DELETE", "GET", "HEAD", "OPTIONS", "POST", "PUT"]);
const payloads = new WeakMap<Request, Uint8Array<ArrayBuffer>>();

export function payloadSize(request: Request): number {
  return payloads.get(request)?.byteLength ?? 0;
}
const blobs = new WeakMap<Request, Blob | null>();

function baseURL(): string | undefined {
  return (globalThis as { location?: { href: string } }).location?.href;
}

const CONSTRUCT_REQUEST = "Failed to construct 'Request': ";
const CLIENT = "about:client";
const REFERRER_POLICIES = new Set([
  "",
  "no-referrer",
  "no-referrer-when-downgrade",
  "same-origin",
  "origin",
  "strict-origin",
  "origin-when-cross-origin",
  "strict-origin-when-cross-origin",
  "unsafe-url",
]);
const INIT_MEMBERS = new Set([
  "method",
  "headers",
  "body",
  "referrer",
  "referrerPolicy",
  "mode",
  "credentials",
  "cache",
  "redirect",
  "integrity",
  "keepalive",
  "signal",
  "priority",
  "duplex",
  "window",
]);

export const clientPolicy = { read: (): string => "" };

function isInitGiven(init: RequestInit): boolean {
  const entries: Array<[string, unknown]> = Object.entries(init);
  for (const [key, value] of entries)
    if (value !== undefined && INIT_MEMBERS.has(key)) return true;
  return false;
}

function referrerOf(init: RequestInit, inherited: string): string {
  if (init.referrer === undefined) return inherited;
  const value = init.referrer;
  if (value === "") return "";
  let parsed: URL;
  try {
    parsed = new URL(value, baseURL());
  } catch {
    throw new TypeError(
      `${CONSTRUCT_REQUEST}Referrer '${value}' is not a valid URL.`,
    );
  }
  return parsed.href === CLIENT || parsed.origin !== originFrom(baseURL() ?? "")
    ? CLIENT
    : parsed.href;
}

function referrerFields(
  init: RequestInit,
  from: RequestSlot | null,
): { referrer: string; referrerPolicy: string } {
  const isReset = from == null || isInitGiven(init);
  return {
    referrer: referrerOf(init, isReset ? CLIENT : from.referrer),
    referrerPolicy: referrerPolicyOf(init, isReset ? "" : from.referrerPolicy),
  };
}

function referrerPolicyOf(init: RequestInit, inherited: string): string {
  if (init.referrerPolicy === undefined) return inherited;
  const value = init.referrerPolicy;
  if (!REFERRER_POLICIES.has(value))
    throw new TypeError(
      `${CONSTRUCT_REQUEST}Failed to read the 'referrerPolicy' property from 'RequestInit': The provided value '${value}' is not a valid enum value of type ReferrerPolicy.`,
    );
  return value;
}
const CONSTRUCT_RESPONSE = "Failed to construct 'Response': ";
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

function requestURL(input: string): string {
  try {
    return new URL(input, baseURL()).href;
  } catch {
    throw new TypeError(
      `${CONSTRUCT_REQUEST}Failed to parse URL from ${input}`,
    );
  }
}

function captureBlob(request: Request, from: Request | null): void {
  if (!request.url.startsWith("blob:")) return;
  blobs.set(
    request,
    from != null && blobs.has(from)
      ? (blobs.get(from) ?? null)
      : resolveBlobURL(request.url),
  );
}

const SAFELISTED_METHODS = new Set(["GET", "HEAD", "POST"]);
const NO_CORS_HEADERS = new Set([
  "accept",
  "accept-language",
  "content-language",
  "content-type",
]);
const SIMPLE_CONTENT_TYPES = new Set([
  "application/x-www-form-urlencoded",
  "multipart/form-data",
  "text/plain",
]);
const UNSAFE_HEADER_CHARACTERS = new Set(String.raw`"():<>?@[\]{}`);
const LANGUAGE = /^[\dA-Z *,\-.;=]*$/i;
const SIMPLE_RANGE = /^bytes=\d+-\d*$/;

function hasUnsafeByte(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (
      code === 0x7f ||
      (code !== 0x09 && code < 0x20) ||
      UNSAFE_HEADER_CHARACTERS.has(character)
    )
      return true;
  }
  return false;
}

function isSafelistedHeader(name: string, value: string): boolean {
  if (value.length > 128) return false;
  switch (name) {
    case "accept": {
      return !hasUnsafeByte(value);
    }
    case "accept-language":
    case "content-language": {
      return LANGUAGE.test(value);
    }
    case "content-type": {
      const essence = (value.split(";", 1)[0] ?? "").trim().toLowerCase();
      return !hasUnsafeByte(value) && SIMPLE_CONTENT_TYPES.has(essence);
    }
    case "range": {
      return SIMPLE_RANGE.test(value);
    }
    default: {
      return false;
    }
  }
}

function keepNoCorsHeaders(headers: Headers): void {
  for (const [name, value] of headers)
    if (!NO_CORS_HEADERS.has(name) || !isSafelistedHeader(name, value))
      headers.delete(name);
}

function checkMode(request: Request, init: RequestInit): void {
  if (init.mode === "navigate")
    throw new TypeError(
      `${CONSTRUCT_REQUEST}Cannot construct a Request with a RequestInit whose mode member is set as 'navigate'.`,
    );
  if (request.mode !== "no-cors") return;
  if (!SAFELISTED_METHODS.has(request.method))
    throw new TypeError(
      `${CONSTRUCT_REQUEST}'${request.method}' is unsupported in no-cors mode.`,
    );
  keepNoCorsHeaders(request.headers);
}

type RequestSlot = BodySlot & {
  keepalive: boolean;
  integrity: string;
  targetAddressSpace: string;
  url: string;
  method: string;
  signal: AbortSignal | null;
  credentials: string;
  mode: string;
  cache: string;
  redirect: string;
  referrer: string;
  referrerPolicy: string;
};

const requests = slotted<RequestSlot>();
const userAgentHeaders = new WeakMap<object, Array<[string, string]>>();

export function setUserAgentHeader(
  request: object,
  name: string,
  value: string,
): void {
  userAgentHeaders.set(request, [
    ...(userAgentHeaders.get(request) ?? []),
    [name, value],
  ]);
}

const browserRequests = new WeakSet<object>();

const embeds = new WeakSet<object>();

export function setEmbed(request: object): void {
  embeds.add(request);
}

const resourceKinds = new WeakMap<object, string>();

export function setResourceKind(request: object, kind: string): void {
  resourceKinds.set(request, kind);
}

const redirectChecks = new WeakMap<object, (url: string) => boolean>();

export function checkRedirects(
  request: object,
  isAllowed: (url: string) => boolean,
): void {
  redirectChecks.set(request, isAllowed);
}

function preloadKey(request: Request): string {
  return [
    resourceKinds.get(request) ?? "fetch",
    request.mode,
    request.credentials,
    request.integrity,
    request.url.split("#", 1)[0],
  ].join(" ");
}

export const preloadFetch: {
  current: ((request: Request) => Promise<Response>) | null;
} = { current: null };

const readable = new WeakMap<object, Response>();

export function readableAnswer(
  response: globalThis.Response,
): globalThis.Response {
  const answer = readable.get(response) as globalThis.Response | undefined;
  return answer ?? response;
}

export const browserFetch: {
  current: ((input: Request) => Promise<Response>) | null;
} = { current: null };

export function setBrowserInitiated(request: object): void {
  browserRequests.add(request);
}

function inheritUserAgentHeaders(from: unknown, to: Request): void {
  if (typeof from !== "object" || from == null) return;
  const extra = userAgentHeaders.get(from);
  if (extra != null) userAgentHeaders.set(to, extra);
  if (browserRequests.has(from)) browserRequests.add(to);
  if (embeds.has(from)) embeds.add(to);
  const kind = resourceKinds.get(from);
  if (kind != null) resourceKinds.set(to, kind);
  const isAllowed = redirectChecks.get(from);
  if (isAllowed != null) redirectChecks.set(to, isAllowed);
}

function requestHeaders(init: RequestInit, from: RequestSlot | null): Headers {
  const headers = new Headers();
  guarded.add(headers);
  if (from != null && !isInitGiven(init)) {
    const list = headerLists.slot(headers);
    for (const [name, values] of headerLists.slot(from.headers))
      list.set(name, [...values]);
    return headers;
  }
  const source = init.headers ?? from?.headers;
  if (source != null) fillHeaders(headers, source, CONSTRUCT_REQUEST);
  return headers;
}

const ADDRESS_SPACES = new Map([
  ["public", "public"],
  ["private", "local"],
  ["local", "local"],
  ["loopback", "loopback"],
  ["unknown", "unknown"],
]);

function initEnum(
  value: unknown,
  member: string,
  type: string,
  isAllowed: (text: string) => boolean,
): string | undefined {
  if (value === undefined) return undefined;
  const text = String(value);
  if (!isAllowed(text))
    throw new TypeError(
      `${CONSTRUCT_REQUEST}Failed to read the '${member}' property from 'RequestInit': The provided value '${text}' is not a valid enum value of type ${type}.`,
    );
  return text;
}

function requestFlags(
  init: RequestInit,
  from: RequestSlot | null,
): Pick<RequestSlot, "keepalive" | "integrity" | "targetAddressSpace"> {
  initEnum(init.duplex, "duplex", "RequestDuplex", (text) => text === "half");
  const space = initEnum(
    init.targetAddressSpace,
    "targetAddressSpace",
    "IPAddressSpace",
    (text) => ADDRESS_SPACES.has(text),
  );
  return {
    keepalive:
      init.keepalive === undefined
        ? (from?.keepalive ?? false)
        : Boolean(init.keepalive),
    integrity:
      init.integrity === undefined
        ? (from?.integrity ?? "")
        : String(init.integrity),
    targetAddressSpace: ADDRESS_SPACES.get(space ?? "unknown") ?? "unknown",
  };
}

function checkStreamBody(init: RequestInit, isKeepalive: boolean): void {
  if (init.duplex !== "half")
    throw new TypeError(
      `${CONSTRUCT_REQUEST}The \`duplex\` member must be specified for a request with a streaming body`,
    );
  if (isKeepalive)
    throw new TypeError(
      `${CONSTRUCT_REQUEST}Keepalive request cannot have a ReadableStream body.`,
    );
}

function bodySlot<T>(
  store: { slots: WeakMap<object, T> },
  self: object,
  method: string,
  owner: string,
): T {
  const found = store.slots.get(self);
  if (found == null)
    throw new TypeError(`${executing(method, owner)}Illegal invocation`);
  return found;
}

function textStreamOf(slot: BodySlot): ReadableStream<string> {
  if (isUnusable(slot))
    throw new TypeError(
      `${executing("textStream", slot.owner)}body stream ${isBodyUsed(slot) ? "already read" : "is locked"}`,
    );
  return decodeStream(slot.stream ?? streamOf(new Uint8Array(0)));
}

export class Request {
  constructor(input: string | URL | Request, init: RequestInit = {}) {
    const from = input instanceof Request ? requests.slot(input) : null;
    const flags = requestFlags(init, from);
    let stream: ReadableStream<Uint8Array> | null = null;
    let payload: Uint8Array<ArrayBuffer> | null = null;
    let type: string | null = null;
    if (isStream(init.body)) {
      checkStreamBody(init, flags.keepalive);
      stream = init.body;
    } else if (init.body != null) {
      ({ bytes: payload, type } = bytesOf(init.body));
      stream = streamOf(payload);
    } else if (from?.stream != null) {
      if (isUnusable(from))
        throw new TypeError(
          `${CONSTRUCT_REQUEST}Cannot construct a Request with a Request object that has already been used.`,
        );
      const streams = part("streams");
      const Transform =
        from.stream instanceof streams.ReadableStream
          ? streams.TransformStream
          : transformClass();
      stream = from.stream.pipeThrough(new Transform());
      payload = payloads.get(input as Request) ?? null;
    }
    const headers = requestHeaders(init, from);
    const method = init.method ?? from?.method ?? "GET";
    const slot: RequestSlot = {
      owner: "Request",
      headers,
      stream,
      ...flags,
      url: from?.url ?? requestURL(String(input)),
      method: NORMALIZED.has(method.toUpperCase())
        ? method.toUpperCase()
        : method,
      signal: init.signal ?? from?.signal ?? null,
      credentials: init.credentials ?? from?.credentials ?? "same-origin",
      mode: init.mode ?? from?.mode ?? "cors",
      cache: init.cache ?? from?.cache ?? "default",
      redirect: init.redirect ?? from?.redirect ?? "follow",
      ...referrerFields(init, from),
    };
    requests.slots.set(this, slot);
    if (payload != null) payloads.set(this, payload);
    if (type != null && !headers.has("content-type"))
      headers.set("content-type", type);
    checkMode(this, init);
    captureBlob(this, input instanceof Request ? input : null);
    inheritUserAgentHeaders(input, this);
    if (stream != null && (slot.method === "GET" || slot.method === "HEAD"))
      throw new TypeError(
        `${CONSTRUCT_REQUEST}Request with GET/HEAD method cannot have body.`,
      );
  }

  get method(): string {
    return requests.slot(this).method;
  }

  get url(): string {
    return requests.slot(this).url;
  }

  get headers(): Headers {
    return requests.slot(this).headers;
  }

  get mode(): string {
    return requests.slot(this).mode;
  }

  get destination(): string {
    requests.slot(this);
    return "";
  }

  get credentials(): string {
    return requests.slot(this).credentials;
  }

  get cache(): string {
    return requests.slot(this).cache;
  }

  get redirect(): string {
    return requests.slot(this).redirect;
  }

  get referrer(): string {
    return requests.slot(this).referrer;
  }

  get referrerPolicy(): string {
    return requests.slot(this).referrerPolicy;
  }

  get signal(): AbortSignal | null {
    return requests.slot(this).signal;
  }

  get keepalive(): boolean {
    return requests.slot(this).keepalive;
  }

  get integrity(): string {
    return requests.slot(this).integrity;
  }

  get duplex(): string {
    requests.slot(this);
    return "half";
  }

  get isHistoryNavigation(): boolean {
    requests.slot(this);
    return false;
  }

  get isReloadNavigation(): boolean {
    requests.slot(this);
    return false;
  }

  get targetAddressSpace(): string {
    return requests.slot(this).targetAddressSpace;
  }

  get body(): ReadableStream<Uint8Array> | null {
    return requests.slot(this).stream;
  }

  get bodyUsed(): boolean {
    return isBodyUsed(requests.slot(this));
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    const slot = bodySlot(requests, this, "arrayBuffer", "Request");
    const bytes = await consume(slot, "arrayBuffer");
    return bytes.buffer;
  }

  async blob(): Promise<Blob> {
    return consumeBlob(bodySlot(requests, this, "blob", "Request"));
  }

  async bytes(): Promise<Uint8Array<ArrayBuffer>> {
    return consume(bodySlot(requests, this, "bytes", "Request"), "bytes");
  }

  async json(): Promise<unknown> {
    return JSON.parse(
      await consumeText(bodySlot(requests, this, "json", "Request"), "json"),
    ) as unknown;
  }

  async text(): Promise<string> {
    return consumeText(bodySlot(requests, this, "text", "Request"), "text");
  }

  async formData(): Promise<FormData> {
    const slot = bodySlot(requests, this, "formData", "Request");
    const bytes = await consume(slot, "formData");
    return parseFormBody(bytes, slot.headers.get("content-type"));
  }

  textStream(): ReadableStream<string> {
    return textStreamOf(requests.slot(this));
  }

  clone(): Request {
    const slot = requests.slot(this);
    const stream = tee(slot);
    const copy = new Request(slot.url, {
      method: slot.method,
      headers: slot.headers,
      signal: slot.signal,
      credentials: slot.credentials,
      mode: slot.mode,
      cache: slot.cache,
      redirect: slot.redirect,
    });
    const copied = requests.slot(copy);
    copied.stream = stream;
    copied.referrer = slot.referrer;
    copied.referrerPolicy = slot.referrerPolicy;
    copied.keepalive = slot.keepalive;
    copied.integrity = slot.integrity;
    inheritUserAgentHeaders(this, copy);
    if (blobs.has(this)) blobs.set(copy, blobs.get(this) ?? null);
    const payload = payloads.get(this);
    if (payload != null) payloads.set(copy, payload);
    return copy;
  }
}

type ResponseInit = {
  status?: number;
  statusText?: string;
  headers?: HeadersInit;
};

type ResponseSlot = BodySlot & {
  status: number;
  statusText: string;
  type: string;
  url: string;
  redirected: boolean;
};

const responses = slotted<ResponseSlot>();

const redirectTargets = new WeakMap<
  object,
  { status: number; location: string }
>();

export function redirectTargetOf(
  response: object,
): { status: number; location: string } | null {
  return redirectTargets.get(response) ?? null;
}

export function manualRedirect<T extends object>(
  response: T,
  status: number,
  location: string | null,
): T {
  if (location != null) redirectTargets.set(response, { status, location });
  return response;
}

const receivedLists = new WeakMap<object, Array<[string, string]>>();

export function receivedHeaders(
  response: object,
): Array<[string, string]> | null {
  return receivedLists.get(response) ?? null;
}

export function setReceivedHeaders(
  response: Response,
  headers: Array<[string, string]> | null,
): void {
  if (headers != null) receivedLists.set(response, headers);
}

export function setResponse<T extends object>(
  response: T,
  fields: Partial<Pick<ResponseSlot, "status" | "type" | "url" | "redirected">>,
): T {
  Object.assign(responses.slot(response), fields);
  return response;
}

export class Response {
  static error(): Response {
    return setResponse(new this(null), { status: 0, type: "error" });
  }

  static json(data: unknown, init: ResponseInit = {}): Response {
    const headers = new Headers(init.headers);
    if (!headers.has("content-type"))
      headers.set("content-type", "application/json");
    return new this(JSON.stringify(data), { ...init, headers });
  }

  static redirect(url: string, status = 302): Response {
    if (!REDIRECT_STATUS.has(status))
      throw new RangeError(
        `${executing("redirect", "Response")}Invalid status code`,
      );
    return new this(null, {
      status,
      headers: { location: new URL(url, baseURL()).href },
    });
  }

  constructor(body?: BodyInit, init: ResponseInit = {}) {
    let stream: ReadableStream<Uint8Array> | null = null;
    let type: string | null = null;
    if (isStream(body)) stream = body;
    else if (body != null) {
      const extracted = bytesOf(body);
      type = extracted.type;
      stream = streamOf(extracted.bytes);
    }
    const headers = new Headers(init.headers);
    const status = init.status ?? 200;
    if (status < 200 || status > 599)
      throw new RangeError(
        `${CONSTRUCT_RESPONSE}The status provided (${status}) is outside the range [200, 599].`,
      );
    if (stream != null && NULL_BODY_STATUS.has(status))
      throw new TypeError(
        `${CONSTRUCT_RESPONSE}Response with null body status cannot have body`,
      );
    if (type != null && !headers.has("content-type"))
      headers.set("content-type", type);
    responses.slots.set(this, {
      owner: "Response",
      headers,
      stream,
      status,
      statusText: init.statusText ?? "",
      type: "default",
      url: "",
      redirected: false,
    });
  }

  get type(): string {
    return responses.slot(this).type;
  }

  get url(): string {
    return responses.slot(this).url;
  }

  get redirected(): boolean {
    return responses.slot(this).redirected;
  }

  get status(): number {
    return responses.slot(this).status;
  }

  get ok(): boolean {
    const { status } = responses.slot(this);
    return status >= 200 && status < 300;
  }

  get statusText(): string {
    return responses.slot(this).statusText;
  }

  get headers(): Headers {
    return responses.slot(this).headers;
  }

  get body(): ReadableStream<Uint8Array> | null {
    return responses.slot(this).stream;
  }

  get bodyUsed(): boolean {
    return isBodyUsed(responses.slot(this));
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    const slot = bodySlot(responses, this, "arrayBuffer", "Response");
    const bytes = await consume(slot, "arrayBuffer");
    return bytes.buffer;
  }

  async blob(): Promise<Blob> {
    return consumeBlob(bodySlot(responses, this, "blob", "Response"));
  }

  async bytes(): Promise<Uint8Array<ArrayBuffer>> {
    return consume(bodySlot(responses, this, "bytes", "Response"), "bytes");
  }

  async json(): Promise<unknown> {
    return JSON.parse(
      await consumeText(bodySlot(responses, this, "json", "Response"), "json"),
    ) as unknown;
  }

  async text(): Promise<string> {
    return consumeText(bodySlot(responses, this, "text", "Response"), "text");
  }

  async formData(): Promise<FormData> {
    const slot = bodySlot(responses, this, "formData", "Response");
    const bytes = await consume(slot, "formData");
    return parseFormBody(bytes, slot.headers.get("content-type"));
  }

  textStream(): ReadableStream<string> {
    return textStreamOf(responses.slot(this));
  }

  clone(): Response {
    const slot = responses.slot(this);
    const copy = new Response(tee(slot), {
      headers: slot.headers,
      statusText: slot.statusText,
    });
    const target = redirectTargetOf(this);
    if (target != null) redirectTargets.set(copy, target);
    setReceivedHeaders(copy, receivedHeaders(this));
    return setResponse(copy, {
      status: slot.status,
      type: slot.type,
      url: slot.url,
      redirected: slot.redirected,
    });
  }
}

idl(Request);
idl(Response);

function byteRange(
  header: string | null,
  size: number,
): [start: number, end: number] | null | undefined {
  if (header == null) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match == null) return undefined;
  const [, first = "", last = ""] = match;
  if (first === "" && last === "") return undefined;
  if (first === "") {
    const length = Number(last);
    if (length === 0 || size === 0) return undefined;
    return [Math.max(0, size - length), size - 1];
  }
  const start = Number(first);
  const end = last === "" ? size - 1 : Math.min(Number(last), size - 1);
  if (start >= size || start > end) return undefined;
  return [start, end];
}

function blobResponse(
  request: Request,
  hasBody: boolean,
): { response: Response; bytes: Uint8Array<ArrayBuffer> } {
  const blob = blobs.get(request) ?? null;
  if (blob == null || request.method !== "GET")
    throw new TypeError("Failed to fetch");
  const whole = blobBytes(blob);
  const range = byteRange(request.headers.get("range"), whole.byteLength);
  if (range === undefined) throw new TypeError("Failed to fetch");
  const bytes = range == null ? whole : whole.slice(range[0], range[1] + 1);
  const headers = new Headers({
    "content-length": String(bytes.byteLength),
    "content-type": blob.type,
  });
  if (range != null)
    headers.set(
      "content-range",
      `bytes ${range[0]}-${range[1]}/${whole.byteLength}`,
    );
  const response = new Response(hasBody ? streamOf(bytes) : null, {
    status: range == null ? 200 : 206,
    statusText: "OK",
    headers,
  });
  setResponse(response, {
    type: "basic",
    url: request.url.split("#", 1)[0] ?? request.url,
  });
  return { response, bytes };
}

const MIME_TOKEN = /^[\w!#$%&'*+.^`|~-]+\/[\w!#$%&'*+.^`|~-]+$/;

function dataType(type: string): string {
  const [essence = "", ...parameters] = (
    type.startsWith(";") ? `text/plain${type}` : type
  ).split(";");
  const mime = trimmed(essence, ASCII_WHITESPACE).toLowerCase();
  if (!MIME_TOKEN.test(mime)) return "text/plain;charset=US-ASCII";
  const kept: Array<string> = [mime];
  for (const parameter of parameters) {
    const equals = parameter.indexOf("=");
    const name = parameter.slice(0, equals).trimStart().toLowerCase();
    const value = parameter.slice(equals + 1).trimEnd();
    if (equals !== -1 && TOKEN.test(name) && TOKEN.test(value))
      kept.push(`${name}=${value}`);
  }
  return kept.join(";");
}

function dataResponse(
  request: Request,
  hasBody: boolean,
): { response: Response; bytes: Uint8Array<ArrayBuffer> } {
  const url = request.url.split("#", 1)[0] ?? request.url;
  const comma = url.indexOf(",");
  if (comma === -1) throw new TypeError("Failed to fetch");
  let type = trimmed(url.slice(5, comma), ASCII_WHITESPACE);
  let binary = url
    .slice(comma + 1)
    .replaceAll(/%([\dA-F]{2})/gi, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    );
  const base64 = /;\s*base64$/i.exec(type);
  if (base64 != null) {
    type = type.slice(0, base64.index);
    try {
      binary = atob(binary.replaceAll(/[\t\n\f\r ]/g, ""));
    } catch {
      throw new TypeError("Failed to fetch");
    }
  }
  const bytes = Uint8Array.from(
    binary,
    (character) => character.codePointAt(0) ?? 0,
  );
  const response = new Response(hasBody ? streamOf(bytes) : null, {
    status: 200,
    statusText: "OK",
    headers: { "content-type": dataType(type) },
  });
  setResponse(response, { type: "basic", url });
  return { response, bytes };
}

type Tainting = "basic" | "cors" | "opaque";

type Hop = {
  method: string;
  url: string;
  headers: Headers;
  body: Uint8Array<ArrayBuffer> | null;
  stream: ReadableStream<Uint8Array> | null;
  hasCredentials: boolean;
  keepalive: string | null;
};

type Wire = {
  status: number;
  statusText: string;
  url: string;
  headers: Headers;
  body: ReadableStream<Uint8Array> | null;
  discard: () => void;
};

type Fetched = {
  wire: Wire;
  type: Tainting | "opaqueredirect";
  urlList: Array<string>;
  credentials: string;
};

type Preflight = {
  expires: number;
  methods: Array<string>;
  headers: Array<string>;
};

type Flow = {
  readonly request: Request;
  readonly client: string;
  referrer: URL | null;
  policy: string;
  readonly headers: Headers;
  readonly urlList: Array<string>;
  method: string;
  payload: Uint8Array<ArrayBuffer> | null;
  upload: ReadableStream<Uint8Array> | null;
  tainting: Tainting;
  isTainted: boolean;
};

const SAFELISTED_RESPONSE_HEADERS = new Set([
  "cache-control",
  "content-language",
  "content-length",
  "content-type",
  "expires",
  "last-modified",
  "pragma",
]);
const FORBIDDEN_RESPONSE_HEADERS = new Set(["set-cookie", "set-cookie2"]);
const REQUEST_BODY_HEADERS = [
  "content-encoding",
  "content-language",
  "content-location",
  "content-type",
];
export const MAX_REDIRECTS = 20;
export const KEEPALIVE_QUOTA = 65_536;
export const keepalive = { inflight: 0 };
const PREFLIGHT_SECONDS = 5;
const PREFLIGHT_MAX_SECONDS = 7200;
const PREFLIGHT_CHECK =
  "Response to preflight request doesn't pass access control check: ";

function unsafeHeaderNames(headers: Headers): Array<string> {
  const names = new Set<string>();
  const safe: Array<string> = [];
  let size = 0;
  for (const [name, value] of headers) {
    if (isSafelistedHeader(name, value)) {
      safe.push(name);
      size += value.length;
    } else names.add(name);
  }
  if (size > 1024) for (const name of safe) names.add(name);
  return [...names].toSorted(byCodePoint);
}

function listOf(value: string | null): Array<string> {
  if (value == null) return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

function isAllowed(
  name: string,
  list: Array<string>,
  credentials: string,
): boolean {
  return (
    list.includes(name) || (credentials !== "include" && list.includes("*"))
  );
}

function corsFailure(
  headers: Headers,
  origin: string,
  credentials: string,
): string | null {
  const allowed = headers.get("access-control-allow-origin");
  if (allowed == null)
    return "No 'Access-Control-Allow-Origin' header is present on the requested resource.";
  if (allowed === "*")
    return credentials === "include"
      ? "The value of the 'Access-Control-Allow-Origin' header in the response must not be the wildcard '*' when the request's credentials mode is 'include'."
      : null;
  if (allowed.includes(","))
    return `The 'Access-Control-Allow-Origin' header contains multiple values '${allowed}', but only one is allowed.`;
  if (allowed !== origin)
    return `The 'Access-Control-Allow-Origin' header has a value '${allowed}' that is not equal to the supplied origin. Have the server send the header with a valid value.`;
  if (credentials !== "include") return null;
  const flag = headers.get("access-control-allow-credentials") ?? "";
  return flag === "true"
    ? null
    : `The value of the 'Access-Control-Allow-Credentials' header in the response is '${flag}' which must be 'true' when the request's credentials mode is 'include'.`;
}

function failed(message: string | null = null): TypeError {
  const log: unknown = Reflect.get(console, "error");
  if (message != null && typeof log === "function")
    Reflect.apply(log, console, [message]);
  return new TypeError("Failed to fetch");
}

function blocked(flow: Flow, reason: string): TypeError {
  const [first, ...rest] = flow.urlList;
  const from = rest.length > 0 ? ` (redirected from '${first}')` : "";
  const kind = resourceKinds.get(flow.request) ?? "fetch";
  return failed(
    `Access to ${kind} at '${flow.urlList.at(-1)}'${from} from origin '${flow.client}' has been blocked by CORS policy: ${reason}`,
  );
}

function taint(flow: Flow, current: URL): void {
  if (browserRequests.has(flow.request)) return;
  if (current.origin === flow.client && flow.tainting === "basic") return;
  const { mode, redirect } = flow.request;
  if (mode === "same-origin")
    throw failed(
      `Fetch API cannot load ${current.href}. Request mode is "same-origin" but the URL's origin is not same as the request origin ${flow.client}.`,
    );
  if (mode !== "no-cors") {
    if (current.protocol !== "http:" && current.protocol !== "https:")
      throw failed();
    flow.tainting = "cors";
    return;
  }
  if (redirect !== "follow")
    throw failed(
      `Fetch API cannot load ${current.href}. Request mode is "no-cors" but the redirect mode is not "follow".`,
    );
  flow.tainting = "opaque";
}

function originFrom(href: string): string {
  try {
    return new URL(href).origin;
  } catch {
    return "null";
  }
}

function originOf(flow: Flow): string {
  return flow.isTainted ? "null" : flow.client;
}

function isCovered(
  flow: Flow,
  unsafe: Array<string>,
  cached: Preflight | undefined,
): boolean {
  const { credentials } = flow.request;
  if (cached == null || cached.expires <= Date.now()) return false;
  if (
    !SAFELISTED_METHODS.has(flow.method) &&
    !isAllowed(flow.method, cached.methods, credentials)
  )
    return false;
  return unsafe.every(
    (name) =>
      cached.headers.includes(name) ||
      (name !== "authorization" &&
        isAllowed(name, cached.headers, credentials)),
  );
}

function preflightFailure(
  flow: Flow,
  answer: Wire,
  unsafe: Array<string>,
): string | null {
  const { credentials } = flow.request;
  if (REDIRECT_STATUS.has(answer.status))
    return "Redirect is not allowed for a preflight request.";
  const reason = corsFailure(answer.headers, originOf(flow), credentials);
  if (reason != null) return `${PREFLIGHT_CHECK}${reason}`;
  if (answer.status < 200 || answer.status > 299)
    return `${PREFLIGHT_CHECK}It does not have HTTP ok status.`;
  const methods = listOf(answer.headers.get("access-control-allow-methods"));
  if (
    !SAFELISTED_METHODS.has(flow.method) &&
    !isAllowed(flow.method, methods, credentials)
  )
    return `Method ${flow.method} is not allowed by Access-Control-Allow-Methods in preflight response.`;
  const names = allowedHeaders(answer);
  const refused = unsafe.find(
    (name) =>
      !names.includes(name) &&
      (name === "authorization" || !isAllowed(name, names, credentials)),
  );
  return refused == null
    ? null
    : `Request header field ${refused} is not allowed by Access-Control-Allow-Headers in preflight response.`;
}

function allowedHeaders(answer: Wire): Array<string> {
  return listOf(answer.headers.get("access-control-allow-headers")).map(
    (name) => name.toLowerCase(),
  );
}

function remembered(answer: Wire): Preflight | null {
  const header = answer.headers.get("access-control-max-age");
  const age = header == null ? NaN : Number(header);
  const seconds = Math.min(
    Number.isSafeInteger(age) && age >= 0 ? age : PREFLIGHT_SECONDS,
    PREFLIGHT_MAX_SECONDS,
  );
  if (seconds === 0) return null;
  return {
    expires: Date.now() + seconds * 1000,
    methods: listOf(answer.headers.get("access-control-allow-methods")),
    headers: allowedHeaders(answer),
  };
}

function keepaliveState(flow: Flow, isPreflight: boolean): string | null {
  const { request, payload } = flow;
  if (!request.keepalive) return null;
  let binary = "";
  const bytes = payload ?? new Uint8Array(0);
  for (const byte of bytes) binary += String.fromCodePoint(byte);
  return JSON.stringify({
    isPreflight,
    client: flow.client,
    referrer: flow.referrer?.href ?? null,
    policy: flow.policy,
    headers: [...flow.headers],
    extra: userAgentHeaders.get(request) ?? [],
    userAgent: userAgent(),
    url: flow.urlList.at(-1),
    hops: flow.urlList.length,
    method: flow.method,
    payload: payload == null ? null : btoa(binary),
    tainting: flow.tainting,
    isTainted: flow.isTainted,
    isBrowser: browserRequests.has(request),
    mode: request.mode,
    credentials: request.credentials,
    redirect: request.redirect,
  });
}

function* preflight(
  flow: Flow,
  current: URL,
  preflights: Map<string, Preflight>,
): Generator<Hop, void, Wire> {
  const unsafe = unsafeHeaderNames(flow.headers);
  if (SAFELISTED_METHODS.has(flow.method) && unsafe.length === 0) return;
  const key = `${originOf(flow)} ${flow.request.credentials} ${current.href}`;
  if (isCovered(flow, unsafe, preflights.get(key))) return;
  const asked = new Headers({
    accept: "*/*",
    "access-control-request-method": flow.method,
    origin: originOf(flow),
  });
  if (unsafe.length > 0)
    asked.set("access-control-request-headers", unsafe.join(","));
  const answer = yield {
    method: "OPTIONS",
    url: current.href,
    headers: withReferer(flow, current, asked),
    body: null,
    stream: null,
    hasCredentials: false,
    keepalive: keepaliveState(flow, true),
  };
  answer.discard();
  const reason = preflightFailure(flow, answer, unsafe);
  if (reason != null) throw blocked(flow, reason);
  const entry = remembered(answer);
  if (entry == null) preflights.delete(key);
  else preflights.set(key, entry);
}

function redirectTarget(
  { request }: Flow,
  current: URL,
  location: string,
): URL {
  const next = URL.parse(location, current);
  if (next == null) throw failed();
  if (next.hash === "") next.hash = current.hash;
  if (redirectChecks.get(request)?.(next.href) === false) throw failed();
  return next;
}

function follow(
  flow: Flow,
  current: URL,
  wire: Wire,
  location: string,
  wasStreamed: boolean,
): void {
  if (flow.request.redirect === "error") throw failed();
  const next = redirectTarget(flow, current, location);
  const hasCredentials = next.username !== "" || next.password !== "";
  if (
    flow.urlList.length > MAX_REDIRECTS ||
    (wasStreamed && wire.status !== 303) ||
    (next.protocol !== "http:" && next.protocol !== "https:") ||
    (hasCredentials &&
      (flow.tainting === "cors" || next.origin !== flow.client))
  )
    throw failed();
  const isPost = flow.method === "POST";
  const isRead = flow.method === "GET" || flow.method === "HEAD";
  if (
    (isPost && (wire.status === 301 || wire.status === 302)) ||
    (!isRead && wire.status === 303)
  ) {
    flow.method = "GET";
    flow.payload = null;
    for (const name of REQUEST_BODY_HEADERS) flow.headers.delete(name);
  }
  flow.policy = lastPolicy(wire.headers.get("referrer-policy")) || flow.policy;
  if (next.origin !== current.origin) {
    flow.headers.delete("authorization");
    if (current.origin !== flow.client || flow.request.mode === "no-cors")
      flow.isTainted = true;
  }
  flow.urlList.push(next.href);
}

function lastPolicy(header: string | null): string {
  let policy = "";
  for (const token of listOf(header)) {
    const value = token.toLowerCase();
    if (value !== "" && REFERRER_POLICIES.has(value)) policy = value;
  }
  return policy;
}

export const siteData: { clear: ((types: Array<string>) => void) | null } = {
  clear: null,
};

function clearSiteData(flow: Flow, current: URL, wire: Wire): void {
  const header = wire.headers.get("clear-site-data");
  if (
    header != null &&
    flow.request.credentials !== "omit" &&
    current.origin === flow.client &&
    isTrustworthy(current)
  )
    siteData.clear?.(listOf(header));
}

const REFERRER_LIMIT = 4096;
const LOOPBACK = /^127(?:\.\d{1,3}){3}$/;

export function isTrustworthy(url: {
  protocol: string;
  hostname: string;
}): boolean {
  if (url.protocol === "https:" || url.protocol === "wss:") return true;
  const host = url.hostname;
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "[::1]" ||
    LOOPBACK.test(host)
  );
}

function refererOf(flow: Flow, current: URL): string | null {
  const source = flow.referrer;
  if (source == null) return null;
  const origin = `${source.origin}/`;
  return refererFor(flow.policy, {
    full: source.href.length > REFERRER_LIMIT ? origin : source.href,
    origin,
    isSameOrigin: source.origin === current.origin,
    isDowngrade: isTrustworthy(source) && !isTrustworthy(current),
  });
}

function refererFor(
  policy: string,
  {
    full,
    origin,
    isSameOrigin,
    isDowngrade,
  }: {
    full: string;
    origin: string;
    isSameOrigin: boolean;
    isDowngrade: boolean;
  },
): string | null {
  switch (policy) {
    case "no-referrer": {
      return null;
    }
    case "origin": {
      return origin;
    }
    case "unsafe-url": {
      return full;
    }
    case "same-origin": {
      return isSameOrigin ? full : null;
    }
    case "origin-when-cross-origin": {
      return isSameOrigin ? full : origin;
    }
    case "no-referrer-when-downgrade": {
      return isDowngrade ? null : full;
    }
    case "strict-origin": {
      return isDowngrade ? null : origin;
    }
    default: {
      if (isSameOrigin) return full;
      return isDowngrade ? null : origin;
    }
  }
}

function referrerSource(request: Request, clientURL: string): URL | null {
  if (request.referrer === "") return null;
  let source: URL;
  try {
    source = new URL(
      request.referrer === CLIENT ? clientURL : request.referrer,
    );
  } catch {
    return null;
  }
  if (source.protocol !== "http:" && source.protocol !== "https:") return null;
  source.username = "";
  source.password = "";
  source.hash = "";
  return source;
}

function withReferer(flow: Flow, current: URL, headers: Headers): Headers {
  const referer = refererOf(flow, current);
  if (referer != null) headers.set("referer", referer);
  return headers;
}

function hopOf(flow: Flow, current: URL): Hop {
  const headers = withReferer(flow, current, new Headers(flow.headers));
  const extra = userAgentHeaders.get(flow.request) ?? [];
  for (const [name, value] of extra) headers.set(name, value);
  const sent = headers.get("referer");
  flow.referrer = sent == null ? null : new URL(sent);
  if (
    flow.tainting === "cors" ||
    (flow.method !== "GET" && flow.method !== "HEAD")
  )
    headers.set("origin", originOf(flow));
  const { credentials } = flow.request;
  return {
    method: flow.method,
    url: current.href,
    headers,
    body: flow.payload,
    stream: flow.upload,
    hasCredentials:
      credentials === "include" ||
      (credentials === "same-origin" && flow.tainting === "basic"),
    keepalive: keepaliveState(flow, false),
  };
}

function check(flow: Flow, wire: Wire): void {
  const { request, client, urlList } = flow;
  if (request.mode === "no-cors" || embeds.has(request)) {
    const refusal = embeddingRefusal(
      wire.headers,
      urlList.at(-1) ?? request.url,
      client,
    );
    if (refusal != null) {
      wire.discard();
      throw failed(refusal);
    }
  }
  if (flow.tainting !== "cors") return;
  const reason = corsFailure(
    wire.headers,
    originOf(flow),
    flow.request.credentials,
  );
  if (reason == null) return;
  wire.discard();
  throw blocked(flow, reason);
}

function* fetching(
  request: Request,
  clientURL: string,
  body: Uint8Array<ArrayBuffer> | null,
  stream: ReadableStream<Uint8Array> | null,
  preflights: Map<string, Preflight>,
): Generator<Hop, Fetched, Wire> {
  const flow: Flow = {
    request,
    client: originFrom(clientURL),
    referrer: referrerSource(request, clientURL),
    policy:
      request.referrerPolicy ||
      clientPolicy.read() ||
      "strict-origin-when-cross-origin",
    headers: new Headers(request.headers),
    urlList: [request.url],
    method: request.method,
    payload: body,
    upload: stream,
    tainting: "basic",
    isTainted: false,
  };
  if (request.mode === "no-cors") keepNoCorsHeaders(flow.headers);
  for (;;) {
    const current = new URL(flow.urlList.at(-1) ?? request.url);
    taint(flow, current);
    if (flow.tainting === "cors") yield* preflight(flow, current, preflights);
    const wasStreamed = flow.upload != null;
    const wire = yield hopOf(flow, current);
    flow.upload = null;
    check(flow, wire);
    clearSiteData(flow, current, wire);
    const location = REDIRECT_STATUS.has(wire.status)
      ? wire.headers.get("location")
      : null;
    const { credentials, redirect } = request;
    if (location == null)
      return { wire, type: flow.tainting, urlList: flow.urlList, credentials };
    wire.discard();
    if (redirect === "manual")
      return {
        wire,
        type: "opaqueredirect",
        urlList: flow.urlList,
        credentials,
      };
    follow(flow, current, wire, location, wasStreamed);
  }
}

function filtered(fetched: Fetched): Headers {
  const { wire, type, credentials } = fetched;
  const kept = new Headers();
  if (type === "opaque" || type === "opaqueredirect") return kept;
  const exposed = listOf(wire.headers.get("access-control-expose-headers")).map(
    (name) => name.toLowerCase(),
  );
  for (const [name, value] of wire.headers) {
    if (FORBIDDEN_RESPONSE_HEADERS.has(name)) continue;
    if (
      type === "cors" &&
      !SAFELISTED_RESPONSE_HEADERS.has(name) &&
      !isAllowed(name, exposed, credentials)
    )
      continue;
    kept.append(name, value);
  }
  return kept;
}

function responseOf(fetched: Fetched): Response {
  const { wire, type, urlList } = fetched;
  const isOpaque = type === "opaque" || type === "opaqueredirect";
  const response = new Response(isOpaque ? null : wire.body, {
    statusText: isOpaque ? "" : wire.statusText,
    headers: filtered(fetched),
  });
  setResponse(response, {
    status: isOpaque ? 0 : wire.status,
    type,
    redirected: !isOpaque && urlList.length > 1,
  });
  if (type === "opaque") return response;
  if (type === "cors")
    setReceivedHeaders(
      response,
      [...wire.headers].filter(
        ([name]) => !FORBIDDEN_RESPONSE_HEADERS.has(name),
      ),
    );
  else if (type === "opaqueredirect")
    manualRedirect(response, wire.status, wire.headers.get("location"));
  const url = new URL(urlList.at(-1) ?? "");
  url.hash = "";
  return setResponse(response, { url: url.href });
}

function isUnreadable(response: Response, request: Request): boolean {
  return response.status === 0 && embeds.has(request);
}

function answerTo(request: Request, fetched: Fetched): Response {
  const response = responseOf(fetched);
  if (response.type === "opaque" && embeds.has(request))
    readable.set(response, responseOf({ ...fetched, type: "cors" }));
  else if (response.status === 0) fetched.wire.discard();
  return response;
}

function userAgent(): string | null {
  return (globalThis.navigator as Navigator | undefined)?.userAgent ?? null;
}

function outgoing(headers: Headers): Array<[string, string]> {
  const agent = userAgent();
  if (agent != null && !headers.has("user-agent"))
    headers.set("user-agent", agent);
  return [...headers.entries()];
}

function bufferOf(bytes: Uint8Array<ArrayBuffer> | null): ArrayBuffer | null {
  return bytes == null
    ? null
    : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

type SyncTransport = NonNullable<Host["requestSync"]>;

function fetchSync(
  requestSync: SyncTransport,
  steps: Generator<Hop, Fetched, Wire>,
  timeout: number,
): ReturnType<SyncFetch["send"]> {
  const started = Date.now();
  let step = steps.next();
  let bytes: Uint8Array | null = null;
  while (step.done !== true) {
    const hop = step.value;
    const remaining =
      bytes != null && timeout > 0 ? timeout - (Date.now() - started) : timeout;
    if (timeout > 0 && remaining <= 0) return "timeout";
    const [json, data] = requestSync(
      hop.method,
      hop.url,
      outgoing(hop.headers),
      bufferOf(hop.body),
      remaining,
      hop.hasCredentials,
    );
    const reply = JSON.parse(json) as SyncWire;
    if ("error" in reply) {
      explainLocalFailure(hop.url);
      return reply.isTimeout === true ? "timeout" : "error";
    }
    bytes = new Uint8Array(data);
    step = steps.next({
      status: reply.status,
      statusText: reply.statusText,
      url: reply.url,
      headers: new Headers(reply.headers),
      body: null,
      discard: () => {},
    });
  }
  const response = responseOf(step.value);
  return {
    response,
    bytes: bytes == null || response.status === 0 ? new Uint8Array(0) : bytes,
  };
}

type Pending = {
  resolve: (wire: Wire) => void;
  reject: (error: unknown) => void;
  controller: ReadableStreamDefaultController<Uint8Array> | null;
  resource: ResourceRecord;
};

export const serviceFetch: {
  handle: ((request: Request) => Promise<Response | null> | null) | null;
  bypassed: WeakSet<object>;
} = { handle: null, bypassed: new WeakSet() };

function answeredLocally(
  input: unknown,
  request: Request,
): Response | Promise<Response | null> | null {
  if (blobs.has(request)) return blobResponse(request, true).response;
  if (request.url.startsWith("data:"))
    return dataResponse(request, true).response;
  const { handle, bypassed } = serviceFetch;
  if (
    handle == null ||
    !/^https?:/u.test(request.url) ||
    browserRequests.has(request)
  )
    return null;
  if (typeof input === "object" && input != null && bypassed.has(input))
    return null;
  return handle(request);
}

async function checkIntegrity(
  { integrity, url }: Request,
  response: Response,
  isOwnLoad: boolean,
): Promise<void> {
  if (integrity === "") return;
  const loadFailure = `Fetch API cannot load ${url}. SRI's integrity checks failed.`;
  if (response.type === "opaque") {
    logError(
      `Subresource Integrity: The resource '${url}' has an integrity attribute, but the response is not eligible for integrity validation.`,
    );
    throw failed(loadFailure);
  }
  const bytes = await response.clone().arrayBuffer();
  const refusal = integrityRefusal(bytes, integrity, response.url || url);
  if (refusal == null) return;
  logError(refusal);
  throw failed(isOwnLoad ? null : loadFailure);
}

function checkConnection(request: Request): () => void {
  const policies = isConnectExempt() ? null : policyState.current();
  const location =
    policies == null || policies.policies.length === 0
      ? null
      : sourceLocation();
  if (
    policies != null &&
    !isAllowedURL(policies, "connect-src", request.url, { location })
  )
    throw failed(
      `Fetch API cannot load ${request.url}. Refused to connect because it violates the document's Content Security Policy.`,
    );
  return () => {
    if (policies != null)
      isAllowedURL(policies, "connect-src", request.url, {
        disposition: "report",
        location,
      });
  };
}

async function untilAborted<T>(
  answer: Promise<T>,
  signal: AbortSignal | null,
): Promise<T> {
  if (signal == null) return answer;
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    void answer
      .then(resolve)
      .catch(reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}

export function createFetch(
  native: Transport & Pick<Host, "responded" | "received" | "completed">,
) {
  const pending = new Map<number, Pending>();
  const preflights = new Map<string, Preflight>();
  const preloads = new Map<
    string,
    { answer: Promise<Response>; whole: Promise<Response> }
  >();
  let nextId = 0;
  const clientURL = (): string =>
    (globalThis as { location?: { href?: string } }).location?.href ??
    native.baseURL ??
    "about:blank";
  const reserved = new Map<number, number>();
  const release = (id: number): void => {
    keepalive.inflight -= reserved.get(id) ?? 0;
    reserved.delete(id);
  };
  const discard = (id: number): void => {
    if (!pending.delete(id)) return;
    release(id);
    native.cancelRequest?.(id);
  };
  native.responded = (id, status, statusText, url, headers) => {
    const entry = pending.get(id);
    if (entry == null) return;
    respondResource(entry.resource, status, url, headers);
    if (headers.some(([name]) => name.toLowerCase() === "set-cookie"))
      cookiesChanged();
    const body = NULL_BODY_STATUS.has(status)
      ? null
      : setBodyOrigin(
          new (part("streams").ReadableStream)<Uint8Array>({
            start(controller) {
              entry.controller = controller;
            },
            cancel() {
              discard(id);
            },
          }),
          "network",
        );
    entry.resolve({
      status,
      statusText,
      url,
      headers: new Headers(headers),
      body,
      discard: () => {
        discard(id);
      },
    });
  };
  native.received = (id, chunk) => {
    const entry = pending.get(id);
    if (entry == null) return;
    entry.resource.size += chunk.byteLength;
    resources.watcher?.received(entry.resource, chunk);
    entry.controller?.enqueue(new Uint8Array(chunk));
  };
  native.completed = (id, error) => {
    const entry = pending.get(id);
    if (entry == null) return;
    pending.delete(id);
    release(id);
    if (error == null) {
      finishResource(entry.resource);
      entry.controller?.close();
      return;
    }
    resources.watcher?.failed(entry.resource, error);
    explainLocalFailure(entry.resource.name);
    if (entry.controller == null)
      entry.reject(new TypeError("Failed to fetch", { cause: error }));
    else
      entry.controller.error(new TypeError("network error", { cause: error }));
  };
  const takePreload = (request: Request): Promise<Response> | null => {
    if (request.method !== "GET" || request.keepalive || request.signal != null)
      return null;
    const key = preloadKey(request);
    const ready = preloads.get(key);
    if (ready == null) return null;
    checkConnection(request)();
    preloads.delete(key);
    return ready.answer;
  };
  const { requestSync } = native;
  if (requestSync != null)
    sync.fetch = {
      isWorker: native.worker != null,
      send(request, timeout) {
        if (blobs.has(request) || request.url.startsWith("data:")) {
          try {
            return blobs.has(request)
              ? blobResponse(request, false)
              : dataResponse(request, false);
          } catch {
            return "error";
          }
        }
        try {
          return fetchSync(
            requestSync,
            fetching(
              request,
              clientURL(),
              payloads.get(request) ?? null,
              null,
              preflights,
            ),
            timeout,
          );
        } catch {
          return "error";
        }
      },
    };
  const followServiceRedirect = async (
    request: Request,
    answered: Response,
    hops: number,
  ): Promise<Response> => {
    const target = answered.headers.get("location");
    if (target == null || !REDIRECT_STATUS.has(answered.status))
      return answered;
    dropAnswer(answered);
    if (request.redirect === "manual")
      return manualRedirect(
        setResponse(new Response(null), {
          status: 0,
          type: "opaqueredirect",
          url: answered.url,
        }),
        answered.status,
        target,
      );
    if (request.redirect === "error" || hops >= MAX_REDIRECTS) throw failed();
    const next = new URL(
      target,
      answered.url === "" ? request.url : answered.url,
    );
    const isGet =
      answered.status === 303
        ? request.method !== "HEAD"
        : (answered.status === 301 || answered.status === 302) &&
          request.method === "POST";
    const headers = new Headers(request.headers);
    if (isGet)
      for (const name of [
        "content-type",
        "content-encoding",
        "content-language",
        "content-location",
      ])
        headers.delete(name);
    const followed = await fetchWith(
      next.href,
      {
        method: isGet ? "GET" : request.method,
        headers,
        body:
          isGet || request.body == null ? null : await request.arrayBuffer(),
        credentials: request.credentials,
        mode: request.mode,
        cache: request.cache,
        signal: request.signal,
      },
      hops + 1,
    );
    return setResponse(followed, { redirected: true });
  };
  async function fetchWith(
    input: string | URL | Request,
    init: RequestInit | undefined,
    hops: number,
  ): Promise<Response> {
    const request = new Request(input, init);
    request.signal?.throwIfAborted();
    const isOwnLoad = isConnectExempt();
    const size = !isOwnLoad && request.keepalive ? payloadSize(request) : 0;
    if (size > 0 && keepalive.inflight + size > KEEPALIVE_QUOTA) throw failed();
    keepalive.inflight += size;
    const current = { id: 0 };
    try {
      const response = await (takePreload(request) ??
        fetchRequest(input, request, hops, current));
      await checkIntegrity(request, response, isOwnLoad);
      return response;
    } finally {
      if (pending.has(current.id)) reserved.set(current.id, size);
      else keepalive.inflight -= size;
    }
  }
  async function fetchRequest(
    input: string | URL | Request,
    request: Request,
    hops: number,
    current: { id: number },
  ): Promise<Response> {
    const { signal } = request;
    const reportConnection = checkConnection(request);
    noteLocalURL(request.url, baseURL());
    const local = answeredLocally(input, request);
    const answered =
      local == null ? null : await untilAborted(Promise.resolve(local), signal);
    if (answered != null && !isUnreadable(answered, request))
      return followServiceRedirect(request, answered, hops);
    const stream =
      Uploads.supported && !payloads.has(request) ? request.body : null;
    const body =
      stream != null
        ? null
        : (payloads.get(request) ??
          (request.body == null ? null : await request.bytes()));
    signal?.throwIfAborted();
    const resource = startResource(
      request.url,
      (input instanceof Request ? initiators.get(input) : null) ?? "fetch",
    );
    signal?.addEventListener(
      "abort",
      () => {
        const entry = pending.get(current.id);
        if (entry == null) return;
        discard(current.id);
        const reason: unknown = signal.reason;
        if (entry.controller == null) entry.reject(reason);
        else entry.controller.error(reason);
      },
      { once: true },
    );
    const send = async (hop: Hop): Promise<Wire> => {
      signal?.throwIfAborted();
      const id = ++nextId;
      current.id = id;
      const headers = outgoing(hop.headers);
      return new Promise<Wire>((resolve, reject) => {
        resource.requestStart = currentTime();
        resources.watcher?.sent(resource, hop.method, hop.url, headers);
        pending.set(id, { resolve, reject, controller: null, resource });
        if (hop.stream != null) {
          upload(id, hop, headers, hop.stream);
          return;
        }
        native.request?.(
          id,
          hop.method,
          hop.url,
          headers,
          bufferOf(hop.body),
          hop.hasCredentials,
          native.worker == null ? hop.keepalive : null,
        );
      });
    };
    const steps = fetching(request, clientURL(), body, stream, preflights);
    let step = steps.next();
    while (step.done !== true) step = steps.next(await send(step.value));
    const response = answerTo(request, step.value);
    reportConnection();
    return response;
  }
  browserFetch.current = async (input) => fetchWith(input, undefined, 0);
  preloadFetch.current = async (request) => {
    const key = preloadKey(request);
    const known = preloads.get(key);
    if (known != null) return known.whole;
    const answer = fetchWith(request, undefined, 0);
    const wholeOf = async (): Promise<Response> => {
      const copy = (readable.get(await answer) ?? (await answer)).clone();
      await copy.arrayBuffer();
      return copy;
    };
    const entry = { answer, whole: wholeOf() };
    preloads.set(key, entry);
    try {
      return await entry.whole;
    } catch (error) {
      if (preloads.get(key) === entry) preloads.delete(key);
      throw error;
    }
  };
  return async function fetch(
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> {
    return fetchWith(input, init, 0);
  };

  function fail(id: number, error: unknown): void {
    if (!pending.has(id)) return;
    native.cancelRequest?.(id);
    native.completed?.(
      id,
      error instanceof Error ? error.message : String(error),
    );
  }

  function upload(
    id: number,
    request: Hop,
    headers: Array<[string, string]>,
    stream: ReadableStream<Uint8Array>,
  ): void {
    Uploads.start(
      id,
      request.method,
      request.url,
      headers,
      request.hasCredentials,
    );
    const reader = stream.getReader();
    void (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (!pending.has(id)) {
            await reader.cancel();
            return;
          }
          if (done) break;
          if (!isBytes(value)) throw new TypeError("Failed to fetch");
          Uploads.write(id, new Uint8Array(value).buffer);
        }
        Uploads.end(id);
      } catch (error) {
        fail(id, error);
      }
    })();
  }
}
