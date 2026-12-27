import type { DataStore, StoreOp } from "./data-store.ts";
import { successor } from "./data-store.ts";
import {
  dropAnswer,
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
type State = {
  items: Array<Item>;
  pending: number;
  deletion: Promise<boolean> | null;
};
type Name = { order: number; created: Promise<void> };
type Names = Map<string, Name>;
type Sequence = { next: number };

class Loaded<T> {
  private loading: Promise<T> | null = null;
  private readonly load: () => Promise<T>;
  value: T | null = null;

  constructor(load: () => Promise<T>) {
    this.load = load;
  }

  private async read(): Promise<T> {
    try {
      return await this.load();
    } catch (error) {
      this.loading = null;
      throw error;
    }
  }

  get isLoading(): boolean {
    return this.value == null && this.loading != null;
  }

  async run<R>(call: (value: T) => R | Promise<R>): Promise<R> {
    this.value ??= await (this.loading ??= this.read());
    return call(this.value);
  }
}

const NAMES = 0x10;
const ITEMS = 0x11;
const BODIES = 0x12;
const DELETED = 0x13;
const NULL_BODY_STATUS = new Set([101, 103, 204, 205, 304]);
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function itemKey(
  kind: number,
  name: string,
  seq?: number,
): Uint8Array<ArrayBuffer> {
  const builder = new KeyBuilder().byte(kind).string(name);
  return seq == null ? builder.build() : builder.u32(seq).build();
}

function prefixRange(prefix: Uint8Array): StoreOp {
  return { type: "range", lower: prefix, upper: successor(prefix) };
}

function nameOf(key: Uint8Array): string {
  const reader = new KeyReader(key);
  reader.byte();
  return reader.string();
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

function matches(
  items: Array<Item>,
  query: Request,
  options: QueryOptions = {},
): Array<Item> {
  if (options.ignoreMethod !== true && query.method !== "GET") return [];
  const isSearchIgnored = options.ignoreSearch === true;
  const url = isSearchIgnored
    ? withoutSearch(query.url)
    : stripFragment(query.url);
  const headers = [...query.headers.entries()];
  return items.filter(
    (item) =>
      (isSearchIgnored ? withoutSearch(item.url) : item.url) === url &&
      (options.ignoreVary === true ||
        varyFields(item.headers).every(
          (field) =>
            field !== "*" &&
            headerValue(headers, field) ===
              headerValue(item.requestHeaders, field),
        )),
  );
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

function inOrder(names: Names): Array<string> {
  return [...names]
    .toSorted(([, first], [, second]) => first.order - second.order)
    .map(([name]) => name);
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
  private readonly sequence: Sequence;
  readonly state: State;

  constructor(
    store: DataStore,
    name: string,
    sequence: Sequence,
    state: State,
  ) {
    this.store = store;
    this.name = name;
    this.sequence = sequence;
    this.state = state;
  }

  private found(
    request: RequestInfo | undefined,
    options: QueryOptions,
  ): Array<Item> {
    const { items } = this.state;
    return request == null
      ? [...items]
      : matches(items, toRequest(request), options);
  }

  private async present(
    found: Array<Item>,
    kind: typeof ITEMS | typeof BODIES,
    limit = Infinity,
  ): Promise<Array<[Item, Uint8Array<ArrayBuffer> | null]>> {
    const isCertain = this.state.pending === 0;
    const items = isCertain ? found.slice(0, limit) : found;
    if (items.length === 0) return [];
    if (isCertain && kind === ITEMS) return items.map((item) => [item, null]);
    const groups = await this.store.readRanges(
      items.map(({ seq, hasBody }) => {
        const key = itemKey(hasBody ? kind : ITEMS, this.name, seq);
        return [key, successor(key)];
      }),
    );
    const present: Array<[Item, Uint8Array<ArrayBuffer> | null]> = [];
    for (const [index, item] of items.entries()) {
      const entry = groups[index]?.[0];
      if (entry == null && !isCertain) continue;
      const body = entry?.[1] ?? new Uint8Array(0);
      present.push([item, item.hasBody ? body : null]);
    }
    return present.slice(0, limit);
  }

  private async collect(
    request: RequestInfo | undefined,
    options: QueryOptions,
    limit?: number,
  ): Promise<Array<Response>> {
    const found = this.found(request, options);
    const present = await this.present(found, BODIES, limit);
    return present.map(([item, body]) => {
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
    });
  }

  private async commit(
    puts: Array<{ request: Request; response: Response; body: Uint8Array }>,
  ): Promise<void> {
    const { state } = this;
    const added: Array<Item> = [];
    const removed: Array<Item> = [];
    const ops: Array<StoreOp> = [];
    for (const { request, response, body } of puts) {
      const replaced = matches(state.items, request);
      const item: Item = {
        seq: this.sequence.next++,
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
      added.push(item);
      removed.push(...replaced);
      ops.push(...this.removal(replaced), {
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
    await this.send(ops, added, removed);
  }

  private removal(items: Array<Item>): Array<StoreOp> {
    return items.flatMap(({ seq }) => [
      { type: "delete", key: itemKey(ITEMS, this.name, seq) },
      { type: "delete", key: itemKey(BODIES, this.name, seq) },
    ]);
  }

  private async send(
    ops: Array<StoreOp>,
    added: Array<Item>,
    removed: Array<Item>,
  ): Promise<void> {
    const { state } = this;
    let gone = new Set(added);
    state.pending += 1;
    try {
      if (state.deletion == null || !(await state.deletion))
        await this.store.write(ops);
      gone = new Set(removed);
    } finally {
      state.pending -= 1;
      if (gone.size > 0)
        state.items = state.items.filter((item) => !gone.has(item));
    }
  }

  hasCertainly(query: Request, options: QueryOptions): boolean {
    return this.state.pending === 0 && this.found(query, options).length > 0;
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
    return this.collect(request, options);
  }

  async add(request: RequestInfo): Promise<void> {
    await this.addAll([request]);
  }

  async addAll(requests: Iterable<RequestInfo>): Promise<void> {
    const list = Array.from(requests, toRequest);
    for (const request of list) checkRequest(request, "addAll");
    const fetcher: unknown = Reflect.get(globalThis, "fetch");
    const network = fetcher as (request: Request) => Promise<Response>;
    const answers = list.map(async (request) => network(request));
    try {
      const given = await Promise.all(answers);
      for (const response of given) {
        if (
          response.type === "error" ||
          !response.ok ||
          response.status === 206
        )
          throw new TypeError(
            "Failed to execute 'addAll' on 'Cache': Request failed",
          );
        checkResponse(response, "addAll");
      }
    } catch (error) {
      for (const answer of answers)
        void answer.then(dropAnswer).catch(() => {});
      throw error;
    }
    const responses = await Promise.all(answers);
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
    const found = this.found(query, options);
    if (found.length === 0) return false;
    const [present] = await Promise.all([
      this.present(found, ITEMS),
      this.send(this.removal(found), [], found),
    ]);
    return present.length > 0;
  }

  async keys(
    request?: RequestInfo,
    options: QueryOptions = {},
  ): Promise<Array<Request>> {
    const present = await this.present(this.found(request, options), ITEMS);
    return present.map(
      ([item]) =>
        new Request(item.url, {
          method: item.method,
          headers: item.requestHeaders,
        }),
    );
  }
}

class CacheStorageCore {
  private readonly store: DataStore;
  private readonly sequence: Sequence = { next: 1 };
  private readonly states = new Map<string, Loaded<State>>();
  private readonly names = new Loaded(async () => this.directory());
  private loads: Promise<void> = Promise.resolve();

  constructor(store: DataStore) {
    this.store = store;
  }

  private async directory(): Promise<Names> {
    const [listed = [], deleted = []] = await this.store.readRanges([
      [Uint8Array.of(NAMES), Uint8Array.of(NAMES + 1)],
      [Uint8Array.of(DELETED), Uint8Array.of(DELETED + 1)],
    ]);
    const names: Names = new Map();
    for (const [key, value] of listed)
      names.set(nameOf(key), {
        order: Number(decoder.decode(value)),
        created: Promise.resolve(),
      });
    const ops = deleted.flatMap(([key]): Array<StoreOp> => {
      const name = nameOf(key);
      const mark: StoreOp = { type: "delete", key };
      return names.has(name)
        ? [mark]
        : [
            mark,
            prefixRange(itemKey(ITEMS, name)),
            prefixRange(itemKey(BODIES, name)),
          ];
    });
    if (ops.length > 0) void Promise.allSettled([this.store.write(ops)]);
    return names;
  }

  private async load(name: string): Promise<State> {
    const earlier = this.loads;
    const state = this.list(name, earlier);
    this.loads = (async () => {
      await Promise.allSettled([state]);
    })();
    return state;
  }

  private async list(name: string, earlier: Promise<void>): Promise<State> {
    const prefix = itemKey(ITEMS, name);
    const entries = await this.store.read(prefix, successor(prefix));
    await earlier;
    const items = entries.map(
      ([, value]) => JSON.parse(decoder.decode(value)) as Item,
    );
    for (const { seq } of items)
      this.sequence.next = Math.max(this.sequence.next, seq + 1);
    return { items, pending: 0, deletion: null };
  }

  private state(name: string): Loaded<State> {
    const state =
      this.states.get(name) ?? new Loaded(async () => this.load(name));
    this.states.set(name, state);
    return state;
  }

  private core(name: string, state: State): CacheCore {
    return new CacheCore(this.store, name, this.sequence, state);
  }

  private async create(names: Names, name: string, entry: Name): Promise<void> {
    try {
      await this.store.write([
        {
          type: "put",
          key: itemKey(NAMES, name),
          value: encoder.encode(String(entry.order)),
        },
      ]);
    } catch (error) {
      if (names.get(name) === entry) {
        names.delete(name);
        this.states.delete(name);
      }
      throw error;
    }
  }

  private async bodies(
    name: string,
    state: Loaded<State>,
  ): Promise<Array<StoreOp> | null> {
    try {
      return await state.run(({ items }) =>
        items.map(({ seq }) => ({
          type: "delete",
          key: itemKey(BODIES, name, seq),
        })),
      );
    } catch {
      return null;
    }
  }

  private async sweep(
    names: Names,
    name: string,
    bodies: Promise<Array<StoreOp> | null>,
  ): Promise<void> {
    const listed = await bodies;
    if (listed == null && names.has(name)) return;
    const ops = listed ?? [prefixRange(itemKey(BODIES, name))];
    const mark = itemKey(DELETED, name);
    await Promise.allSettled([
      this.store.write([...ops, { type: "delete", key: mark }]),
    ]);
  }

  async open(name: string): Promise<Cache> {
    return this.names.run(async (names) => {
      let entry = names.get(name);
      if (entry == null) {
        const orders = Array.from(names.values(), ({ order }) => order);
        entry = {
          order: Math.max(-1, ...orders) + 1,
          created: Promise.resolve(),
        };
        names.set(name, entry);
        entry.created = this.create(names, name, entry);
      }
      const [cache] = await Promise.all([
        this.state(name).run(
          (state) => new Cache(CACHE, this.core(name, state)),
        ),
        entry.created,
      ]);
      return cache;
    });
  }

  async has(name: string): Promise<boolean> {
    return this.names.run((names) => names.has(name));
  }

  async delete(name: string): Promise<boolean> {
    return this.names.run(async (names) => {
      const entry = names.get(name);
      if (entry == null) return false;
      const state = this.states.get(name);
      const isLoading = state?.isLoading === true;
      const isListed = isLoading || state?.value != null;
      const mark = (deletion: Promise<boolean> | null): void => {
        if (state == null || !isListed) return;
        void Promise.allSettled([
          state.run((value) => {
            value.deletion = deletion;
          }),
        ]);
      };
      names.delete(name);
      this.states.delete(name);
      const removed = this.store.write([
        { type: "delete", key: itemKey(NAMES, name) },
        prefixRange(itemKey(ITEMS, name)),
        isLoading
          ? {
              type: "put",
              key: itemKey(DELETED, name),
              value: new Uint8Array(0),
            }
          : prefixRange(itemKey(BODIES, name)),
      ]);
      const deletion = (async () => {
        try {
          await removed;
          return true;
        } catch {
          const [created] = await Promise.allSettled([entry.created]);
          if (created.status === "rejected" || names.has(name)) return true;
          mark(null);
          names.set(name, entry);
          if (state != null) this.states.set(name, state);
          return false;
        }
      })();
      mark(deletion);
      const bodies = isLoading ? this.bodies(name, state) : null;
      await deletion;
      await removed;
      if (bodies != null) await this.sweep(names, name, bodies);
      return true;
    });
  }

  async keys(): Promise<Array<string>> {
    return this.names.run((names) => inOrder(names));
  }

  async match(
    request: RequestInfo,
    options: QueryOptions & { cacheName?: string } = {},
  ): Promise<Response | undefined> {
    const query = toRequest(request);
    return this.names.run(async (names) => {
      const { cacheName } = options;
      const searched = inOrder(names).filter(
        (name) => cacheName == null || name === cacheName,
      );
      const found: Array<Promise<Response | undefined>> = [];
      for (const name of searched) {
        const state = this.state(name);
        found.push(
          state.run(async (loaded) =>
            this.core(name, loaded).match(query, options),
          ),
        );
        const { value } = state;
        if (
          value != null &&
          this.core(name, value).hasCertainly(query, options)
        )
          break;
      }
      void Promise.allSettled(found);
      for (const result of found) {
        const response = await result;
        if (response != null) return response;
      }
    });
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

export function cacheState(cache: Cache): object {
  return cacheSlots.slot(cache).state;
}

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
