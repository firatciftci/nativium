import { reportFamily } from "#native/linked";
import type { IndexedDBGlobals } from "./parts/indexeddb/indexeddb.ts";
import "./early-globals.ts";
import { Cache, CacheStorage, createCacheStorage } from "./caches.ts";
import { native } from "./common.ts";
import { define, defineLazily } from "./define.ts";
import { exposeInterfaces } from "./idl.ts";
import { hasPart } from "./part-loader.ts";
import { part } from "./parts.ts";
import { serveEngine } from "./storage-server.ts";
import {
  createStorage,
  hostDataStore,
  readableStorage,
  sessionBackend,
  Storage,
} from "./storage.ts";
import { TrustedHTMLParserOptions } from "./trusted-types.ts";
import { URL } from "./url/url.ts";

const INDEXEDDB_GLOBALS = [
  "indexedDB",
  "IDBCursor",
  "IDBCursorWithValue",
  "IDBDatabase",
  "IDBFactory",
  "IDBIndex",
  "IDBKeyRange",
  "IDBObjectStore",
  "IDBOpenDBRequest",
  "IDBRecord",
  "IDBRequest",
  "IDBTransaction",
  "IDBVersionChangeEvent",
] as const satisfies Array<keyof IndexedDBGlobals>;

const page = new URL(native?.url ?? native?.baseURL ?? "about:blank");
const origin = page.origin;

define("Storage", Storage);
define("TrustedHTMLParserOptions", TrustedHTMLParserOptions);
const local = createStorage(native?.storage ?? null);
if (!Reflect.has(globalThis, "localStorage"))
  Object.defineProperty(globalThis, "localStorage", {
    get: () => readableStorage(local),
    configurable: true,
  });
define("sessionStorage", createStorage(sessionBackend(origin)));

if (native?.baseURL != null)
  define(
    "location",
    Object.freeze({
      href: page.href,
      origin: page.origin,
      protocol: page.protocol,
      host: page.host,
      hostname: page.hostname,
      port: page.port,
      pathname: page.pathname,
      search: page.search,
      hash: page.hash,
      toString: () => page.href,
    }),
  );

const dataStore = hostDataStore(origin);
if (dataStore != null) {
  const engine: { indexedDB: IndexedDBGlobals | null } = { indexedDB: null };
  const indexedDB = (): IndexedDBGlobals => {
    reportFamily("indexeddb");
    return (engine.indexedDB ??= part("indexeddb").createIndexedDB(dataStore));
  };
  const caches = createCacheStorage(dataStore);
  if (hasPart("indexeddb")) defineLazily(INDEXEDDB_GLOBALS, indexedDB);
  define("caches", caches);
  serveEngine({ indexedDB, caches });
  define("CacheStorage", CacheStorage);
  define("Cache", Cache);
}

const viewport = native?.viewport;
if (viewport != null) {
  for (const [name, index] of [
    ["innerWidth", 0],
    ["innerHeight", 1],
  ] as const) {
    if (!Reflect.has(globalThis, name))
      Object.defineProperty(globalThis, name, {
        get: () => viewport()[index] ?? 0,
        configurable: true,
      });
  }
}

exposeInterfaces();
