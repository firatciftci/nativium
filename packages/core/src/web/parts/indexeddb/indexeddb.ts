import type Queue from "#vendor/fake-indexeddb/lib/Queue.js";
import type { Entry, HostDataStore, StoreOp } from "#web/data-store";
import type { Key } from "#web/keys";
import { nativeHost } from "#connection";
import {
  forceCloseDatabase,
  IDBCursor,
  IDBCursorWithValue,
  IDBDatabase,
  IDBFactory,
  IDBIndex,
  IDBKeyRange,
  IDBObjectStore,
  IDBOpenDBRequest,
  IDBRecord,
  IDBRequest,
  IDBTransaction,
  IDBVersionChangeEvent,
  queueTask,
  runTask,
} from "#vendor/fake-indexeddb/index.js";
import { deserialize, serialize } from "#web/clone";
import { isNewerFormat, successor } from "#web/data-store";
import { domStringList } from "#web/dom-string-list";
import { report } from "#web/events";
import { idbError } from "#web/idb-errors";
import { encodeKey, fromCodeUnits, KeyBuilder, KeyReader } from "#web/keys";
import { failures, translateErrors } from "./errors.ts";
import { LastStore } from "./last-store.ts";

type RawRecord = { key: Key; value: unknown };
type KeyRange = {
  lower: Key | undefined;
  upper: Key | undefined;
  lowerOpen: boolean;
  upperOpen: boolean;
};
type Tree = {
  size: () => number;
  get: (record: RawRecord) => RawRecord | undefined;
  put: (record: RawRecord, isNoOverwrite?: boolean) => RawRecord | undefined;
  delete: (record: RawRecord) => void;
  getAllRecords: (isDescending?: boolean) => Iterable<RawRecord>;
  getRecords: (range: KeyRange, isDescending?: boolean) => Iterable<RawRecord>;
};
type RecordStore = {
  records: Tree;
  clear: () => Array<RawRecord>;
  deleteByKeyAndValue: (key: Key, value: Key) => void;
};
type RawIndex = {
  name: string;
  keyPath: string | Array<string>;
  multiEntry: boolean;
  unique: boolean;
  initialized: boolean;
  deleted: boolean;
  records: RecordStore;
  getIndexKey: (value: unknown) => Key | undefined;
};
type RawStore = {
  name: string;
  keyPath: string | Array<string> | null;
  autoIncrement: boolean;
  deleted: boolean;
  keyGenerator: { num: number } | null;
  records: RecordStore;
  rawIndexes: Map<string, RawIndex>;
  rawDatabase: RawDatabase;
};
type RawDatabase = {
  name: string;
  version: number;
  rawObjectStores: Map<string, RawStore>;
  transactions: Array<RawTransaction>;
  connections: Array<RawConnection>;
};
type QueuedRequest = {
  operation: () => unknown;
  request: { readyState: string; source: unknown };
};
type RawTransaction = {
  _state: string;
  _started: boolean;
  _requests: Queue<QueuedRequest>;
  _rollbackLog: Array<() => void>;
  _scope: Set<string>;
  error: { message: string } | null;
  _error: { message: string } | null;
  mode: string;
  durability: string;
  db: { _rawDatabase: RawDatabase };
  _abort: (name: string | null) => void;
  _start: () => void;
  addEventListener: (type: "abort", listener: () => void) => void;
};
type RawConnection = {
  _rawDatabase: RawDatabase;
  _closePending: boolean;
  _runningVersionchangeTransaction: boolean;
  version: number;
};
type RawObjectStore = {
  _rawObjectStore: RawStore;
  transaction: RawTransaction;
};
export type IndexSchema = {
  name: string;
  keyPath: string | Array<string>;
  unique: boolean;
  multiEntry: boolean;
};
export type ObjectStoreSchema = {
  name: string;
  keyPath: string | Array<string> | null;
  autoIncrement: boolean;
  indexes: Array<IndexSchema>;
};
export type DatabaseSchema = {
  name: string;
  version: number;
  stores: Array<ObjectStoreSchema>;
};
type RawFactory = { _databases: Map<string, RawDatabase> };
type Constructors = {
  Database: new (name: string, version: number) => RawDatabase;
  Store: new (
    database: RawDatabase,
    name: string,
    keyPath: string | Array<string> | null,
    isAutoIncrement: boolean,
  ) => RawStore;
  Index: new (
    store: RawStore,
    name: string,
    keyPath: string | Array<string>,
    isMultiEntry: boolean,
    isUnique: boolean,
  ) => RawIndex;
};
type StoredIndex = IndexSchema & { id: number };
type StoredStore = {
  id: number;
  name: string;
  keyPath: string | Array<string> | null;
  autoIncrement: boolean;
  indexes: Array<StoredIndex>;
};
type Schema = { version: number; next: number; stores: Array<StoredStore> };
type StoreState = { count: number; current: number };
type DatabaseState = { next: number; persisted: Set<number>; isNew: boolean };
type Miss = {
  records: CachedRecords;
  lower: Uint8Array;
  upper: Uint8Array;
  isReverse: boolean;
  limit?: number | "all";
};
type Probe = {
  isSoft: boolean;
  misses: Array<Miss>;
  cursors: Map<object, Array<unknown>>;
};
type Call = { name: string; target: unknown; args: Array<unknown> };
type Shared = { tick: number; caches: Set<CachedRecords> };

const META = 0x01;
const DATA = 0x02;
const STATE = 0x03;
const MAX_KEY = 9_007_199_254_740_992;
const CHUNK = 64;
const MAX_READAHEAD = 4096;
const PREFETCH = 512;
const CACHE_SIZE = 8 * 1024 * 1024;
const LAST_MS = 1000;
const WRITES = new Set(["storeRecord", "deleteRecord", "clear"]);
const CURSOR_FIELDS = [
  "_position",
  "_objectStorePosition",
  "_key",
  "_primaryKey",
  "_gotValue",
];
const EMPTY = new Uint8Array(0);

const encoder = new TextEncoder();
const decoder = new TextDecoder();

class CacheMiss extends Error {}
class UnreadableDatabase extends Error {}

const cacheMiss = new CacheMiss("IndexedDB cache miss");
const calls = new WeakMap<object, Call>();
const initializers = new WeakMap<object, RawStore>();
const prepared = new WeakSet<object>();
const translated = new WeakSet<object>();
const unique = new WeakSet<object>();
const engine: { probe: Probe | null; isLoose: boolean } = {
  probe: null,
  isLoose: false,
};

function concat(...parts: Array<Uint8Array>): Uint8Array<ArrayBuffer> {
  let length = 0;
  for (const part of parts) length += part.byteLength;
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function compare(a: Uint8Array, b: Uint8Array): number {
  let index = 0;
  while (index < a.length && index < b.length && a[index] === b[index]) index++;
  return (a[index] ?? -1) - (b[index] ?? -1);
}

function after(row: Uint8Array): Uint8Array<ArrayBuffer> {
  return concat(row, Uint8Array.of(0));
}

function metaKey(name: string): Uint8Array<ArrayBuffer> {
  return new KeyBuilder().byte(META).string(name).build();
}

function dataPrefix(name: string, id?: number): Uint8Array<ArrayBuffer> {
  const builder = new KeyBuilder().byte(DATA).string(name);
  return id == null ? builder.build() : builder.u32(id).build();
}

function statePrefix(name: string, id?: number): Uint8Array<ArrayBuffer> {
  const builder = new KeyBuilder().byte(STATE).string(name);
  return id == null ? builder.build() : builder.u32(id).build();
}

function wholeRange(prefix: Uint8Array): StoreOp {
  return { type: "range", lower: prefix, upper: successor(prefix) };
}

class Coverage {
  private starts: Array<Uint8Array> = [];
  private ends: Array<Uint8Array> = [];

  private last(point: Uint8Array, isStrict: boolean): number {
    let low = 0;
    let high = this.starts.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      const order = compare(this.starts[middle] ?? EMPTY, point);
      if (order < 0 || (order === 0 && !isStrict)) low = middle + 1;
      else high = middle;
    }
    return low - 1;
  }

  endAt(point: Uint8Array): Uint8Array | null {
    const end = this.ends[this.last(point, false)];
    return end != null && compare(point, end) < 0 ? end : null;
  }

  startBelow(point: Uint8Array): Uint8Array | null {
    const index = this.last(point, true);
    const end = this.ends[index];
    return end != null && compare(point, end) <= 0
      ? (this.starts[index] ?? null)
      : null;
  }

  covers(lower: Uint8Array, upper: Uint8Array): boolean {
    const end = this.endAt(lower);
    return end != null && compare(upper, end) <= 0;
  }

  add(lower: Uint8Array, upper: Uint8Array): void {
    if (compare(lower, upper) >= 0) return;
    let first = this.last(lower, false);
    if (first < 0 || compare(this.ends[first] ?? EMPTY, lower) < 0) first++;
    let start = lower;
    let end = upper;
    let next = first;
    while (
      next < this.starts.length &&
      compare(this.starts[next] ?? EMPTY, upper) <= 0
    ) {
      const nextStart = this.starts[next] ?? EMPTY;
      const nextEnd = this.ends[next] ?? EMPTY;
      if (compare(nextStart, start) < 0) start = nextStart;
      if (compare(nextEnd, end) > 0) end = nextEnd;
      next++;
    }
    this.starts.splice(first, next - first, start);
    this.ends.splice(first, next - first, end);
  }

  clear(): void {
    this.starts = [];
    this.ends = [];
  }
}

class CachedRecords implements Tree {
  private inner: Tree;
  private pending = 0;
  private readahead = CHUNK;
  private lastEnd: Uint8Array | null = null;
  private readonly isIndex: boolean;
  private readonly isUnique: boolean;
  private readonly shared: Shared;
  private readonly createTree: () => Tree;
  private readonly rows = new WeakMap<RawRecord, Uint8Array>();
  readonly owner: RawStore | RawIndex;
  readonly prefix: Uint8Array<ArrayBuffer>;
  readonly coverage = new Coverage();
  readonly dirty = new Map<
    string,
    { row: Uint8Array; record: RawRecord | null }
  >();

  isCleared = false;
  count: number;
  committed: number;
  bytes = 0;
  used = 0;
  version = 0;

  constructor(
    records: RecordStore,
    owner: RawStore | RawIndex,
    prefix: Uint8Array<ArrayBuffer>,
    shared: Shared,
    isNew: boolean,
    count: number,
  ) {
    this.owner = owner;
    this.prefix = prefix;
    this.shared = shared;
    this.isIndex = "multiEntry" in owner;
    this.isUnique = "multiEntry" in owner && owner.unique;
    this.count = count;
    this.committed = count;
    this.inner = records.records;
    const Tree = this.inner.constructor as new (isUnique: boolean) => Tree;
    const isKeyUnique = !this.isIndex || this.isUnique;
    this.createTree = () => new Tree(isKeyUnique);
    records.records = this;
    records.clear = () => this.clear();
    records.deleteByKeyAndValue = (key, value) => {
      this.deleteByKeyAndValue(key, value);
    };
    if (isNew) this.coverage.add(prefix, successor(prefix));
    else this.seed();
  }

  private seed(): void {
    if (this.isIndex) return;
    const generator = (this.owner as RawStore).keyGenerator;
    if (generator == null || generator.num >= MAX_KEY) return;
    this.coverage.add(
      this.keyRow(generator.num + 1),
      after(this.keyRow(MAX_KEY)),
    );
  }

  private keyRow(key: Key): Uint8Array<ArrayBuffer> {
    return concat(this.prefix, encodeKey(key));
  }

  private rowOf(record: RawRecord): Uint8Array {
    const known = this.rows.get(record);
    if (known != null) return known;
    const row = this.isIndex
      ? concat(
          this.prefix,
          encodeKey(record.key),
          encodeKey(record.value as Key),
        )
      : this.keyRow(record.key);
    this.rows.set(record, row);
    return row;
  }

  private next(row: Uint8Array): Uint8Array {
    return this.isIndex ? successor(row) : after(row);
  }

  private touch(): void {
    this.used = ++this.shared.tick;
  }

  private miss(lower: Uint8Array, upper: Uint8Array, isReverse: boolean): void {
    if (engine.probe == null)
      throw new Error("IndexedDB read an uncached record outside a request");
    engine.probe.misses.push({ records: this, lower, upper, isReverse });
    if (!engine.probe.isSoft) throw cacheMiss;
  }

  private cachedPoint(range: KeyRange | undefined): RawRecord | undefined {
    if (
      this.isIndex ||
      range?.lower === undefined ||
      range.lower !== range.upper ||
      range.lowerOpen ||
      range.upperOpen
    )
      return undefined;
    return this.inner.get({ key: range.lower, value: undefined });
  }

  private *scan(
    range: KeyRange | undefined,
    isDescending: boolean,
  ): Generator<RawRecord> {
    if (engine.isLoose) return;
    this.touch();
    const found = this.cachedPoint(range);
    if (found != null) {
      yield found;
      return;
    }
    const [low, high] = this.bounds(range);
    if (compare(low, high) >= 0) return;
    const records =
      range == null
        ? this.inner.getAllRecords(isDescending)
        : this.inner.getRecords(range, isDescending);
    yield* isDescending
      ? this.descend(records, low, high)
      : this.ascend(records, low, high);
  }

  private *ascend(
    records: Iterable<RawRecord>,
    low: Uint8Array,
    high: Uint8Array,
  ): Generator<RawRecord> {
    const end = this.coverage.endAt(low);
    if (end == null) return this.miss(low, high, false);
    for (const record of records) {
      if (compare(this.rowOf(record), end) >= 0)
        return this.miss(end, high, false);
      yield record;
    }
    if (compare(end, high) < 0) this.miss(end, high, false);
  }

  private *descend(
    records: Iterable<RawRecord>,
    low: Uint8Array,
    high: Uint8Array,
  ): Generator<RawRecord> {
    const start = this.coverage.startBelow(high);
    if (start == null) return this.miss(low, high, true);
    for (const record of records) {
      if (compare(this.rowOf(record), start) < 0)
        return this.miss(low, start, true);
      yield record;
    }
    if (compare(low, start) < 0) this.miss(low, start, true);
  }

  private clear(): Array<RawRecord> {
    if (engine.isLoose) return [];
    this.inner = this.createTree();
    this.coverage.clear();
    this.coverage.add(this.prefix, successor(this.prefix));
    this.dirty.clear();
    this.isCleared = true;
    this.count = 0;
    this.bytes = 0;
    this.version++;
    return [];
  }

  private deleteByKeyAndValue(key: Key, value: Key): void {
    if (engine.isLoose) return;
    const row = this.rowOf({ key, value });
    const record = this.inner.get({ key, value });
    if (record != null && compare(this.rowOf(record), row) === 0)
      this.inner.delete(record);
    this.mark(row, null);
  }

  private mark(row: Uint8Array, record: RawRecord | null): void {
    this.dirty.set(fromCodeUnits(row), { row, record });
  }

  get isClean(): boolean {
    return !this.isCleared && this.dirty.size === 0;
  }

  span(key: Key): [Uint8Array, Uint8Array] {
    const row = this.keyRow(key);
    return [row, this.next(row)];
  }

  whole(): [Uint8Array, Uint8Array] {
    return [this.prefix, successor(this.prefix)];
  }

  find(key: Key): RawRecord | undefined {
    return this.inner.get({ key, value: undefined });
  }

  bounds(range?: KeyRange): [Uint8Array, Uint8Array] {
    const { lower, upper } = range ?? {};
    const low =
      lower === undefined
        ? this.prefix
        : range?.lowerOpen === true
          ? this.next(this.keyRow(lower))
          : this.keyRow(lower);
    const high =
      upper === undefined
        ? successor(this.prefix)
        : range?.upperOpen === true
          ? this.keyRow(upper)
          : this.next(this.keyRow(upper));
    return [low, high];
  }

  size(): number {
    return this.isIndex ? this.inner.size() : this.count;
  }

  get(record: RawRecord): RawRecord | undefined {
    return this.inner.get(record);
  }

  put(record: RawRecord, isNoOverwrite = false): RawRecord | undefined {
    if (engine.isLoose) return undefined;
    this.touch();
    if (!this.isIndex || this.isUnique) {
      const [lower, upper] = this.span(record.key);
      if (!this.coverage.covers(lower, upper)) {
        this.miss(lower, upper, false);
        throw cacheMiss;
      }
    }
    const existing = this.inner.put(record, isNoOverwrite);
    this.mark(this.rowOf(record), record);
    if (existing == null && !this.isIndex) this.count++;
    return existing;
  }

  delete(record: RawRecord): void {
    if (engine.isLoose) return;
    this.inner.delete(record);
    this.mark(this.rowOf(record), null);
    if (!this.isIndex) this.count--;
  }

  *getAllRecords(isDescending = false): Generator<RawRecord> {
    yield* this.scan(undefined, isDescending);
  }

  *getRecords(range: KeyRange, isDescending = false): Generator<RawRecord> {
    yield* this.scan(range, isDescending);
  }

  limitFor(miss: Miss, round: number): number | undefined {
    if (miss.limit === "all" || round >= 4) return undefined;
    if (miss.limit != null) return miss.limit;
    const from = miss.isReverse ? miss.upper : miss.lower;
    this.readahead =
      this.lastEnd != null && compare(this.lastEnd, from) === 0
        ? Math.min(this.readahead * 2, MAX_READAHEAD)
        : CHUNK;
    return Math.max(this.readahead, CHUNK * 4 ** round);
  }

  merge(
    entries: Array<Entry>,
    miss: Miss,
    version: number,
    limit: number | undefined,
  ): void {
    if (version !== this.version) return;
    for (const [row, bytes] of entries) {
      if (
        this.isCleared ||
        (this.dirty.size > 0 && this.dirty.has(fromCodeUnits(row)))
      )
        continue;
      const reader = new KeyReader(row);
      reader.offset = this.prefix.length;
      const key = reader.key();
      const record: RawRecord = {
        key,
        value: this.isIndex ? reader.key() : undefined,
      };
      if (this.inner.get(record) != null) continue;
      if (!this.isIndex) record.value = deserialize(bytes);
      this.rows.set(record, row);
      this.inner.put(record);
      this.bytes += row.byteLength + bytes.byteLength;
    }
    this.shared.caches.add(this);
    const last = entries.at(-1)?.[0];
    if (limit == null || last == null || entries.length < limit) {
      this.coverage.add(miss.lower, miss.upper);
      this.lastEnd = null;
    } else if (miss.isReverse) {
      this.coverage.add(last, miss.upper);
      this.lastEnd = last;
    } else {
      this.lastEnd = after(last);
      this.coverage.add(miss.lower, this.lastEnd);
    }
  }

  ops(out: Array<StoreOp>): void {
    if (this.isCleared) out.push(wholeRange(this.prefix));
    for (const { row, record } of this.dirty.values()) {
      if (record == null) {
        out.push({ type: "delete", key: row });
        continue;
      }
      const value = this.isIndex ? EMPTY : serialize(record.value);
      this.pending += row.byteLength + value.byteLength;
      out.push({ type: "put", key: row, value });
    }
  }

  settle(): void {
    this.dirty.clear();
    this.isCleared = false;
    this.committed = this.count;
    this.bytes += this.pending;
    this.pending = 0;
    this.version++;
    this.shared.caches.add(this);
  }

  drop(): void {
    this.inner = this.createTree();
    this.coverage.clear();
    this.dirty.clear();
    this.isCleared = false;
    this.count = this.committed;
    this.bytes = 0;
    this.pending = 0;
    this.lastEnd = null;
    this.version++;
    this.seed();
  }
}

function cache(
  records: RecordStore,
  owner: RawStore | RawIndex,
  prefix: Uint8Array<ArrayBuffer>,
  shared: Shared,
  isNew: boolean,
  count: number,
): CachedRecords {
  return new CachedRecords(records, owner, prefix, shared, isNew, count);
}

function cached(raw: RawStore | RawIndex): CachedRecords | null {
  const records = raw.records.records;
  return records instanceof CachedRecords ? records : null;
}

function withIndexes(store: RawStore): Array<CachedRecords> {
  const out: Array<CachedRecords> = [];
  for (const raw of [store, ...store.rawIndexes.values()]) {
    const records = cached(raw);
    if (records != null) out.push(records);
  }
  return out;
}

function keysOf(index: RawIndex, value: unknown): Array<Key> {
  const key = index.getIndexKey(value);
  if (key === undefined) return [];
  return index.multiEntry && Array.isArray(key) ? key : [key];
}

function prototypeOf(constructor: object): object {
  return Reflect.get(constructor, "prototype") as object;
}

function translateConstraints(found: Constructors): void {
  const store = prototypeOf(found.Store);
  if (translated.has(store)) return;
  translated.add(store);
  const index = prototypeOf(found.Index);
  const storeRecord = Reflect.get(store, "storeRecord") as (
    this: RawStore,
    ...args: Array<unknown>
  ) => unknown;
  const indexRecord = Reflect.get(index, "storeRecord") as (
    this: RawIndex,
    ...args: Array<unknown>
  ) => unknown;
  Object.defineProperty(store, "storeRecord", {
    configurable: true,
    writable: true,
    value(this: RawStore, ...args: Array<unknown>): unknown {
      try {
        return Reflect.apply(storeRecord, this, args);
      } catch (error) {
        const isExhausted = (this.keyGenerator?.num ?? 0) >= MAX_KEY;
        throw !isExhausted &&
          error instanceof Error &&
          error.name === "ConstraintError" &&
          !unique.has(error)
          ? idbError("keyExists")
          : error;
      }
    },
  });
  Object.defineProperty(index, "storeRecord", {
    configurable: true,
    writable: true,
    value(this: RawIndex, ...args: Array<unknown>): unknown {
      try {
        return Reflect.apply(indexRecord, this, args);
      } catch (error) {
        if (!(error instanceof Error) || error.name !== "ConstraintError")
          throw error;
        const failure = idbError("notUnique", "", this.name);
        unique.add(failure);
        throw failure;
      }
    },
  });
}

function hookBinds(prototype: object, names: Array<string>): void {
  for (const name of names) {
    const method = Reflect.get(prototype, name) as (
      ...args: Array<unknown>
    ) => unknown;
    if (Object.hasOwn(method, "bind")) continue;
    Object.defineProperty(method, "bind", {
      configurable: true,
      value: (target: unknown, ...args: Array<unknown>) => {
        const bound = (...rest: Array<unknown>): unknown =>
          Reflect.apply(method, target, [...args, ...rest]);
        calls.set(bound, { name, target, args });
        return bound;
      },
    });
  }
}

const held = new WeakSet<object>();

class Persistence {
  private readonly ids = new WeakMap<object, number>();
  private readonly databases = new WeakMap<RawDatabase, DatabaseState>();
  private readonly prefetched = new WeakSet<object>();
  private readonly shared: Shared = { tick: 0, caches: new Set() };
  private loading = 0;
  private classes: Constructors | null = null;
  private last: {
    transactions: Array<RawTransaction>;
    deadline: number;
  } | null = null;

  opened: Map<string, RawDatabase> | null = null;
  readonly store: LastStore;
  readonly constructors: Promise<Constructors>;
  readonly budget: number;

  constructor(
    store: HostDataStore,
    constructors: Promise<Constructors>,
    budget: number,
  ) {
    this.store = new LastStore(store);
    this.budget = budget;
    this.constructors = this.install(constructors);
  }

  private async install(
    constructors: Promise<Constructors>,
  ): Promise<Constructors> {
    const found = await constructors;
    this.classes = found;
    const reads = [
      "getValue",
      "getKey",
      "getAllValues",
      "getAllKeys",
      "getAllRecords",
    ];
    translateConstraints(found);
    hookBinds(prototypeOf(found.Store), [...WRITES, ...reads]);
    hookBinds(prototypeOf(found.Index), reads);
    return found;
  }

  private scope(transaction: RawTransaction): Array<RawStore> {
    const database = transaction.db._rawDatabase;
    const stores: Array<RawStore> = [];
    for (const [name, store] of database.rawObjectStores)
      if (transaction.mode === "versionchange" || transaction._scope.has(name))
        stores.push(store);
    return stores;
  }

  private attach(
    database: RawDatabase,
    raw: RawStore | RawIndex,
    id: number,
    isNew: boolean,
    count = 0,
  ): void {
    this.ids.set(raw, id);
    cache(
      raw.records,
      raw,
      dataPrefix(database.name, id),
      this.shared,
      isNew,
      count,
    );
  }

  private describe(
    database: RawDatabase,
    state: DatabaseState,
    ops: Array<StoreOp>,
  ): Set<number> {
    const { name } = database;
    const live = new Set<number>();
    if (state.isNew)
      ops.push(wholeRange(dataPrefix(name)), wholeRange(statePrefix(name)));
    const stores: Array<StoredStore> = [];
    for (const store of database.rawObjectStores.values()) {
      const id = this.track(database, store);
      live.add(id);
      const indexes = Array.from(store.rawIndexes.values(), (index) => {
        const indexId = this.track(database, index);
        live.add(indexId);
        return {
          id: indexId,
          name: index.name,
          keyPath: index.keyPath,
          multiEntry: index.multiEntry,
          unique: index.unique,
        };
      });
      stores.push({
        id,
        name: store.name,
        keyPath: store.keyPath,
        autoIncrement: store.autoIncrement,
        indexes,
      });
    }
    for (const id of state.persisted)
      if (!live.has(id))
        ops.push(wholeRange(dataPrefix(name, id)), {
          type: "delete",
          key: statePrefix(name, id),
        });
    const schema: Schema = {
      version: database.version,
      next: state.next,
      stores,
    };
    ops.push({
      type: "put",
      key: metaKey(name),
      value: encoder.encode(JSON.stringify(schema)),
    });
    return live;
  }

  private changes(
    transaction: RawTransaction,
    ops: Array<StoreOp>,
  ): Array<CachedRecords> {
    const database = transaction.db._rawDatabase;
    const touched: Array<CachedRecords> = [];
    for (const store of this.scope(transaction)) {
      const records = cached(store);
      let isChanged = transaction.mode === "versionchange";
      for (const each of withIndexes(store)) {
        if (each.isClean) continue;
        isChanged = true;
        each.ops(ops);
        touched.push(each);
      }
      if (!isChanged || records == null) continue;
      const stored: StoreState = {
        count: records.count,
        current: store.keyGenerator?.num ?? 0,
      };
      ops.push({
        type: "put",
        key: statePrefix(database.name, this.track(database, store)),
        value: encoder.encode(JSON.stringify(stored)),
      });
    }
    return touched;
  }

  private async resolve(
    transaction: RawTransaction,
    entry: QueuedRequest,
    first: Array<Miss>,
  ): Promise<void> {
    let misses = first;
    for (let round = 0; misses.length > 0; round++) {
      await this.fetch(misses, round);
      if (
        transaction._state === "finished" ||
        entry.request.readyState === "done"
      )
        return;
      misses = this.attempt(transaction, entry);
    }
  }

  private async fetch(misses: Array<Miss>, round: number): Promise<void> {
    const groups = new Map<
      string,
      { limit: number | undefined; isReverse: boolean; misses: Array<Miss> }
    >();
    for (const miss of misses) {
      const limit = miss.records.limitFor(miss, round);
      const key = `${limit ?? "all"} ${miss.isReverse}`;
      const group = groups.get(key) ?? {
        limit,
        isReverse: miss.isReverse,
        misses: [],
      };
      group.misses.push(miss);
      groups.set(key, group);
    }
    this.loading++;
    try {
      await Promise.all(
        Array.from(groups.values(), async ({ limit, isReverse, misses }) => {
          const versions = misses.map(({ records }) => records.version);
          const results = await this.store.readRanges(
            misses.map(({ lower, upper }) => [lower, upper]),
            { limit, isReverse },
          );
          for (const [index, miss] of misses.entries())
            miss.records.merge(
              results[index] ?? [],
              miss,
              versions[index] ?? -1,
              limit,
            );
        }),
      );
    } finally {
      this.loading--;
    }
  }

  private evict(): void {
    if (this.loading > 0) return;
    let total = 0;
    for (const records of this.shared.caches) total += records.bytes;
    if (total <= this.budget) return;
    const candidates = [...this.shared.caches].toSorted(
      (a, b) => a.used - b.used,
    );
    for (const records of candidates) {
      if (total <= this.budget) break;
      if (!records.isClean) continue;
      total -= records.bytes;
      records.drop();
      this.shared.caches.delete(records);
    }
  }

  private attempt(
    transaction: RawTransaction,
    entry: QueuedRequest,
  ): Array<Miss> {
    if (entry.request.source == null) {
      const store = initializers.get(entry.operation);
      const records = store == null ? null : cached(store);
      if (records != null) {
        const [lower, upper] = records.whole();
        if (!records.coverage.covers(lower, upper))
          return [{ records, lower, upper, isReverse: false, limit: "all" }];
      }
      prepared.add(entry);
      return [];
    }
    const call = calls.get(entry.operation);
    const misses: Array<Miss> = [];
    if (call?.name === "storeRecord") this.precheck(call, misses);
    this.prefetch(transaction, entry, misses);
    return misses.length > 0 ? misses : this.run(transaction, entry, call);
  }

  private keyOf(
    store: RawStore,
    record: { key: Key | undefined; value: unknown },
  ): Key | undefined {
    if (record.key !== undefined || store.keyPath == null) return record.key;
    if (this.classes == null) return undefined;
    const { getIndexKey } = prototypeOf(this.classes.Index) as RawIndex;
    return getIndexKey.call(
      { keyPath: store.keyPath, multiEntry: false },
      record.value,
    );
  }

  private need(
    records: CachedRecords | null,
    key: Key,
    misses: Array<Miss>,
  ): void {
    if (records == null) return;
    const [lower, upper] = records.span(key);
    if (!records.coverage.covers(lower, upper))
      misses.push({ records, lower, upper, isReverse: false });
  }

  private needUnique(
    store: RawStore,
    value: unknown,
    misses: Array<Miss>,
  ): void {
    for (const index of store.rawIndexes.values())
      if (index.unique && index.initialized)
        for (const key of keysOf(index, value))
          this.need(cached(index), key, misses);
  }

  private precheck(call: Call, misses: Array<Miss>): void {
    const store = call.target as RawStore;
    const records = cached(store);
    const record = call.args[0] as RawRecord;
    const key = this.keyOf(store, record);
    if (records == null || key === undefined) return;
    const [lower, upper] = records.span(key);
    if (!records.coverage.covers(lower, upper)) return;
    const existing = records.find(key);
    if (existing != null) this.needUnique(store, existing.value, misses);
  }

  private prefetch(
    transaction: RawTransaction,
    entry: QueuedRequest,
    misses: Array<Miss>,
  ): void {
    if (this.prefetched.has(entry)) return;
    const queue = transaction._requests;
    let taken = 0;
    for (
      let index = queue.indexOf(entry);
      index < queue.length && taken < PREFETCH;
      index++
    ) {
      const next = queue.at(index);
      if (next == null || this.prefetched.has(next)) break;
      this.prefetched.add(next);
      taken++;
      const call = calls.get(next.operation);
      if (call == null || call.name === "clear") continue;
      const owner = call.target as RawStore | RawIndex;
      const target = call.args[0];
      if (call.name === "storeRecord") {
        const store = owner as RawStore;
        const record = target as RawRecord;
        const key = this.keyOf(store, record);
        if (key !== undefined) this.need(cached(store), key, misses);
        this.needUnique(store, record.value, misses);
      } else if (call.name.startsWith("getAll"))
        this.needRange(owner, call.args, misses);
      else if (target !== undefined && !(target instanceof IDBKeyRange))
        this.need(cached(owner), target as Key, misses);
    }
  }

  private needRange(
    owner: RawStore | RawIndex,
    [range, count, direction]: Array<unknown>,
    misses: Array<Miss>,
  ): void {
    const records = cached(owner);
    const order = direction ?? "next";
    if (records == null || (order !== "next" && order !== "prev")) return;
    const [lower, upper] = records.bounds(range as KeyRange | undefined);
    if (records.coverage.covers(lower, upper)) return;
    misses.push({
      records,
      lower,
      upper,
      isReverse: order === "prev",
      limit: typeof count === "number" && count > 0 ? count : "all",
    });
  }

  private run(
    transaction: RawTransaction,
    entry: QueuedRequest,
    call: Call | undefined,
  ): Array<Miss> {
    const context: Probe = {
      isSoft: call == null || !WRITES.has(call.name),
      misses: [],
      cursors: new Map(),
    };
    const length = transaction._rollbackLog.length;
    const operation = entry.operation;
    engine.probe = context;
    try {
      const value = operation();
      entry.operation = () => value;
    } catch (error) {
      entry.operation = () => {
        throw error;
      };
    } finally {
      engine.probe = null;
    }
    if (context.misses.length === 0) {
      prepared.add(entry);
      return [];
    }
    entry.operation = operation;
    for (const undo of transaction._rollbackLog.splice(length).toReversed())
      undo();
    for (const [cursor, fields] of context.cursors) {
      for (const [index, field] of CURSOR_FIELDS.entries())
        Reflect.set(cursor, field, fields[index]);
      if (fields.length > CURSOR_FIELDS.length)
        Reflect.set(cursor, "_value", fields.at(-1));
    }
    return context.misses;
  }

  private restore(
    name: string,
    meta: Uint8Array,
    rows: Array<Entry>,
    { Database, Store, Index }: Constructors,
  ): RawDatabase {
    const schema = JSON.parse(decoder.decode(meta)) as Schema;
    const prefix = statePrefix(name);
    const states = new Map<number, StoreState>();
    for (const [row, value] of rows) {
      const reader = new KeyReader(row);
      reader.offset = prefix.length;
      states.set(reader.u32(), JSON.parse(decoder.decode(value)) as StoreState);
    }
    const database = new Database(name, schema.version);
    const persisted = new Set<number>();
    for (const description of schema.stores) {
      const store = new Store(
        database,
        description.name,
        description.keyPath,
        description.autoIncrement,
      );
      const stored = states.get(description.id);
      if (stored == null) throw new Error("an object store has no state");
      if (store.keyGenerator != null) store.keyGenerator.num = stored.current;
      this.attach(database, store, description.id, false, stored.count);
      persisted.add(description.id);
      for (const index of description.indexes) {
        const raw = new Index(
          store,
          index.name,
          index.keyPath,
          index.multiEntry,
          index.unique,
        );
        raw.initialized = true;
        store.rawIndexes.set(index.name, raw);
        this.attach(database, raw, index.id, false);
        persisted.add(index.id);
      }
      database.rawObjectStores.set(description.name, store);
    }
    this.databases.set(database, {
      next: schema.next,
      persisted,
      isNew: false,
    });
    return database;
  }

  private running(): Array<RawTransaction> {
    return Array.from(this.opened?.values() ?? [], ({ transactions }) =>
      transactions.filter(({ _state }) => _state !== "finished"),
    ).flat();
  }

  private beginLast(): boolean {
    const transactions = this.running().filter(
      ({ mode }) => mode !== "readonly",
    );
    if (transactions.length === 0) return false;
    this.last = { transactions, deadline: performance.now() + LAST_MS };
    for (const transaction of transactions)
      if (held.has(transaction)) transaction._abort(null);
    this.store.finish();
    return true;
  }

  owns(database: RawDatabase): boolean {
    return this.databases.has(database);
  }

  adopt(database: RawDatabase): void {
    this.databases.set(database, {
      next: 1,
      persisted: new Set(),
      isNew: true,
    });
  }

  track(database: RawDatabase, raw: RawStore | RawIndex): number {
    const known = this.ids.get(raw);
    if (known != null) return known;
    const state = this.databases.get(database);
    if (state == null) return 0;
    const id = state.next++;
    this.attach(database, raw, id, true);
    return id;
  }

  hasChanges(transaction: RawTransaction): boolean {
    if (transaction.mode === "versionchange") return true;
    for (const store of this.scope(transaction))
      for (const records of withIndexes(store))
        if (!records.isClean) return true;
    return false;
  }

  reset(transaction: RawTransaction): void {
    if (transaction.mode === "readonly") return;
    for (const store of this.scope(transaction))
      for (const records of withIndexes(store)) records.drop();
  }

  async commit(transaction: RawTransaction): Promise<void> {
    const database = transaction.db._rawDatabase;
    const state = this.databases.get(database);
    if (state == null) return;
    const ops: Array<StoreOp> = [];
    const live =
      transaction.mode === "versionchange"
        ? this.describe(database, state, ops)
        : null;
    const touched = this.changes(transaction, ops);
    await this.store.write(ops, {
      isStrict:
        transaction.durability === "strict" ||
        transaction.mode === "versionchange",
    });
    for (const records of touched) records.settle();
    if (live == null) return;
    state.persisted = live;
    state.isNew = false;
  }

  finishWrites(): boolean {
    if (this.last == null) return this.beginLast();
    const { transactions, deadline } = this.last;
    if (transactions.every(({ _state }) => _state === "finished")) return false;
    if (performance.now() > deadline)
      for (const transaction of this.running())
        if (transaction._state !== "committing") transaction._abort(null);
    try {
      return runTask();
    } catch (error) {
      reportEach(error);
      return true;
    }
  }

  async remove(name: string): Promise<void> {
    await this.store.write([
      { type: "delete", key: metaKey(name) },
      wholeRange(dataPrefix(name)),
      wholeRange(statePrefix(name)),
    ]);
  }

  async list(): Promise<Map<string, number>> {
    const prefix = Uint8Array.of(META);
    const entries = await this.store.read(prefix, successor(prefix));
    const out = new Map<string, number>();
    for (const [key, value] of entries) {
      const reader = new KeyReader(key);
      reader.byte();
      try {
        const schema = JSON.parse(decoder.decode(value)) as Schema;
        out.set(reader.string(), schema.version);
      } catch {}
    }
    return out;
  }

  async load(name: string): Promise<RawDatabase | null> {
    const key = metaKey(name);
    const [meta] = await this.store.read(key, successor(key));
    if (meta == null) return null;
    const prefix = statePrefix(name);
    const rows = await this.store.read(prefix, successor(prefix));
    const classes = await this.constructors;
    try {
      return this.restore(name, meta[1], rows, classes);
    } catch (error) {
      throw new UnreadableDatabase(name, { cause: error });
    }
  }

  prepare(
    transaction: RawTransaction,
    entry: QueuedRequest,
  ): Promise<void> | null {
    if (prepared.has(entry)) return null;
    this.evict();
    const misses = this.attempt(transaction, entry);
    return misses.length === 0
      ? null
      : this.resolve(transaction, entry, misses);
  }
}

const owners = new WeakMap<RawDatabase, Persistence>();
const factories = new WeakMap<object, Persistence>();
const committing = new WeakSet<object>();
const parked = new WeakSet<object>();

export function schemaOf(connection: object): DatabaseSchema {
  const { _rawDatabase: database, version } = connection as RawConnection;
  return {
    name: database.name,
    version,
    stores: Array.from(database.rawObjectStores.values(), (store) => ({
      name: store.name,
      keyPath: store.keyPath,
      autoIncrement: store.autoIncrement,
      indexes: Array.from(store.rawIndexes.values(), (index) => ({
        name: index.name,
        keyPath: index.keyPath,
        unique: index.unique,
        multiEntry: index.multiEntry,
      })),
    })),
  };
}

export function hold(transaction: object): void {
  held.add(transaction);
}

export function activate(transaction: object): void {
  const raw = transaction as RawTransaction;
  if (raw._state === "inactive") raw._state = "active";
}

export function wake(transaction: object): void {
  if (!parked.delete(transaction)) return;
  queueTask(() => {
    (transaction as RawTransaction)._start();
  });
}

export function release(transaction: object): void {
  held.delete(transaction);
  wake(transaction);
}

function method(prototype: object, name: string): unknown {
  return Reflect.get(prototype, name);
}

const start = method(IDBTransaction.prototype, "_start") as (
  this: RawTransaction,
) => void;
const abort = method(IDBTransaction.prototype, "_abort") as (
  this: RawTransaction,
  name: string | null,
) => void;
const iterate = method(IDBCursor.prototype, "_iterate") as (
  this: object,
  ...args: Array<unknown>
) => unknown;
const createObjectStore = method(
  IDBDatabase.prototype,
  "createObjectStore",
) as (
  this: RawConnection,
  ...args: Array<unknown>
) => { _rawObjectStore: RawStore };
const createIndex = method(IDBObjectStore.prototype, "createIndex") as (
  this: RawObjectStore,
  ...args: Array<unknown>
) => { _rawIndex: RawIndex };
const databases = method(IDBFactory.prototype, "databases") as (
  this: RawFactory,
) => Promise<Array<{ name: string; version: number }>>;

function forceClose(transaction: RawTransaction): void {
  const database = transaction.db._rawDatabase;
  const opened = owners.get(database)?.opened;
  if (opened?.get(database.name) === database) opened.delete(database.name);
  let last = transaction;
  for (const other of database.transactions) {
    if (other._state === "finished") continue;
    other._abort("AbortError");
    last = other;
  }
  for (const connection of database.connections) {
    if (connection._closePending) continue;
    connection._closePending = true;
    if (!connection._runningVersionchangeTransaction)
      last.addEventListener("abort", () => {
        setTimeout(() => {
          Reflect.apply(forceCloseDatabase, undefined, [connection]);
        }, 0);
      });
  }
}

function reportEach(failure: unknown): void {
  const errors: Array<unknown> =
    failure instanceof AggregateError ? failure.errors : [failure];
  for (const error of errors) report(error);
}

function waitingIn(transaction: RawTransaction): QueuedRequest | null {
  const queue = transaction._requests;
  for (let index = 0; index < queue.length; index++) {
    const entry = queue.at(index);
    if (entry != null && entry.request.readyState !== "done") return entry;
  }
  return null;
}

async function finish(
  persistence: Persistence,
  transaction: RawTransaction,
): Promise<void> {
  try {
    await persistence.commit(transaction);
  } catch (error) {
    if (transaction._state === "finished") return;
    if (error instanceof Error && error.name === "QuotaExceededError") {
      transaction._abort("QuotaExceededError");
      return;
    }
    transaction._abort("UnknownError");
    forceClose(transaction);
    return;
  }
  if (transaction._state === "finished") return;
  try {
    start.call(transaction);
  } catch (error) {
    reportEach(error);
  }
}

async function resume(
  transaction: RawTransaction,
  pending: Promise<void>,
): Promise<void> {
  try {
    await pending;
  } catch {
    if (transaction._state !== "finished") transaction._abort("UnknownError");
    return;
  }
  transaction._start();
}

Object.assign(IDBTransaction.prototype, {
  _start(this: RawTransaction): void {
    if (
      held.has(this) &&
      this._state !== "finished" &&
      waitingIn(this) == null
    ) {
      this._started = true;
      parked.add(this);
      return;
    }
    const persistence = owners.get(this.db._rawDatabase);
    if (persistence != null && this._state !== "finished") {
      const entry = waitingIn(this);
      if (entry != null) {
        this._started = true;
        const pending = persistence.prepare(this, entry);
        if (pending == null) start.call(this);
        else void resume(this, pending);
        return;
      }
    }
    if (
      persistence == null ||
      this.mode === "readonly" ||
      this._state === "finished" ||
      committing.has(this) ||
      !persistence.hasChanges(this)
    ) {
      start.call(this);
      return;
    }
    committing.add(this);
    this._state = "committing";
    void finish(persistence, this);
  },
  _abort(this: RawTransaction, name: string | null): void {
    const persistence = owners.get(this.db._rawDatabase);
    engine.isLoose = persistence != null && this.mode !== "readonly";
    try {
      abort.call(this, name);
    } finally {
      engine.isLoose = false;
    }
    const failure = failures.get(this);
    if (failure?.name === name && this.error?.message === "")
      this._error = failure;
    if (this._started || this.mode === "versionchange")
      persistence?.reset(this);
  },
});

Object.assign(IDBCursor.prototype, {
  _iterate(this: object, ...args: Array<unknown>): unknown {
    if (engine.probe != null && !engine.probe.cursors.has(this)) {
      const fields = CURSOR_FIELDS.map((field): unknown =>
        Reflect.get(this, field),
      );
      if (Object.hasOwn(this, "_value"))
        fields.push(Reflect.get(this, "_value"));
      engine.probe.cursors.set(this, fields);
    }
    return Reflect.apply(iterate, this, args);
  },
});

Object.assign(IDBDatabase.prototype, {
  createObjectStore(this: RawConnection, ...args: Array<unknown>) {
    const store = createObjectStore.apply(this, args);
    owners
      .get(this._rawDatabase)
      ?.track(this._rawDatabase, store._rawObjectStore);
    return store;
  },
});

Object.assign(IDBObjectStore.prototype, {
  createIndex(this: RawObjectStore, ...args: Array<unknown>) {
    const index = createIndex.apply(this, args);
    const store = this._rawObjectStore;
    const persistence = owners.get(store.rawDatabase);
    if (persistence == null) return index;
    persistence.track(store.rawDatabase, index._rawIndex);
    const entry = this.transaction._requests.at(-1);
    if (entry != null) initializers.set(entry.operation, store);
    return index;
  },
});

Object.assign(IDBFactory.prototype, {
  async databases(
    this: RawFactory,
  ): Promise<Array<{ name: string; version: number }>> {
    const persistence = factories.get(this);
    const memory = await databases.call(this);
    if (persistence == null) return memory;
    let listed: Map<string, number>;
    try {
      listed = await persistence.list();
    } catch (error) {
      if (isNewerFormat(error)) throw error;
      throw idbError("openFailed", "", "databases()");
    }
    for (const { name, version } of memory) listed.set(name, version);
    for (const [name, database] of this._databases)
      if (database.version === 0) listed.delete(name);
    return Array.from(listed, ([name, version]) => ({ name, version }));
  },
});

translateErrors();

for (const type of [
  IDBCursor,
  IDBCursorWithValue,
  IDBDatabase,
  IDBFactory,
  IDBIndex,
  IDBKeyRange,
  IDBObjectStore,
  IDBOpenDBRequest,
  IDBRecord as { prototype: object },
  IDBRequest,
  IDBTransaction,
  IDBVersionChangeEvent,
]) {
  for (const [target, skipped] of [
    [type, ["length", "name", "prototype"]],
    [type.prototype, ["constructor"]],
  ] satisfies Array<[object, Array<string>]>)
    for (const key of Object.getOwnPropertyNames(target)) {
      const descriptor = Object.getOwnPropertyDescriptor(target, key);
      if (
        descriptor?.configurable === true &&
        !key.startsWith("_") &&
        !skipped.includes(key)
      )
        Object.defineProperty(target, key, { ...descriptor, enumerable: true });
    }
  Object.defineProperty(type.prototype, Symbol.toStringTag, {
    configurable: true,
    value: String(Reflect.get(type.prototype, Symbol.toStringTag)),
  });
}

async function capture(): Promise<Constructors> {
  const request = new IDBFactory().open("capture", 1);
  const found = await new Promise<Constructors>((resolve, reject) => {
    request.addEventListener("upgradeneeded", () => {
      const connection = request.result;
      connection.createObjectStore("store").createIndex("index", "key");
      const database = Reflect.get(connection, "_rawDatabase") as RawDatabase;
      const store = database.rawObjectStores.get("store");
      const index = store?.rawIndexes.get("index");
      if (store == null || index == null) {
        reject(new Error("fake-indexeddb changed its internals"));
        return;
      }
      resolve({
        Database: database.constructor as Constructors["Database"],
        Store: store.constructor as Constructors["Store"],
        Index: index.constructor as Constructors["Index"],
      });
    });
    request.addEventListener("error", () => {
      reject(request.error ?? new Error("capture failed"));
    });
  });
  request.addEventListener("success", () => {
    request.result.close();
  });
  return found;
}

class Databases extends Map<string, RawDatabase> {
  private readonly persistence: Persistence;

  constructor(persistence: Persistence) {
    super();
    this.persistence = persistence;
    persistence.opened = this;
  }

  override set(name: string, database: RawDatabase): this {
    if (!this.persistence.owns(database)) {
      this.persistence.adopt(database);
      owners.set(database, this.persistence);
    }
    return super.set(name, database);
  }

  async load(name: string, kind: "deleteDatabase" | "open"): Promise<void> {
    if (this.has(name)) return;
    let database: RawDatabase | null;
    try {
      database = await this.persistence.load(name);
    } catch (error) {
      if (kind === "deleteDatabase" && error instanceof UnreadableDatabase)
        return this.remove(name);
      if (isNewerFormat(error)) throw error;
      throw idbError("openFailed", "", kind);
    }
    if (database == null) return;
    owners.set(database, this.persistence);
    super.set(name, database);
  }

  async remove(name: string): Promise<void> {
    try {
      await this.persistence.remove(name);
    } catch {
      throw idbError("deleteFailed");
    }
    this.delete(name);
  }
}

export type IndexedDBGlobals = {
  indexedDB: IDBFactory;
  IDBCursor: typeof IDBCursor;
  IDBCursorWithValue: typeof IDBCursorWithValue;
  IDBDatabase: typeof IDBDatabase;
  IDBFactory: typeof IDBFactory;
  IDBIndex: typeof IDBIndex;
  IDBKeyRange: typeof IDBKeyRange;
  IDBObjectStore: typeof IDBObjectStore;
  IDBOpenDBRequest: typeof IDBOpenDBRequest;
  IDBRecord: unknown;
  IDBRequest: typeof IDBRequest;
  IDBTransaction: typeof IDBTransaction;
  IDBVersionChangeEvent: typeof IDBVersionChangeEvent;
};

for (const [type, name] of [
  [IDBDatabase, "objectStoreNames"],
  [IDBTransaction, "objectStoreNames"],
  [IDBObjectStore, "indexNames"],
] as const) {
  const descriptor = Object.getOwnPropertyDescriptor(type.prototype, name);
  Object.defineProperty(type.prototype, name, {
    ...descriptor,
    get(this: object) {
      return domStringList(Reflect.get(this, `_${name}`) as Iterable<string>);
    },
  });
}

export function createIndexedDB(
  store: HostDataStore,
  cacheSize = CACHE_SIZE,
): IndexedDBGlobals {
  const persistence = new Persistence(store, capture(), cacheSize);
  const indexedDB = new IDBFactory();
  Reflect.set(indexedDB, "_databases", new Databases(persistence));
  factories.set(indexedDB, persistence);
  const host = nativeHost();
  if (host != null) host.finishWrites = () => persistence.finishWrites();
  return {
    indexedDB,
    IDBCursor,
    IDBCursorWithValue,
    IDBDatabase,
    IDBFactory,
    IDBIndex,
    IDBKeyRange,
    IDBObjectStore,
    IDBOpenDBRequest,
    IDBRecord,
    IDBRequest,
    IDBTransaction,
    IDBVersionChangeEvent,
  };
}
