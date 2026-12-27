import {
  dispatch,
  DOMException,
  Event,
  EventTarget,
  missingArguments,
  trust,
  withEventHandlers,
} from "./events.ts";
import { Headers, Request, Response, setResponse } from "./fetch.ts";
import { idl, slotted } from "./idl.ts";
import { canFetchInBackground } from "./load.ts";

export type FetchResult = "" | "success" | "failure";

export type FailureReason =
  | ""
  | "aborted"
  | "bad-status"
  | "fetch-error"
  | "quota-exceeded"
  | "download-total-exceeded";

export type RequestWire = {
  url: string;
  method: string;
  headers: Array<[string, string]>;
  body: ArrayBuffer | null;
};

export type BackgroundFetchInfo = {
  key: string;
  scope: string;
  id: string;
  uploadTotal: number;
  uploaded: number;
  downloadTotal: number;
  downloaded: number;
  result: FetchResult;
  failureReason: FailureReason;
  recordsAvailable: boolean;
  requests: Array<Pick<RequestWire, "url" | "method" | "headers">>;
};

export type IconWire = {
  src: string;
  sizes: string;
  type: string;
  label: string;
};

export type UIOptions = { title: string | null; icons: Array<IconWire> };

export type ResponseWire =
  | {
      kind: "response";
      status: number;
      statusText: string;
      url: string;
      headers: Array<[string, string]>;
      body: ArrayBuffer;
    }
  | { kind: "error"; name: string; message: string };

export type BackgroundFetchBackend = {
  fetch: (
    scope: string,
    id: string,
    requests: Array<RequestWire>,
    options: UIOptions & { downloadTotal: number },
  ) => Promise<BackgroundFetchInfo>;
  get: (scope: string, id: string) => Promise<BackgroundFetchInfo | null>;
  ids: (scope: string) => Promise<Array<string>>;
  abort: (key: string) => Promise<boolean>;
  response: (key: string, index: number) => Promise<ResponseWire>;
  updateUI: (key: string, options: UIOptions) => Promise<void>;
};

type ManagerSlot = {
  scope: string;
  backend: BackgroundFetchBackend;
  isActive: () => boolean;
  isWorker: boolean;
};

const INTERNAL = Symbol("background-fetch");
const LOOPBACK = /^127(?:\.\d{1,3}){3}$/;
const managers = slotted<ManagerSlot>();
const live = new Map<string, Set<BackgroundFetchRegistration>>();

function illegalConstructor(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

function executing(method: string, owner: string): string {
  return `Failed to execute '${method}' on '${owner}': `;
}

function isAllowed(url: URL): boolean {
  if (url.protocol === "https:") return true;
  if (url.protocol !== "http:") return false;
  const host = url.hostname;
  const location: unknown = Reflect.get(globalThis, "location");
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "[::1]" ||
    LOOPBACK.test(host) ||
    (location != null && new URL(String(location)).origin === url.origin)
  );
}

function requestOf(input: unknown, prefix: string): Request {
  try {
    return input instanceof Request ? input : new Request(input as string);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new TypeError(
      prefix + error.message.replace(/^Failed to construct 'Request': /, ""),
    );
  }
}

function isSequence(value: unknown): value is Iterable<unknown> {
  return (
    value != null &&
    (typeof value === "object" || typeof value === "function") &&
    !(value instanceof Request) &&
    typeof Reflect.get(value, Symbol.iterator) === "function"
  );
}

async function wireOf(request: Request, prefix: string): Promise<RequestWire> {
  if (request.mode === "no-cors")
    throw new TypeError(
      `${prefix}Refused to fetch '${request.url}' because the request mode must not be no-cors.`,
    );
  if (!isAllowed(new URL(request.url)))
    throw new TypeError(
      `${prefix}Refused to fetch '${request.url}' because only the https: scheme is allowed, or http: for loopback IPs.`,
    );
  if (!canFetchInBackground(request.url))
    throw new TypeError(
      `${prefix}Refused to fetch '${request.url}' because it violates the Content Security Policy.`,
    );
  const body =
    request.body == null ? null : await request.clone().arrayBuffer();
  return {
    url: request.url,
    method: request.method,
    headers: [...request.headers.entries()],
    body,
  };
}

function unsignedLongLong(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  const whole = Math.trunc(number);
  return whole < 0 ? 2 ** 64 + whole : whole;
}

function iconsOf(value: unknown, prefix: string): Array<IconWire> {
  if (value === undefined) return [];
  const owner = "BackgroundFetchUIOptions";
  if (!isSequence(value))
    throw new TypeError(
      `${prefix}Failed to read the 'icons' property from '${owner}': The provided value cannot be converted to a sequence.`,
    );
  const out: Array<IconWire> = [];
  for (const item of value) {
    const source = item == null ? {} : new Object(item);
    const src: unknown = Reflect.get(source, "src");
    if (src === undefined)
      throw new TypeError(
        `${prefix}Failed to read the 'icons' property from '${owner}': Failed to read the 'src' property from 'ImageResource': Required member is undefined.`,
      );
    const text = (key: string): string => {
      const raw: unknown = Reflect.get(source, key);
      return raw === undefined ? "" : String(raw);
    };
    let resolved = String(src);
    try {
      const location: unknown = Reflect.get(globalThis, "location");
      resolved = new URL(
        resolved,
        location == null ? undefined : String(location),
      ).href;
    } catch {}
    out.push({
      src: resolved,
      sizes: text("sizes"),
      type: text("type"),
      label: text("label"),
    });
  }
  return out;
}

export function uiOptionsOf(
  value: unknown,
  owner: string,
  prefix: string,
): UIOptions {
  if (value == null) return { title: null, icons: [] };
  if (typeof value !== "object" && typeof value !== "function")
    throw new TypeError(
      `${prefix}The provided value is not of type '${owner}'.`,
    );
  const title: unknown = Reflect.get(value, "title");
  return {
    icons: iconsOf(Reflect.get(value, "icons"), prefix),
    title: title === undefined ? null : String(title),
  };
}

export class BackgroundFetchManager {
  constructor(token?: symbol, slot?: ManagerSlot) {
    if (token !== INTERNAL || slot == null)
      throw illegalConstructor("BackgroundFetchManager");
    managers.slots.set(this, slot);
  }

  async fetch(...args: Array<unknown>): Promise<BackgroundFetchRegistration> {
    if (args.length < 2)
      throw missingArguments("BackgroundFetchManager", 2, args.length, "fetch");
    const slot = managers.slot(this);
    const prefix = executing("fetch", "BackgroundFetchManager");
    const id = String(args[0]);
    const input = args[1];
    const total: unknown =
      args[2] == null
        ? undefined
        : Reflect.get(new Object(args[2]), "downloadTotal");
    const options = {
      downloadTotal: total === undefined ? 0 : unsignedLongLong(total),
      ...uiOptionsOf(args[2], "BackgroundFetchOptions", prefix),
    };
    if (!slot.isActive())
      throw new TypeError(
        `${prefix}No active registration available on the ServiceWorkerRegistration.`,
      );
    if (slot.isWorker)
      throw new DOMException(
        `${prefix}backgroundFetch.fetch() is not allowed in service worker environments.`,
        "NotAllowedError",
      );
    const requests = isSequence(input)
      ? [...input].map((item) => requestOf(item, prefix))
      : [requestOf(input, prefix)];
    if (requests.length === 0)
      throw new TypeError(`${prefix}At least one request must be given.`);
    const wires: Array<RequestWire> = [];
    for (const request of requests) wires.push(await wireOf(request, prefix));
    const info = await slot.backend.fetch(slot.scope, id, wires, options);
    return registrationOf(info, slot.backend);
  }

  async get(
    ...args: Array<unknown>
  ): Promise<BackgroundFetchRegistration | undefined> {
    if (args.length === 0)
      throw missingArguments("BackgroundFetchManager", 1, 0, "get");
    const slot = managers.slot(this);
    if (!slot.isActive()) return undefined;
    const info = await slot.backend.get(slot.scope, String(args[0]));
    return info == null ? undefined : registrationOf(info, slot.backend);
  }

  async getIds(): Promise<Array<string>> {
    const slot = managers.slot(this);
    if (!slot.isActive()) return [];
    return slot.backend.ids(slot.scope);
  }
}
idl(BackgroundFetchManager);

const registrationSlots = slotted<{
  info: BackgroundFetchInfo;
  backend: BackgroundFetchBackend;
  records: Map<number, BackgroundFetchRecord>;
}>();

type QueryOptions = {
  ignoreSearch: boolean;
  ignoreMethod: boolean;
  ignoreVary: boolean;
};

function queryOptionsOf(value: unknown): QueryOptions {
  const source = value == null ? {} : new Object(value);
  return {
    ignoreSearch: Boolean(Reflect.get(source, "ignoreSearch")),
    ignoreMethod: Boolean(Reflect.get(source, "ignoreMethod")),
    ignoreVary: Boolean(Reflect.get(source, "ignoreVary")),
  };
}

function comparable(url: string, isSearchIgnored: boolean): string {
  const parsed = new URL(url);
  parsed.hash = "";
  if (isSearchIgnored) parsed.search = "";
  return parsed.href;
}

export class BackgroundFetchRegistration extends EventTarget {
  declare onprogress: ((event: Event) => void) | null;

  constructor(
    token?: symbol,
    info?: BackgroundFetchInfo,
    backend?: BackgroundFetchBackend,
  ) {
    super();
    if (token !== INTERNAL || info == null || backend == null)
      throw illegalConstructor("BackgroundFetchRegistration");
    registrationSlots.slots.set(this, {
      info: { ...info },
      backend,
      records: new Map(),
    });
  }

  #records(
    method: string,
    input: unknown,
    options: unknown,
  ): Array<BackgroundFetchRecord> {
    const slot = registrationSlots.slot(this);
    const prefix = executing(method, "BackgroundFetchRegistration");
    if (!slot.info.recordsAvailable)
      throw new DOMException(
        `${prefix}The records associated with this background fetch are no longer available.`,
        "InvalidStateError",
      );
    const query = input === undefined ? null : requestOf(input, prefix);
    const { ignoreSearch, ignoreMethod } = queryOptionsOf(options);
    const out: Array<BackgroundFetchRecord> = [];
    if (!ignoreMethod && query != null && query.method !== "GET") return out;
    const wanted = query == null ? null : comparable(query.url, ignoreSearch);
    for (const [index, request] of slot.info.requests.entries()) {
      if (wanted != null && comparable(request.url, ignoreSearch) !== wanted)
        continue;
      let record = slot.records.get(index);
      if (record == null) {
        record = new BackgroundFetchRecord(INTERNAL, {
          request: new Request(request.url, {
            method: request.method,
            headers: request.headers,
          }),
          response: async () => slot.backend.response(slot.info.key, index),
        });
        slot.records.set(index, record);
      }
      out.push(record);
    }
    return out;
  }

  get id(): string {
    return registrationSlots.slot(this).info.id;
  }

  get uploadTotal(): number {
    return registrationSlots.slot(this).info.uploadTotal;
  }

  get uploaded(): number {
    return registrationSlots.slot(this).info.uploaded;
  }

  get downloadTotal(): number {
    return registrationSlots.slot(this).info.downloadTotal;
  }

  get downloaded(): number {
    return registrationSlots.slot(this).info.downloaded;
  }

  get result(): FetchResult {
    return registrationSlots.slot(this).info.result;
  }

  get failureReason(): FailureReason {
    return registrationSlots.slot(this).info.failureReason;
  }

  get recordsAvailable(): boolean {
    return registrationSlots.slot(this).info.recordsAvailable;
  }

  async abort(): Promise<boolean> {
    const slot = registrationSlots.slot(this);
    return slot.backend.abort(slot.info.key);
  }

  async match(
    ...args: Array<unknown>
  ): Promise<BackgroundFetchRecord | undefined> {
    if (args.length === 0)
      throw missingArguments("BackgroundFetchRegistration", 1, 0, "match");
    const found = this.#records("match", args[0], args[1]);
    return found[0];
  }

  async matchAll(
    ...args: Array<unknown>
  ): Promise<Array<BackgroundFetchRecord>> {
    return this.#records("matchAll", args[0], args[1]);
  }
}
withEventHandlers(BackgroundFetchRegistration, ["progress"]);
idl(BackgroundFetchRegistration);

const recordSlots = slotted<{
  request: Request;
  response: () => Promise<ResponseWire>;
  ready: Promise<Response> | null;
}>();

function responseOf(wire: ResponseWire): Response {
  if (wire.kind === "error") throw new DOMException(wire.message, wire.name);
  const response = new Response(wire.body.byteLength === 0 ? null : wire.body, {
    status: 200,
    headers: new Headers(wire.headers),
  });
  return setResponse(response, { status: wire.status, url: wire.url });
}

export class BackgroundFetchRecord {
  constructor(
    token?: symbol,
    init?: { request: Request; response: () => Promise<ResponseWire> },
  ) {
    if (token !== INTERNAL || init == null)
      throw illegalConstructor("BackgroundFetchRecord");
    recordSlots.slots.set(this, { ...init, ready: null });
  }

  get request(): Request {
    return recordSlots.slot(this).request;
  }

  get responseReady(): Promise<Response> {
    const slot = recordSlots.slot(this);
    slot.ready ??= (async () => responseOf(await slot.response()))();
    return slot.ready;
  }
}
idl(BackgroundFetchRecord);

export function registrationOf(
  info: BackgroundFetchInfo,
  backend: BackgroundFetchBackend,
): BackgroundFetchRegistration {
  const registration = new BackgroundFetchRegistration(INTERNAL, info, backend);
  if (info.recordsAvailable) {
    let set = live.get(info.key);
    if (set == null) {
      set = new Set();
      live.set(info.key, set);
    }
    set.add(registration);
  }
  return registration;
}

export function applyBackgroundFetch(info: BackgroundFetchInfo): void {
  const set = live.get(info.key);
  if (set == null) return;
  if (!info.recordsAvailable) live.delete(info.key);
  for (const registration of set) {
    const slot = registrationSlots.slot(registration);
    const before = slot.info;
    slot.info = { ...info };
    if (
      before.downloaded === info.downloaded &&
      before.uploaded === info.uploaded &&
      before.result === info.result &&
      before.failureReason === info.failureReason
    )
      continue;
    const event = new Event("progress");
    trust(event);
    dispatch(registration, event);
  }
}

export function closeRecords(registration: BackgroundFetchRegistration): void {
  registrationSlots.slot(registration).info.recordsAvailable = false;
}

export function createBackgroundFetchManager(
  scope: string,
  backend: BackgroundFetchBackend,
  isActive: () => boolean,
  isWorker: boolean,
): BackgroundFetchManager {
  return new BackgroundFetchManager(INTERNAL, {
    scope,
    backend,
    isActive,
    isWorker,
  });
}
