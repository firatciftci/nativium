import type { DataStore, StoreOp } from "./data-store.ts";
import { successor } from "./data-store.ts";
import {
  receivedHeaders,
  Request,
  Response,
  setReceivedHeaders,
  setResponse,
} from "./fetch.ts";
import { idl, slotted } from "./idl.ts";
import { KeyBuilder, KeyReader } from "./keys.ts";

type RequestInfo = Request | string | URL;
type QueryOptions = {
  ignoreSearch?: boolean;
  ignoreMethod?: boolean;
  ignoreVary?: boolean;
};
type Item = {
  seq: number;
  url: string;
  method: string;
  requestHeaders: Array<[string, string]>;
  type: string;
  status: number;
  statusText: string;
  headers: Array<[string, string]>;
  received: Array<[string, string]> | null;
  responseURL: string;
  redirected: boolean;
  hasBody: boolean;
};
type State = { items: Array<Item>; next: number; isDeleted: boolean };

const NAMES = 0x10;
const ITEMS = 0x11;
const BODIES = 0x12;
const NULL_BODY_STATUS = new Set([101, 103, 204, 205, 304]);
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function namesPrefix(): Uint8Array<ArrayBuffer> {
  return Uint8Array.of(NAMES);
}

function nameKey(name: string): Uint8Array<ArrayBuffer> {
  return new KeyBuilder().byte(NAMES).string(name).build();
}

function itemKey(kind: number, name: string, seq?: number): Uint8Array {
  const builder = new KeyBuilder().byte(kind).string(name);
  return seq == null ? builder.build() : builder.u32(seq).build();
}

function prefixRange(prefix: Uint8Array): StoreOp {
  return { type: "range", lower: prefix, upper: successor(prefix) };
}

function toRequest(input: RequestInfo): Request {
  return input instanceof Request ? input : new Request(input);
}

function stripFragment(url: string): string {
  const parsed = new URL(url);
  parsed.hash = "";
  return parsed.href;
}

function withoutSearch(url: string): string {
  const parsed = new URL(url);
  parsed.hash = "";
  parsed.search = "";
  return parsed.href;
}

function headerValue(
  headers: Array<[string, string]>,
  name: string,
): string | null {
  const values: Array<string> = [];
  for (const [key, value] of headers) if (key === name) values.push(value);
  return values.length === 0 ? null : values.join(", ");
}

function varyFields(headers: Array<[string, string]>): Array<string> {
  return (headerValue(headers, "vary") ?? "")
    .split(",")
    .map((field) => field.trim().toLowerCase())
    .filter((field) => field !== "");
}

function isMatch(query: Request, item: Item, options: QueryOptions): boolean {
  if (options.ignoreMethod !== true && query.method !== "GET") return false;
  const strip = options.ignoreSearch === true ? withoutSearch : stripFragment;
  if (strip(query.url) !== strip(item.url)) return false;
  if (options.ignoreVary === true) return true;
  const headers = [...query.headers.entries()];
  for (const field of varyFields(item.headers)) {
    if (
      field === "*" ||
      headerValue(headers, field) !== headerValue(item.requestHeaders, field)
    )
      return false;
  }
  return true;
}

function checkRequest(request: Request, method: string): void {
  const { protocol } = new URL(request.url);
  if (protocol !== "http:" && protocol !== "https:")
    throw new TypeError(
      `Failed to execute '${method}' on 'Cache': Request scheme '${protocol.slice(0, -1)}' is unsupported`,
    );
  if (request.method !== "GET")
    throw new TypeError(
      `Failed to execute '${method}' on 'Cache': Request method '${request.method}' is unsupported`,
    );
}

function checkResponse(response: Response, method: string): void {
  if (response.status === 206)
    throw new TypeError(
      `Failed to execute '${method}' on 'Cache': Partial response (status code 206) is unsupported`,
    );
  if (varyFields([...response.headers.entries()]).includes("*"))
    throw new TypeError(
      `Failed to execute '${method}' on 'Cache': Vary header contains *`,
    );
  if (response.bodyUsed || response.body?.locked === true)
    throw new TypeError(
      `Failed to execute '${method}' on 'Cache': Response body is already used`,
    );
}

const CACHE = Symbol("Cache");
const cacheSlots = slotted<CacheCore>();
const storageSlots = slotted<CacheStorageCore>();

function illegalConstructor(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

class CacheCore {
  private readonly store: DataStore;
  private readonly name: string;
  private readonly state: State;

  constructor(store: DataStore, name: string, state: State) {
    this.store = store;
    this.name = name;
    this.state = state;
  }

  private async collect(
    request: RequestInfo | undefined,
    options: QueryOptions,
    limit: number,
  ): Promise<Array<Response>> {
    const found: Array<Item> = [];
    if (request == null) found.push(...this.state.items);
    else {
      const query = toRequest(request);
      if (query.method !== "GET" && options.ignoreMethod !== true) return [];
      for (const item of this.state.items)
        if (isMatch(query, item, options)) found.push(item);
    }
    return Promise.all(
      found.slice(0, limit).map(async (item) => this.response(item)),
    );
  }

  private async response(item: Item): Promise<Response> {
    let body: Uint8Array<ArrayBuffer> | null = null;
    if (item.hasBody) {
      const key = itemKey(BODIES, this.name, item.seq);
      const [entry] = await this.store.read(key, successor(key));
      body = entry?.[1] ?? new Uint8Array(0);
    }
    const response = new Response(body, {
      status: item.status,
      statusText: item.statusText,
      headers: item.headers,
    });
    setReceivedHeaders(response, item.received);
    return setResponse(response, {
      url: item.responseURL,
      redirected: item.redirected,
      type: item.type,
    });
  }

  private async commit(
    puts: Array<{ request: Request; response: Response; body: Uint8Array }>,
  ): Promise<void> {
    const state = this.state;
    const before = [...state.items];
    const ops: Array<StoreOp> = [];
    for (const { request, response, body } of puts) {
      const replaced = state.items.filter((entry) =>
        isMatch(request, entry, {}),
      );
      for (const item of replaced) this.remove(item, ops);
      const item: Item = {
        seq: state.next++,
        url: stripFragment(request.url),
        method: request.method,
        requestHeaders: [...request.headers.entries()],
        type: response.type,
        status: response.status,
        statusText: response.statusText,
        headers: [...response.headers.entries()],
        received: receivedHeaders(response),
        responseURL: response.url,
        redirected: response.redirected,
        hasBody:
          !NULL_BODY_STATUS.has(response.status) && response.body != null,
      };
      state.items.push(item);
      ops.push({
        type: "put",
        key: itemKey(ITEMS, this.name, item.seq),
        value: encoder.encode(JSON.stringify(item)),
      });
      if (item.hasBody)
        ops.push({
          type: "put",
          key: itemKey(BODIES, this.name, item.seq),
          value: body,
        });
    }
    if (state.isDeleted) return;
    try {
      await this.store.write(ops);
    } catch (error) {
      state.items = before;
      throw error;
    }
  }

  private remove(item: Item, ops: Array<StoreOp>): void {
    const index = this.state.items.indexOf(item);
    if (index !== -1) this.state.items.splice(index, 1);
    ops.push(
      { type: "delete", key: itemKey(ITEMS, this.name, item.seq) },
      { type: "delete", key: itemKey(BODIES, this.name, item.seq) },
    );
  }

  async match(
    request: RequestInfo,
    options: QueryOptions = {},
  ): Promise<Response | undefined> {
    const [first] = await this.collect(request, options, 1);
    return first;
  }

  async matchAll(
    request?: RequestInfo,
    options: QueryOptions = {},
  ): Promise<Array<Response>> {
    return this.collect(request, options, Infinity);
  }

  async add(request: RequestInfo): Promise<void> {
    await this.addAll([request]);
  }

  async addAll(requests: Iterable<RequestInfo>): Promise<void> {
    const list = Array.from(requests, toRequest);
    for (const request of list) checkRequest(request, "addAll");
    const fetcher: unknown = Reflect.get(globalThis, "fetch");
    const network = fetcher as (request: Request) => Promise<Response>;
    const responses = await Promise.all(
      list.map(async (request) => network(request)),
    );
    for (const response of responses) {
      if (response.type === "error" || !response.ok || response.status === 206)
        throw new TypeError(
          "Failed to execute 'addAll' on 'Cache': Request failed",
        );
      checkResponse(response, "addAll");
    }
    const bodies = await Promise.all(
      responses.map(async (response) => response.bytes()),
    );
    await this.commit(
      list.map((request, index) => ({
        request,
        response: responses[index]!,
        body: bodies[index] as Uint8Array,
      })),
    );
  }

  async put(request: RequestInfo, response: Response): Promise<void> {
    const query = toRequest(request);
    checkRequest(query, "put");
    checkResponse(response, "put");
    const body = await response.bytes();
    await this.commit([{ request: query, response, body }]);
  }

  async delete(
    request: RequestInfo,
    options: QueryOptions = {},
  ): Promise<boolean> {
    const query = toRequest(request);
    if (query.method !== "GET" && options.ignoreMethod !== true) return false;
    const ops: Array<StoreOp> = [];
    const removed = this.state.items.filter((entry) =>
      isMatch(query, entry, options),
    );
    for (const item of removed) this.remove(item, ops);
    if (ops.length === 0) return false;
    if (!this.state.isDeleted) await this.store.write(ops);
    return true;
  }

  async keys(
    request?: RequestInfo,
    options: QueryOptions = {},
  ): Promise<Array<Request>> {
    let items = this.state.items;
    if (request != null) {
      const query = toRequest(request);
      if (query.method !== "GET" && options.ignoreMethod !== true) return [];
      items = items.filter((item) => isMatch(query, item, options));
    }
    return items.map(
      (item) =>
        new Request(item.url, {
          method: item.method,
          headers: item.requestHeaders,
        }),
    );
  }
}

class CacheStorageCore {
  private readonly store: DataStore;
  private names: Promise<Map<string, number>> | null = null;
  private readonly states = new Map<string, Promise<State>>();

  constructor(store: DataStore) {
    this.store = store;
  }

  private async directory(): Promise<Map<string, number>> {
    this.names ??= (async () => {
      const prefix = namesPrefix();
      const entries = await this.store.read(prefix, successor(prefix));
      const names = new Map<string, number>();
      const sorted: Array<[string, number]> = [];
      for (const [key, value] of entries) {
        const reader = new KeyReader(key);
        reader.byte();
        sorted.push([reader.string(), Number(decoder.decode(value))]);
      }
      sorted.sort((a, b) => a[1] - b[1]);
      for (const [name, order] of sorted) names.set(name, order);
      return names;
    })();
    return this.names;
  }

  private async load(name: string): Promise<State> {
    let state = this.states.get(name);
    if (state == null) {
      state = (async () => {
        const prefix = itemKey(ITEMS, name);
        const entries = await this.store.read(prefix, successor(prefix));
        const items = entries.map(
          ([, value]) => JSON.parse(decoder.decode(value)) as Item,
        );
        let next = 1;
        for (const item of items) next = Math.max(next, item.seq + 1);
        return { items, next, isDeleted: false };
      })();
      this.states.set(name, state);
    }
    return state;
  }

  async open(cacheName: string): Promise<Cache> {
    const name = cacheName;
    const names = await this.directory();
    if (!names.has(name)) {
      let order = 0;
      for (const value of names.values()) order = Math.max(order, value + 1);
      names.set(name, order);
      await this.store.write([
        {
          type: "put",
          key: nameKey(name),
          value: encoder.encode(String(order)),
        },
      ]);
    }
    return new Cache(
      CACHE,
      new CacheCore(this.store, name, await this.load(name)),
    );
  }

  async has(cacheName: string): Promise<boolean> {
    const names = await this.directory();
    return names.has(cacheName);
  }

  async delete(cacheName: string): Promise<boolean> {
    const name = cacheName;
    const names = await this.directory();
    if (!names.delete(name)) return false;
    const state = this.states.get(name);
    this.states.delete(name);
    if (state != null) {
      const loaded = await state;
      loaded.isDeleted = true;
    }
    await this.store.write([
      { type: "delete", key: nameKey(name) },
      prefixRange(itemKey(ITEMS, name)),
      prefixRange(itemKey(BODIES, name)),
    ]);
    return true;
  }

  async keys(): Promise<Array<string>> {
    const names = await this.directory();
    return [...names.keys()];
  }

  async match(
    request: RequestInfo,
    options: QueryOptions & { cacheName?: string } = {},
  ): Promise<Response | undefined> {
    const names = await this.directory();
    if (options.cacheName != null) {
      if (!names.has(options.cacheName)) return undefined;
      const cache = await this.open(options.cacheName);
      return cache.match(request, options);
    }
    for (const name of names.keys()) {
      const cache = await this.open(name);
      const response = await cache.match(request, options);
      if (response != null) return response;
    }
    return undefined;
  }
}

export class Cache {
  constructor(token?: symbol, core?: CacheCore) {
    if (token !== CACHE || core == null) throw illegalConstructor("Cache");
    cacheSlots.slots.set(this, core);
  }

  async match(
    request: RequestInfo,
    options?: QueryOptions,
  ): Promise<Response | undefined> {
    return cacheSlots.slot(this).match(request, options);
  }

  async matchAll(
    request?: RequestInfo,
    options?: QueryOptions,
  ): Promise<Array<Response>> {
    return cacheSlots.slot(this).matchAll(request, options);
  }

  async add(request: RequestInfo): Promise<void> {
    return cacheSlots.slot(this).add(request);
  }

  async addAll(requests: Iterable<RequestInfo>): Promise<void> {
    return cacheSlots.slot(this).addAll(requests);
  }

  async put(request: RequestInfo, response: Response): Promise<void> {
    return cacheSlots.slot(this).put(request, response);
  }

  async delete(request: RequestInfo, options?: QueryOptions): Promise<boolean> {
    return cacheSlots.slot(this).delete(request, options);
  }

  async keys(
    request?: RequestInfo,
    options?: QueryOptions,
  ): Promise<Array<Request>> {
    return cacheSlots.slot(this).keys(request, options);
  }
}

idl(Cache);

export class CacheStorage {
  constructor(token?: symbol, core?: CacheStorageCore) {
    if (token !== CACHE || core == null)
      throw illegalConstructor("CacheStorage");
    storageSlots.slots.set(this, core);
  }

  async open(cacheName: string): Promise<Cache> {
    return storageSlots.slot(this).open(cacheName);
  }

  async has(cacheName: string): Promise<boolean> {
    return storageSlots.slot(this).has(cacheName);
  }

  async delete(cacheName: string): Promise<boolean> {
    return storageSlots.slot(this).delete(cacheName);
  }

  async keys(): Promise<Array<string>> {
    return storageSlots.slot(this).keys();
  }

  async match(
    request: RequestInfo,
    options?: QueryOptions & { cacheName?: string },
  ): Promise<Response | undefined> {
    return storageSlots.slot(this).match(request, options);
  }
}

idl(CacheStorage);

export function createCacheStorage(store: DataStore): CacheStorage {
  return new CacheStorage(CACHE, new CacheStorageCore(store));
}

export async function toWire(value: unknown): Promise<unknown> {
  if (Array.isArray(value))
    return Promise.all(value.map(async (item) => toWire(item)));
  if (value instanceof Request)
    return { request: [value.url, value.method, [...value.headers.entries()]] };
  if (!(value instanceof Response)) return value;
  return {
    response: [
      value.body == null ? null : await value.arrayBuffer(),
      value.status,
      value.statusText,
      [...value.headers.entries()],
      value.url,
      value.redirected,
      value.type,
      receivedHeaders(value),
    ],
  };
}

function wired(value: unknown, key: string): Array<unknown> | null {
  if (typeof value !== "object" || value === null) return null;
  const found: unknown = Reflect.get(value, key);
  return Array.isArray(found) ? found : null;
}

export function fromWire(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => fromWire(item));
  const request = wired(value, "request");
  if (request != null) {
    const [url, method, headers] = request;
    return new Request(String(url), {
      method: String(method),
      headers: headers as Array<[string, string]>,
    });
  }
  const response = wired(value, "response");
  if (response == null) return value;
  const [body, status, statusText, headers, url, redirected, type, received] =
    response;
  const out = new Response(body as ArrayBuffer | null, {
    status: Number(status),
    statusText: String(statusText),
    headers: headers as Array<[string, string]>,
  });
  setReceivedHeaders(out, received as Array<[string, string]> | null);
  return setResponse(out, {
    url: String(url),
    redirected: redirected === true,
    type: String(type),
  });
}
