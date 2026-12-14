import FDBKeyRange from "#vendor/fake-indexeddb/FDBKeyRange.js";
import type { Estimate } from "./data-store.ts";
import type { IDBErrorCode } from "./idb-errors.ts";
import type {
  DatabaseSchema,
  IndexSchema,
  ObjectStoreSchema,
} from "./indexeddb.ts";
import type { Worker } from "./messaging.ts";
import { fromWire, toWire } from "./caches.ts";
import {
  dispatch,
  DOMException,
  Event,
  EVENT_PARENT,
  EventTarget,
  listenerFailures,
  withEventHandlers,
} from "./events.ts";
import { Request, Response } from "./fetch.ts";
import {
  canInjectKey,
  checkDurability,
  compareKeys,
  DIRECTIONS,
  enforceRange,
  evaluateKeyPath,
  executing,
  guardKeyRange,
  idbError,
  isKey,
  MAX_UNSIGNED_LONG,
  missingArguments,
  reading,
  setting,
} from "./idb-errors.ts";
import { idl, slotted } from "./idl.ts";
import {
  logError,
  post,
  serveStorage,
  STORAGE,
  workerStorage,
} from "./messaging.ts";
import { settings } from "./worker-host.ts";

type Handler = ((event: Event) => unknown) | null;
type Mode = "readonly" | "readwrite" | "versionchange";
type Receiver = (type: string, rest: Array<unknown>) => void;
type KeyPath = string | Array<string> | null;
type Waiting = {
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
};
type Route = { worker: Worker; client: number };
type RequestInfo = Request | string | URL;

const TOKEN = Symbol("IndexedDB");
const IDENTIFIER = /^[$A-Z_][\w$]*$/i;
const MODES = new Set(["readonly", "readwrite", "versionchange"]);
const client = { next: 1, route: 1 };
const receivers = new Map<number, Receiver>();
const replies = new Map<number, Waiting>();
const routes = new Map<number, Route>();
const routed = new WeakMap<object, Map<number, number>>();
const cursorObjects = new Map<number, object>();
const requests = new WeakMap<object, RequestCore>();
const databases = new WeakMap<object, DatabaseCore>();
const connections = new Map<number, IDBDatabase>();
const transactions = new WeakMap<object, TransactionCore>();
const stores = new WeakMap<object, StoreCore>();
const indexes = new WeakMap<object, IndexCore>();
const cursors = new WeakMap<object, CursorCore>();
const cacheNames = new WeakMap<object, string>();

guardKeyRange(FDBKeyRange);

function send(message: Array<unknown>, to = 0): void {
  if (settings.service?.local != null)
    throw new DOMException(
      "Storage is not available in a notification service extension.",
      "UnknownError",
    );
  post(settings.port, STORAGE, [to, ...message], "");
}

function allocate(): number {
  client.next += 1;
  return client.next - 1;
}

async function ask(message: (id: number) => Array<unknown>): Promise<unknown> {
  const id = allocate();
  return new Promise((resolve, reject) => {
    replies.set(id, { resolve, reject });
    try {
      send(message(id));
    } catch (error) {
      replies.delete(id);
      reject(error);
    }
  });
}

function illegal(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

function coreOf<T>(cores: WeakMap<object, T>, target: object): T {
  const core = cores.get(target);
  if (core == null) throw new TypeError("Illegal invocation");
  return core;
}

function didThrow(target: EventTarget, event: Event): boolean {
  const before = listenerFailures.count;
  dispatch(target, event);
  return listenerFailures.count !== before;
}

function stringList(names: Iterable<string>): Array<string> {
  const list = [...names].toSorted((first, second) =>
    first < second ? -1 : Number(first > second),
  );
  Object.defineProperties(list, {
    contains: { value: (name: string) => list.includes(name) },
    item: { value: (index: number) => list[index] ?? null },
  });
  return list;
}

function toKey(value: unknown, context: string): unknown {
  if (!isKey(FDBKeyRange, value)) throw idbError("invalidKey", context);
  return FDBKeyRange.only(value).lower;
}

function checkKeyPath(
  keyPath: string | Array<string>,
  value: unknown,
  isAutoIncrement: boolean,
  context: string,
): void {
  const found = evaluateKeyPath(keyPath, value);
  if (found.isFound) {
    if (!isKey(FDBKeyRange, found.key))
      throw idbError("keyPathInvalid", context);
    return;
  }
  if (!isAutoIncrement) throw idbError("keyPathNoValue", context);
  if (typeof keyPath === "string" && !canInjectKey(keyPath, value))
    throw idbError("keyInject", context);
}

function requireArguments(
  args: { length: number },
  required: number,
  context: string,
): void {
  if (args.length < required)
    throw missingArguments(context, required, args.length);
}

function withContext(context: string, run: () => IDBRequest): IDBRequest {
  try {
    return run();
  } catch (error) {
    if (error instanceof Error && error.name === "DataCloneError")
      throw new DOMException(`${context}${error.message}`, error.name);
    throw error;
  }
}

function toQuery(value: unknown, context: string, isRequired = false): unknown {
  if (value instanceof FDBKeyRange)
    return {
      range: [value.lower, value.upper, value.lowerOpen, value.upperOpen],
    };
  if (value != null) return toKey(value, context);
  if (isRequired) throw idbError("noKey", context);
  return undefined;
}

function isOptions(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isValidKeyPath(keyPath: unknown): boolean {
  if (Array.isArray(keyPath))
    return (
      keyPath.length > 0 &&
      keyPath.every((path) => typeof path === "string" && isValidKeyPath(path))
    );
  return (
    typeof keyPath === "string" &&
    (keyPath === "" ||
      keyPath.split(".").every((part) => IDENTIFIER.test(part)))
  );
}

function checkDirection(direction: unknown, context: string): string {
  const value = String(direction ?? "next");
  if (!DIRECTIONS.has(value))
    throw idbError("enumValue", context, value, "IDBCursorDirection");
  return value;
}

const versions = slotted<{ oldVersion: number; newVersion: number | null }>();

class IDBVersionChangeEvent extends Event {
  constructor(
    type: string,
    init: { oldVersion?: number; newVersion?: number | null } = {},
  ) {
    if (arguments.length === 0)
      throw missingArguments(
        "Failed to construct 'IDBVersionChangeEvent': ",
        1,
        0,
      );
    super(type);
    versions.slots.set(this, {
      oldVersion: init.oldVersion ?? 0,
      newVersion: init.newVersion ?? null,
    });
  }

  get oldVersion(): number {
    return versions.slot(this).oldVersion;
  }

  get newVersion(): number | null {
    return versions.slot(this).newVersion;
  }
}

class TransactionCore {
  state: "active" | "inactive" | "committing" | "finished" = "active";
  isAborting = false;
  pending = 0;
  generation = 0;
  error: DOMException | null = null;
  readonly stores = new Map<string, IDBObjectStore>();
  readonly handles: Array<number> = [];
  readonly handle: number;
  readonly target: IDBTransaction;
  readonly database: DatabaseCore;
  readonly scope: Array<string>;
  readonly db: IDBDatabase;
  readonly mode: Mode;
  readonly durability: string;

  constructor(
    handle: number,
    target: IDBTransaction,
    database: DatabaseCore,
    scope: Array<string>,
    {
      db,
      mode,
      durability,
    }: { db: IDBDatabase; mode: Mode; durability: string },
  ) {
    this.handle = handle;
    this.target = target;
    this.database = database;
    this.scope = scope;
    this.db = db;
    this.mode = mode;
    this.durability = durability;
    this.activate();
  }

  get isActive(): boolean {
    return this.state === "active" && !this.isAborting;
  }

  get isFinished(): boolean {
    return this.state === "finished";
  }

  get isEnded(): boolean {
    return this.isFinished || this.state === "committing" || this.isAborting;
  }

  activate(): void {
    if (this.state === "finished" || this.state === "committing") return;
    this.state = "active";
    this.generation += 1;
    const generation = this.generation;
    setTimeout(() => {
      if (generation !== this.generation || this.state !== "active") return;
      this.state = "inactive";
      this.settle();
    }, 0);
  }

  settle(): void {
    if (this.state !== "inactive" || this.pending > 0 || this.isAborting)
      return;
    this.state = "committing";
    send(["release", this.handle]);
  }

  abort(name: string | null): void {
    if (this.isAborting || this.state === "finished") return;
    this.isAborting = true;
    send(["abort", this.handle, name]);
  }

  finish(error: DOMException | null): void {
    this.state = "finished";
    this.error = error;
    for (const handle of this.handles) {
      receivers.delete(handle);
      cursorObjects.delete(handle);
    }
    receivers.delete(this.handle);
  }

  track(handle: number, receiver: Receiver): void {
    this.handles.push(handle);
    receivers.set(handle, receiver);
  }

  check(
    context: string,
    isWrite: boolean,
    readOnly: IDBErrorCode = "readOnly",
  ): void {
    if (!this.isActive)
      throw idbError(this.isEnded ? "inactiveFinished" : "inactive", context);
    if (isWrite && this.mode === "readonly") throw idbError(readOnly, context);
  }
}

class RequestCore {
  result: unknown = undefined;
  error: DOMException | null = null;
  isDone = false;
  transaction: IDBTransaction | null;
  readonly source: unknown;

  constructor(source: unknown, transaction: IDBTransaction | null) {
    this.source = source;
    this.transaction = transaction;
  }
}

class IDBRequest extends EventTarget {
  declare onsuccess: Handler;
  declare onerror: Handler;

  constructor(
    token?: symbol,
    source: unknown = null,
    transaction: IDBTransaction | null = null,
  ) {
    super();
    if (token !== TOKEN) throw illegal("IDBRequest");
    requests.set(this, new RequestCore(source, transaction));
  }

  get result(): unknown {
    const core = coreOf(requests, this);
    if (!core.isDone)
      throw idbError("pending", reading("result", "IDBRequest"));
    return core.result;
  }

  get error(): DOMException | null {
    const core = coreOf(requests, this);
    if (!core.isDone) throw idbError("pending", reading("error", "IDBRequest"));
    return core.error;
  }

  get source(): unknown {
    return coreOf(requests, this).source;
  }

  get transaction(): IDBTransaction | null {
    return coreOf(requests, this).transaction;
  }

  get readyState(): string {
    return coreOf(requests, this).isDone ? "done" : "pending";
  }

  override [EVENT_PARENT](): EventTarget | null {
    return coreOf(requests, this).transaction;
  }

  get [Symbol.toStringTag](): string {
    return "IDBRequest";
  }
}
withEventHandlers(IDBRequest, ["success", "error"]);

class IDBOpenDBRequest extends IDBRequest {
  declare onblocked: Handler;
  declare onupgradeneeded: Handler;

  override get [Symbol.toStringTag](): string {
    return "IDBOpenDBRequest";
  }
}
withEventHandlers(IDBOpenDBRequest, ["blocked", "upgradeneeded"]);

function settle(
  request: IDBRequest,
  result: unknown,
  error: DOMException | null,
): void {
  const core = coreOf(requests, request);
  core.isDone = true;
  core.result = result;
  core.error = error;
}

function succeed(
  transaction: TransactionCore,
  request: IDBRequest,
  result: unknown,
): void {
  transaction.pending -= 1;
  settle(request, result, null);
  transaction.activate();
  if (didThrow(request, new Event("success"))) transaction.abort("AbortError");
}

function failRequest(
  transaction: TransactionCore,
  request: IDBRequest,
  error: DOMException,
): void {
  transaction.pending -= 1;
  settle(request, undefined, error);
  transaction.activate();
  const event = new Event("error", { bubbles: true, cancelable: true });
  if (didThrow(request, event)) transaction.abort("AbortError");
  else if (!event.defaultPrevented) transaction.abort(error.name);
}

type CursorSource = { handle: number; store: StoreCore };

function makeRequest(
  transaction: TransactionCore,
  source: object,
  target: number,
  method: string,
  args: Array<unknown>,
  cursor?: { source: CursorSource; direction: string; isKeyOnly: boolean },
): IDBRequest {
  const handle = allocate();
  send(["call", target, method, args, handle]);
  const request = new IDBRequest(TOKEN, source, transaction.target);
  transaction.pending += 1;
  transaction.track(handle, (type, rest) => {
    if (type === "done" && rest[0] === true && transaction.isAborting)
      failRequest(
        transaction,
        request,
        idbError("requestAborted") as DOMException,
      );
    else if (type === "done" && rest[0] === true) {
      const [, payload] = rest as [boolean, Array<unknown>];
      succeed(
        transaction,
        request,
        payload[0] === "records"
          ? (payload[1] as Array<Array<unknown>>).map(
              (record) => new IDBRecord(TOKEN, record),
            )
          : cursor == null || payload[0] !== "cursor"
            ? payload[1]
            : cursorFor(transaction, request, cursor, payload),
      );
    } else if (type === "done" || type === "thrown")
      failRequest(
        transaction,
        request,
        (type === "done" ? rest[1] : rest[0]) as DOMException,
      );
  });
  return request;
}

class DatabaseCore {
  isClosed = false;
  upgrade: TransactionCore | null = null;
  version: number;
  schema: Map<string, ObjectStoreSchema>;
  readonly handle: number;
  readonly name: string;

  constructor(handle: number, snapshot: DatabaseSchema) {
    this.handle = handle;
    this.name = snapshot.name;
    this.version = snapshot.version;
    this.schema = new Map(
      snapshot.stores.map((store) => [store.name, store] as const),
    );
  }

  restore(snapshot: DatabaseSchema): void {
    this.version = snapshot.version;
    this.schema = new Map(
      snapshot.stores.map((store) => [store.name, store] as const),
    );
  }

  checkUpgrade(context: string): TransactionCore {
    const upgrade = this.upgrade;
    if (upgrade == null || upgrade.isFinished)
      throw idbError("notUpgrade", context);
    if (!upgrade.isActive) throw idbError("inactive", context);
    return upgrade;
  }
}

class IDBDatabase extends EventTarget {
  declare onabort: Handler;
  declare onclose: Handler;
  declare onerror: Handler;
  declare onversionchange: Handler;

  constructor(token?: symbol, handle = 0, snapshot?: DatabaseSchema) {
    super();
    if (token !== TOKEN || snapshot == null) throw illegal("IDBDatabase");
    const core = new DatabaseCore(handle, snapshot);
    databases.set(this, core);
    connections.set(handle, this);
    receivers.set(handle, (type, rest) => {
      if (type === "versionchange") {
        const [oldVersion, newVersion] = rest as [number, number | null];
        didThrow(
          this,
          new IDBVersionChangeEvent(type, { oldVersion, newVersion }),
        );
      } else if (type === "close") {
        core.isClosed = true;
        didThrow(this, new Event("close"));
      }
    });
  }

  get name(): string {
    return coreOf(databases, this).name;
  }

  get version(): number {
    return coreOf(databases, this).version;
  }

  get objectStoreNames(): Array<string> {
    return stringList(coreOf(databases, this).schema.keys());
  }

  createObjectStore(
    ...args: [string, { keyPath?: KeyPath; autoIncrement?: boolean }?]
  ): IDBObjectStore {
    const context = executing("createObjectStore", "IDBDatabase");
    requireArguments(args, 1, context);
    const [name, options = {}] = args;
    const core = coreOf(databases, this);
    const upgrade = core.checkUpgrade(context);
    const storeName = name;
    const keyPath = options.keyPath ?? null;
    if (keyPath != null && !isValidKeyPath(keyPath))
      throw idbError("storeKeyPath", context);
    if (core.schema.has(storeName)) throw idbError("storeExists", context);
    const isAutoIncrement = options.autoIncrement === true;
    if (isAutoIncrement && (keyPath === "" || Array.isArray(keyPath)))
      throw idbError("autoIncrementKeyPath", context);
    const handle = allocate();
    send([
      "call",
      core.handle,
      "createObjectStore",
      [storeName, { keyPath, autoIncrement: isAutoIncrement }],
      handle,
    ]);
    const schema = {
      name: storeName,
      keyPath,
      autoIncrement: isAutoIncrement,
      indexes: [],
    };
    core.schema.set(storeName, schema);
    const store = new IDBObjectStore(TOKEN, upgrade, handle, schema);
    upgrade.stores.set(storeName, store);
    return store;
  }

  deleteObjectStore(...args: [string]): void {
    const context = executing("deleteObjectStore", "IDBDatabase");
    requireArguments(args, 1, context);
    const [name] = args;
    const core = coreOf(databases, this);
    const upgrade = core.checkUpgrade(context);
    const storeName = name;
    if (!core.schema.has(storeName)) throw idbError("storeNotFound", context);
    send(["call", core.handle, "deleteObjectStore", [storeName], 0]);
    core.schema.delete(storeName);
    const store = upgrade.stores.get(storeName);
    if (store != null) coreOf(stores, store).isDeleted = true;
    upgrade.stores.delete(storeName);
  }

  transaction(
    ...args: [
      string | Iterable<string>,
      IDBTransactionMode?,
      { durability?: string }?,
    ]
  ): IDBTransaction {
    const context = executing("transaction", "IDBDatabase");
    requireArguments(args, 1, context);
    const [storeNames, mode = "readonly", options = {}] = args;
    if (!MODES.has(mode))
      throw idbError("enumValue", context, mode, "IDBTransactionMode");
    checkDurability(options, context);
    const core = coreOf(databases, this);
    if (core.upgrade != null && !core.upgrade.isFinished)
      throw idbError("upgradeRunning", context);
    if (core.isClosed) throw idbError("closing", context);
    const names = [
      ...new Set(typeof storeNames === "string" ? [storeNames] : storeNames),
    ].map(String);
    if (names.some((name) => !core.schema.has(name)))
      throw idbError("storesNotFound", context);
    if (names.length === 0) throw idbError("emptyScope", context);
    if (mode === "versionchange") throw idbError("upgradeMode", context);
    const durability = options.durability ?? "default";
    const handle = allocate();
    send(["transaction", core.handle, handle, names, mode, { durability }]);
    return new IDBTransaction(TOKEN, core, handle, names, mode, durability);
  }

  close(): void {
    const core = coreOf(databases, this);
    if (core.isClosed) return;
    core.isClosed = true;
    connections.delete(core.handle);
    send(["close", core.handle]);
  }

  get [Symbol.toStringTag](): string {
    return "IDBDatabase";
  }
}
withEventHandlers(IDBDatabase, ["abort", "close", "error", "versionchange"]);

class IDBTransaction extends EventTarget {
  declare onabort: Handler;
  declare oncomplete: Handler;
  declare onerror: Handler;

  constructor(
    token?: symbol,
    database?: DatabaseCore,
    handle = 0,
    scope: Array<string> = [],
    mode: Mode = "readonly",
    durability = "default",
  ) {
    super();
    const db = connections.get(database?.handle ?? 0);
    if (token !== TOKEN || database == null || db == null)
      throw illegal("IDBTransaction");
    const core = new TransactionCore(handle, this, database, scope, {
      db,
      mode,
      durability,
    });
    transactions.set(this, core);
    receivers.set(handle, (type, rest) => {
      finished(core, this, type, rest);
    });
  }

  get db(): IDBDatabase {
    return coreOf(transactions, this).db;
  }

  get mode(): Mode {
    return coreOf(transactions, this).mode;
  }

  get durability(): string {
    return coreOf(transactions, this).durability;
  }

  get error(): DOMException | null {
    return coreOf(transactions, this).error;
  }

  get objectStoreNames(): Array<string> {
    const core = coreOf(transactions, this);
    return stringList(
      core.mode === "versionchange" ? core.database.schema.keys() : core.scope,
    );
  }

  objectStore(...args: [string]): IDBObjectStore {
    const context = executing("objectStore", "IDBTransaction");
    requireArguments(args, 1, context);
    const [name] = args;
    const core = coreOf(transactions, this);
    if (core.isFinished || core.state === "committing")
      throw idbError("finished", context);
    const storeName = name;
    const known = core.stores.get(storeName);
    if (known != null) return known;
    const schema = core.database.schema.get(storeName);
    if (
      schema == null ||
      (core.mode !== "versionchange" && !core.scope.includes(storeName))
    )
      throw idbError("storeNotFound", context);
    const handle = allocate();
    send(["call", core.handle, "objectStore", [storeName], handle]);
    const store = new IDBObjectStore(TOKEN, core, handle, schema);
    core.stores.set(storeName, store);
    return store;
  }

  abort(): void {
    const core = coreOf(transactions, this);
    if (core.isEnded)
      throw idbError("finished", executing("abort", "IDBTransaction"));
    core.abort(null);
  }

  commit(): void {
    const core = coreOf(transactions, this);
    const context = executing("commit", "IDBTransaction");
    if (core.isEnded) throw idbError("finished", context);
    if (!core.isActive) throw idbError("notActive", context);
    core.state = "committing";
    send(["release", core.handle]);
  }

  override [EVENT_PARENT](): EventTarget | null {
    return coreOf(transactions, this).db;
  }

  get [Symbol.toStringTag](): string {
    return "IDBTransaction";
  }
}
withEventHandlers(IDBTransaction, ["abort", "complete", "error"]);

function finished(
  core: TransactionCore,
  transaction: IDBTransaction,
  type: string,
  rest: Array<unknown>,
): void {
  if (type === "complete") {
    core.finish(null);
    didThrow(transaction, new Event("complete"));
    return;
  }
  const [error, snapshot] = rest as [
    DOMException | null,
    DatabaseSchema | null,
  ];
  if (snapshot != null) core.database.restore(snapshot);
  for (const store of core.stores.values()) {
    const storeCore = coreOf(stores, store);
    if (snapshot != null && !core.database.schema.has(storeCore.schema.name))
      storeCore.isDeleted = true;
  }
  core.finish(error);
  if (type === "thrown") logError(`Uncaught ${String(error)}`);
  didThrow(transaction, new Event("abort", { bubbles: true }));
}

function abortOnThrow(transaction: TransactionCore): Receiver {
  return (type, rest) => {
    if (type !== "thrown") return;
    const error = rest[0] as DOMException;
    logError(`Uncaught ${error.name}: ${error.message}`);
    transaction.abort(error.name);
  };
}

class StoreCore {
  isDeleted = false;
  readonly indexes = new Map<string, IDBIndex>();
  readonly transaction: TransactionCore;
  readonly handle: number;
  readonly schema: ObjectStoreSchema;

  constructor(
    transaction: TransactionCore,
    handle: number,
    schema: ObjectStoreSchema,
  ) {
    this.transaction = transaction;
    this.handle = handle;
    this.schema = schema;
    transaction.track(handle, abortOnThrow(transaction));
  }

  check(context: string, isWrite: boolean): void {
    if (this.isDeleted) throw idbError("storeDeleted", context);
    this.transaction.check(context, isWrite);
  }
}

function readArgs(
  method: string,
  owner: string,
  query: unknown,
  count: unknown,
): Array<unknown> {
  const context = executing(method, owner);
  if (isOptions(query))
    return [
      {
        ...query,
        query: toQuery(query.query, context),
        direction: checkDirection(query.direction, context),
      },
    ];
  return count === undefined
    ? [toQuery(query, context)]
    : [
        toQuery(query, context),
        enforceRange(count, context, "unsigned long", MAX_UNSIGNED_LONG),
      ];
}

function openArgs(
  method: string,
  owner: string,
  query: unknown,
  direction: unknown,
): Array<unknown> {
  const context = executing(method, owner);
  return [toQuery(query, context), checkDirection(direction, context)];
}

class IDBObjectStore {
  constructor(
    token?: symbol,
    transaction?: TransactionCore,
    handle = 0,
    schema?: ObjectStoreSchema,
  ) {
    if (token !== TOKEN || transaction == null || schema == null)
      throw illegal("IDBObjectStore");
    stores.set(this, new StoreCore(transaction, handle, schema));
  }

  #request(method: string, args: Array<unknown>, isWrite = false): IDBRequest {
    const core = coreOf(stores, this);
    core.check(executing(method, "IDBObjectStore"), isWrite);
    return makeRequest(core.transaction, this, core.handle, method, args);
  }

  #write(method: string, args: Array<unknown>): IDBRequest {
    const context = executing(method, "IDBObjectStore");
    requireArguments(args, 1, context);
    const [value, key] = args;
    const core = coreOf(stores, this);
    core.check(context, true);
    const { keyPath, autoIncrement } = core.schema;
    if (keyPath != null && key !== undefined)
      throw idbError("inlineKey", context);
    if (keyPath != null) checkKeyPath(keyPath, value, autoIncrement, context);
    if (keyPath == null && !autoIncrement && key === undefined)
      throw idbError("outOfLineKey", context);
    const sent = key === undefined ? [value] : [value, toKey(key, context)];
    return withContext(context, () =>
      makeRequest(core.transaction, this, core.handle, method, sent),
    );
  }

  #query(method: string, args: Array<unknown>, isWrite = false): IDBRequest {
    const context = executing(method, "IDBObjectStore");
    requireArguments(args, 1, context);
    return this.#request(method, [toQuery(args[0], context, true)], isWrite);
  }

  get name(): string {
    return coreOf(stores, this).schema.name;
  }

  set name(value: string) {
    const context = setting("name", "IDBObjectStore");
    const core = coreOf(stores, this);
    const database = core.transaction.database;
    database.checkUpgrade(context);
    const name = value;
    if (name === core.schema.name) return;
    if (database.schema.has(name)) throw idbError("storeExists", context);
    send(["rename", core.handle, name]);
    database.schema.delete(core.schema.name);
    core.transaction.stores.delete(core.schema.name);
    core.schema.name = name;
    database.schema.set(name, core.schema);
    core.transaction.stores.set(name, this);
  }

  get keyPath(): KeyPath {
    return coreOf(stores, this).schema.keyPath;
  }

  get autoIncrement(): boolean {
    return coreOf(stores, this).schema.autoIncrement;
  }

  get indexNames(): Array<string> {
    return stringList(
      coreOf(stores, this).schema.indexes.map((index) => index.name),
    );
  }

  get transaction(): IDBTransaction {
    return coreOf(stores, this).transaction.target;
  }

  put(...args: [unknown, unknown?]): IDBRequest {
    return this.#write("put", args);
  }

  add(...args: [unknown, unknown?]): IDBRequest {
    return this.#write("add", args);
  }

  delete(...args: [unknown]): IDBRequest {
    return this.#query("delete", args, true);
  }

  clear(): IDBRequest {
    return this.#request("clear", [], true);
  }

  get(...args: [unknown]): IDBRequest {
    return this.#query("get", args);
  }

  getKey(...args: [unknown]): IDBRequest {
    return this.#query("getKey", args);
  }

  getAll(query?: unknown, count?: number): IDBRequest {
    return this.#request(
      "getAll",
      readArgs("getAll", "IDBObjectStore", query, count),
    );
  }

  getAllKeys(query?: unknown, count?: number): IDBRequest {
    return this.#request(
      "getAllKeys",
      readArgs("getAllKeys", "IDBObjectStore", query, count),
    );
  }

  getAllRecords(options: unknown = {}): IDBRequest {
    return this.#request(
      "getAllRecords",
      readArgs("getAllRecords", "IDBObjectStore", options ?? {}, undefined),
    );
  }

  count(query?: unknown): IDBRequest {
    const context = executing("count", "IDBObjectStore");
    return this.#request("count", [toQuery(query, context)]);
  }

  openCursor(query?: unknown, direction?: IDBCursorDirection): IDBRequest {
    return openCursor(this, "openCursor", query, direction, false);
  }

  openKeyCursor(query?: unknown, direction?: IDBCursorDirection): IDBRequest {
    return openCursor(this, "openKeyCursor", query, direction, true);
  }

  index(...args: [string]): IDBIndex {
    const context = executing("index", "IDBObjectStore");
    requireArguments(args, 1, context);
    const [name] = args;
    const core = coreOf(stores, this);
    if (core.isDeleted) throw idbError("storeDeleted", context);
    if (core.transaction.isFinished || core.transaction.state === "committing")
      throw idbError("finished", context);
    const indexName = name;
    const known = core.indexes.get(indexName);
    if (known != null) return known;
    const schema = core.schema.indexes.find(
      (index) => index.name === indexName,
    );
    if (schema == null) throw idbError("indexNotFound", context);
    const handle = allocate();
    send(["call", core.handle, "index", [indexName], handle]);
    const index = new IDBIndex(TOKEN, this, core, handle, schema);
    core.indexes.set(indexName, index);
    return index;
  }

  createIndex(
    ...args: [
      string,
      string | Array<string>,
      { unique?: boolean; multiEntry?: boolean }?,
    ]
  ): IDBIndex {
    const context = executing("createIndex", "IDBObjectStore");
    requireArguments(args, 2, context);
    const [name, keyPath, options = {}] = args;
    const core = coreOf(stores, this);
    core.transaction.database.checkUpgrade(context);
    if (core.isDeleted) throw idbError("storeDeleted", context);
    const indexName = name;
    if (core.schema.indexes.some((index) => index.name === indexName))
      throw idbError("indexExists", context);
    if (!isValidKeyPath(keyPath)) throw idbError("indexKeyPath", context);
    const isUnique = options.unique === true;
    const isMultiEntry = options.multiEntry === true;
    if (isMultiEntry && Array.isArray(keyPath))
      throw idbError("multiEntryArray", context);
    const handle = allocate();
    send([
      "call",
      core.handle,
      "createIndex",
      [indexName, keyPath, { unique: isUnique, multiEntry: isMultiEntry }],
      handle,
    ]);
    const schema = {
      name: indexName,
      keyPath,
      unique: isUnique,
      multiEntry: isMultiEntry,
    };
    core.schema.indexes.push(schema);
    const index = new IDBIndex(TOKEN, this, core, handle, schema);
    core.indexes.set(indexName, index);
    return index;
  }

  deleteIndex(...args: [string]): void {
    const context = executing("deleteIndex", "IDBObjectStore");
    requireArguments(args, 1, context);
    const [name] = args;
    const core = coreOf(stores, this);
    core.transaction.database.checkUpgrade(context);
    const indexName = name;
    const position = core.schema.indexes.findIndex(
      (index) => index.name === indexName,
    );
    if (position === -1) throw idbError("indexNotFound", context);
    send(["call", core.handle, "deleteIndex", [indexName], 0]);
    core.schema.indexes.splice(position, 1);
    const index = core.indexes.get(indexName);
    if (index != null) coreOf(indexes, index).isDeleted = true;
    core.indexes.delete(indexName);
  }

  get [Symbol.toStringTag](): string {
    return "IDBObjectStore";
  }
}

class IndexCore {
  isDeleted = false;
  readonly store: StoreCore;
  readonly objectStore: IDBObjectStore;
  readonly handle: number;
  readonly schema: IndexSchema;

  constructor(
    objectStore: IDBObjectStore,
    store: StoreCore,
    handle: number,
    schema: IndexSchema,
  ) {
    this.objectStore = objectStore;
    this.store = store;
    this.handle = handle;
    this.schema = schema;
    store.transaction.track(handle, abortOnThrow(store.transaction));
  }

  check(context: string): void {
    if (this.isDeleted || this.store.isDeleted)
      throw idbError("indexDeleted", context);
    this.store.transaction.check(context, false);
  }
}

class IDBIndex {
  constructor(
    token?: symbol,
    objectStore?: IDBObjectStore,
    store?: StoreCore,
    handle = 0,
    schema?: IndexSchema,
  ) {
    if (
      token !== TOKEN ||
      objectStore == null ||
      store == null ||
      schema == null
    )
      throw illegal("IDBIndex");
    indexes.set(this, new IndexCore(objectStore, store, handle, schema));
  }

  #request(method: string, args: Array<unknown>): IDBRequest {
    const core = coreOf(indexes, this);
    core.check(executing(method, "IDBIndex"));
    return makeRequest(core.store.transaction, this, core.handle, method, args);
  }

  #query(method: string, args: Array<unknown>): IDBRequest {
    const context = executing(method, "IDBIndex");
    requireArguments(args, 1, context);
    return this.#request(method, [toQuery(args[0], context, true)]);
  }

  get name(): string {
    return coreOf(indexes, this).schema.name;
  }

  set name(value: string) {
    const context = setting("name", "IDBIndex");
    const core = coreOf(indexes, this);
    core.store.transaction.database.checkUpgrade(context);
    const name = value;
    if (name === core.schema.name) return;
    if (core.store.schema.indexes.some((index) => index.name === name))
      throw idbError("indexExists", context);
    send(["rename", core.handle, name]);
    core.store.indexes.delete(core.schema.name);
    core.schema.name = name;
    core.store.indexes.set(name, this);
  }

  get keyPath(): string | Array<string> {
    return coreOf(indexes, this).schema.keyPath;
  }

  get unique(): boolean {
    return coreOf(indexes, this).schema.unique;
  }

  get multiEntry(): boolean {
    return coreOf(indexes, this).schema.multiEntry;
  }

  get objectStore(): IDBObjectStore {
    return coreOf(indexes, this).objectStore;
  }

  get(...args: [unknown]): IDBRequest {
    return this.#query("get", args);
  }

  getKey(...args: [unknown]): IDBRequest {
    return this.#query("getKey", args);
  }

  getAll(query?: unknown, count?: number): IDBRequest {
    return this.#request(
      "getAll",
      readArgs("getAll", "IDBIndex", query, count),
    );
  }

  getAllKeys(query?: unknown, count?: number): IDBRequest {
    return this.#request(
      "getAllKeys",
      readArgs("getAllKeys", "IDBIndex", query, count),
    );
  }

  getAllRecords(options: unknown = {}): IDBRequest {
    return this.#request(
      "getAllRecords",
      readArgs("getAllRecords", "IDBIndex", options ?? {}, undefined),
    );
  }

  count(query?: unknown): IDBRequest {
    const context = executing("count", "IDBIndex");
    return this.#request("count", [toQuery(query, context)]);
  }

  openCursor(query?: unknown, direction?: IDBCursorDirection): IDBRequest {
    return openCursor(this, "openCursor", query, direction, false);
  }

  openKeyCursor(query?: unknown, direction?: IDBCursorDirection): IDBRequest {
    return openCursor(this, "openKeyCursor", query, direction, true);
  }

  get [Symbol.toStringTag](): string {
    return "IDBIndex";
  }
}

function openCursor(
  source: IDBObjectStore | IDBIndex,
  method: string,
  query: unknown,
  direction: unknown,
  isKeyOnly: boolean,
): IDBRequest {
  const isIndex = source instanceof IDBIndex;
  const owner = isIndex ? "IDBIndex" : "IDBObjectStore";
  const context = executing(method, owner);
  const store = isIndex
    ? coreOf(indexes, source).store
    : coreOf(stores, source);
  const handle = isIndex ? coreOf(indexes, source).handle : store.handle;
  if (isIndex) coreOf(indexes, source).check(context);
  else store.check(context, false);
  const args = openArgs(method, owner, query, direction);
  return makeRequest(store.transaction, source, handle, method, args, {
    source: { handle, store },
    direction: String(args[1]),
    isKeyOnly,
  });
}

class CursorCore {
  key: unknown = undefined;
  primaryKey: unknown = undefined;
  value: unknown = undefined;
  hasValue = false;
  readonly request: IDBRequest;
  readonly transaction: TransactionCore;
  readonly store: StoreCore;
  readonly handle: number;
  readonly direction: string;
  readonly isKeyOnly: boolean;
  readonly isIndex: boolean;

  constructor(
    request: IDBRequest,
    transaction: TransactionCore,
    store: StoreCore,
    handle: number,
    options: { direction: string; isKeyOnly: boolean },
  ) {
    this.request = request;
    this.transaction = transaction;
    this.store = store;
    this.handle = handle;
    this.direction = options.direction;
    this.isKeyOnly = options.isKeyOnly;
    this.isIndex = request.source instanceof IDBIndex;
  }

  check(
    context: string,
    isWrite: boolean,
    readOnly: IDBErrorCode = "readOnly",
  ): void {
    this.transaction.check(context, isWrite, readOnly);
    if (this.store.isDeleted) throw idbError("sourceDeleted", context);
    if (!this.hasValue) throw idbError("iterating", context);
  }

  checkPosition(context: string, key: unknown, primaryKey?: unknown): void {
    const sign = this.direction.startsWith("prev") ? -1 : 1;
    const order = compareKeys(FDBKeyRange, key, this.key) * sign;
    const isBehind =
      order < 0 ||
      (order === 0 &&
        (primaryKey === undefined ||
          compareKeys(FDBKeyRange, primaryKey, this.primaryKey) * sign <= 0));
    if (isBehind)
      throw idbError(
        sign < 0 ? "notBeforePosition" : "notAfterPosition",
        context,
      );
  }

  move(method: string, args: Array<unknown>): void {
    send(["call", this.handle, method, args, 0]);
    this.hasValue = false;
    coreOf(requests, this.request).isDone = false;
    this.transaction.pending += 1;
  }
}

function cursorFor(
  transaction: TransactionCore,
  request: IDBRequest,
  options: { source: CursorSource; direction: string; isKeyOnly: boolean },
  payload: Array<unknown>,
): IDBCursor {
  const [, handle, key, primaryKey, value] = payload as [
    string,
    number,
    unknown,
    unknown,
    unknown,
  ];
  let cursor = cursorObjects.get(handle) as IDBCursor | undefined;
  if (cursor == null) {
    const core = new CursorCore(
      request,
      transaction,
      options.source.store,
      handle,
      options,
    );
    cursor = options.isKeyOnly
      ? new IDBCursor(TOKEN, core)
      : new IDBCursorWithValue(TOKEN, core);
    cursorObjects.set(handle, cursor);
    transaction.track(handle, (type, rest) => {
      if (type === "thrown")
        failRequest(transaction, request, rest[0] as DOMException);
    });
  }
  const core = coreOf(cursors, cursor);
  core.key = key;
  core.primaryKey = primaryKey;
  core.value = value;
  core.hasValue = true;
  return cursor;
}

class IDBCursor {
  constructor(token?: symbol, core?: CursorCore) {
    if (token !== TOKEN || core == null) throw illegal("IDBCursor");
    cursors.set(this, core);
  }

  #write(method: string, args: Array<unknown>): IDBRequest {
    const context = executing(method, "IDBCursor");
    const isUpdate = method === "update";
    requireArguments(args, isUpdate ? 1 : 0, context);
    const core = coreOf(cursors, this);
    core.check(context, true, isUpdate ? "readOnlyUpdate" : "readOnlyDelete");
    if (core.isKeyOnly) throw idbError("keyCursor", context);
    const { keyPath } = core.store.schema;
    if (isUpdate && keyPath != null) {
      const found = evaluateKeyPath(keyPath, args[0]);
      if (
        !found.isFound ||
        !isKey(FDBKeyRange, found.key) ||
        compareKeys(FDBKeyRange, found.key, core.primaryKey) !== 0
      )
        throw idbError("updateKeyChanged", context);
    }
    return withContext(context, () =>
      makeRequest(core.transaction, this, core.handle, method, args),
    );
  }

  get source(): unknown {
    return coreOf(cursors, this).request.source;
  }

  get direction(): string {
    return coreOf(cursors, this).direction;
  }

  get key(): unknown {
    return coreOf(cursors, this).key;
  }

  get primaryKey(): unknown {
    return coreOf(cursors, this).primaryKey;
  }

  get request(): IDBRequest {
    return coreOf(cursors, this).request;
  }

  advance(...args: [number]): void {
    const context = executing("advance", "IDBCursor");
    requireArguments(args, 1, context);
    const steps = enforceRange(
      args[0],
      context,
      "unsigned long",
      MAX_UNSIGNED_LONG,
    );
    if (steps === 0) throw idbError("advanceZero", context);
    const core = coreOf(cursors, this);
    core.check(context, false);
    core.move("advance", [steps]);
  }

  continue(key?: unknown): void {
    const context = executing("continue", "IDBCursor");
    const core = coreOf(cursors, this);
    core.check(context, false);
    if (key === undefined) {
      core.move("continue", []);
      return;
    }
    const target = toKey(key, context);
    core.checkPosition(context, target);
    core.move("continue", [target]);
  }

  continuePrimaryKey(...args: [unknown, unknown]): void {
    const context = executing("continuePrimaryKey", "IDBCursor");
    requireArguments(args, 2, context);
    const core = coreOf(cursors, this);
    core.transaction.check(context, false);
    if (core.store.isDeleted) throw idbError("sourceDeleted", context);
    if (!core.isIndex) throw idbError("notIndex", context);
    if (core.direction !== "next" && core.direction !== "prev")
      throw idbError("uniqueDirection", context);
    core.check(context, false);
    const key = toKey(args[0], context);
    const primaryKey = toKey(args[1], context);
    core.checkPosition(context, key, primaryKey);
    core.move("continuePrimaryKey", [key, primaryKey]);
  }

  update(value: unknown): IDBRequest {
    return this.#write("update", [value]);
  }

  delete(): IDBRequest {
    return this.#write("delete", []);
  }

  get [Symbol.toStringTag](): string {
    return "IDBCursor";
  }
}

class IDBCursorWithValue extends IDBCursor {
  get value(): unknown {
    return coreOf(cursors, this).value;
  }

  override get [Symbol.toStringTag](): string {
    return "IDBCursorWithValue";
  }
}

function checkVersion(version: unknown, context: string): number {
  const number = enforceRange(
    version,
    context,
    "unsigned long long",
    Number.MAX_SAFE_INTEGER,
  );
  if (number === 0) throw idbError("versionZero", context);
  return number;
}

function opening(request: IDBOpenDBRequest): Receiver {
  const core = coreOf(requests, request);
  return (type, rest) => {
    switch (type) {
      case "upgrade": {
        const [handle, transactionHandle, snapshot, oldVersion, newVersion] =
          rest as [number, number, DatabaseSchema, number, number];
        const db = new IDBDatabase(TOKEN, handle, snapshot);
        const database = coreOf(databases, db);
        const transaction = new IDBTransaction(
          TOKEN,
          database,
          transactionHandle,
          [...database.schema.keys()],
          "versionchange",
        );
        const upgrade = coreOf(transactions, transaction);
        database.upgrade = upgrade;
        settle(request, db, null);
        core.transaction = transaction;
        const event = new IDBVersionChangeEvent("upgradeneeded", {
          oldVersion,
          newVersion,
        });
        if (didThrow(request, event)) upgrade.abort("AbortError");
        return;
      }
      case "opened": {
        const [handle, snapshot] = rest as [number, DatabaseSchema];
        const db =
          connections.get(handle) ?? new IDBDatabase(TOKEN, handle, snapshot);
        coreOf(databases, db).restore(snapshot);
        core.transaction = null;
        settle(request, db, null);
        didThrow(request, new Event("success"));
        return;
      }
      case "deleted": {
        settle(request, undefined, null);
        didThrow(
          request,
          new IDBVersionChangeEvent("success", {
            oldVersion: Number(rest[0]),
            newVersion: null,
          }),
        );
        return;
      }
      case "blocked": {
        const [oldVersion, newVersion] = rest as [number, number | null];
        didThrow(
          request,
          new IDBVersionChangeEvent(type, { oldVersion, newVersion }),
        );
        return;
      }
      case "failed":
      case "thrown": {
        core.transaction = null;
        settle(request, undefined, rest[0] as DOMException);
        didThrow(
          request,
          new Event("error", { bubbles: true, cancelable: true }),
        );
      }
    }
  };
}

class IDBRecord {
  readonly #key: unknown;
  readonly #primaryKey: unknown;
  readonly #value: unknown;

  constructor(token?: symbol, record: Array<unknown> = []) {
    if (token !== TOKEN) throw illegal("IDBRecord");
    this.#key = record[0];
    this.#primaryKey = record[1];
    this.#value = record[2];
  }

  get key(): unknown {
    return this.#key;
  }

  get primaryKey(): unknown {
    return this.#primaryKey;
  }

  get value(): unknown {
    return this.#value;
  }
}

class IDBFactory {
  constructor(token?: symbol) {
    if (token !== TOKEN) throw illegal("IDBFactory");
  }

  open(...args: [string, number?]): IDBOpenDBRequest {
    const context = executing("open", "IDBFactory");
    requireArguments(args, 1, context);
    const [name, version] = args;
    const checked =
      version === undefined ? undefined : checkVersion(version, context);
    const request = new IDBOpenDBRequest(TOKEN);
    const handle = allocate();
    receivers.set(handle, opening(request));
    send(["open", handle, name, checked]);
    return request;
  }

  deleteDatabase(...args: [string]): IDBOpenDBRequest {
    requireArguments(args, 1, executing("deleteDatabase", "IDBFactory"));
    const [name] = args;
    const request = new IDBOpenDBRequest(TOKEN);
    const handle = allocate();
    receivers.set(handle, opening(request));
    send(["delete", handle, name]);
    return request;
  }

  async databases(): Promise<Array<{ name: string; version: number }>> {
    return ask((id) => ["databases", id]) as Promise<
      Array<{ name: string; version: number }>
    >;
  }

  cmp(...args: [unknown, unknown]): number {
    const context = executing("cmp", "IDBFactory");
    requireArguments(args, 2, context);
    const [first, second] = args;
    return compareKeys(
      FDBKeyRange,
      toKey(first, context),
      toKey(second, context),
    );
  }

  get [Symbol.toStringTag](): string {
    return "IDBFactory";
  }
}

async function cacheCall(
  cacheName: string | null,
  method: string,
  args: Array<unknown>,
): Promise<unknown> {
  const wire = await Promise.all(args.map(async (arg) => toWire(arg)));
  return fromWire(
    await ask((id) => ["caches", id, cacheName, method, ...wire]),
  );
}

function toRequest(input: RequestInfo): Request {
  return input instanceof Request ? input : new Request(input);
}

class Cache {
  constructor(token?: symbol, name = "") {
    if (token !== TOKEN) throw illegal("Cache");
    cacheNames.set(this, name);
  }

  async #call(method: string, args: Array<unknown>): Promise<unknown> {
    return cacheCall(coreOf(cacheNames, this), method, args);
  }

  async match(request: RequestInfo, options?: object): Promise<unknown> {
    return this.#call("match", [toRequest(request), options]);
  }

  async matchAll(request?: RequestInfo, options?: object): Promise<unknown> {
    return this.#call("matchAll", [
      request == null ? undefined : toRequest(request),
      options,
    ]);
  }

  async add(request: RequestInfo): Promise<unknown> {
    return this.#call("add", [toRequest(request)]);
  }

  async addAll(requests: Iterable<RequestInfo>): Promise<unknown> {
    return this.#call("addAll", [
      Array.from(requests, (request) => toRequest(request)),
    ]);
  }

  async put(request: RequestInfo, response: Response): Promise<unknown> {
    if (!(response instanceof Response))
      throw new TypeError(
        "Failed to execute 'put' on 'Cache': parameter 2 is not of type 'Response'.",
      );
    if (response.bodyUsed)
      throw new TypeError(
        "Failed to execute 'put' on 'Cache': Response body is already used",
      );
    return this.#call("put", [toRequest(request), response]);
  }

  async delete(request: RequestInfo, options?: object): Promise<unknown> {
    return this.#call("delete", [toRequest(request), options]);
  }

  async keys(request?: RequestInfo, options?: object): Promise<unknown> {
    return this.#call("keys", [
      request == null ? undefined : toRequest(request),
      options,
    ]);
  }

  get [Symbol.toStringTag](): string {
    return "Cache";
  }
}

class CacheStorage {
  constructor(token?: symbol) {
    if (token !== TOKEN) throw illegal("CacheStorage");
  }

  async open(cacheName: string): Promise<Cache> {
    const name = cacheName;
    await cacheCall(null, "open", [name]);
    return new Cache(TOKEN, name);
  }

  async has(cacheName: string): Promise<unknown> {
    return cacheCall(null, "has", [cacheName]);
  }

  async delete(cacheName: string): Promise<unknown> {
    return cacheCall(null, "delete", [cacheName]);
  }

  async keys(): Promise<unknown> {
    return cacheCall(null, "keys", []);
  }

  async match(request: RequestInfo, options?: object): Promise<unknown> {
    return cacheCall(null, "match", [toRequest(request), options]);
  }

  get [Symbol.toStringTag](): string {
    return "CacheStorage";
  }
}

export function receiveStorage(message: Array<unknown>): void {
  const [to, type, handle, ...rest] = message as [
    number,
    string,
    number,
    ...Array<unknown>,
  ];
  if (to !== 0) {
    const route = routes.get(to);
    if (route != null)
      workerStorage(route.worker, [route.client, type, handle, ...rest]);
    return;
  }
  if (type === "reply") {
    const waiting = replies.get(handle);
    replies.delete(handle);
    if (rest[0] === true) waiting?.resolve(rest[1]);
    else waiting?.reject(rest[1]);
    return;
  }
  receivers.get(handle)?.(type, rest);
}

export function shutdownStorage(): void {
  send(["shutdown"]);
  for (const route of routes.keys()) send(["shutdown"], route);
}

serveStorage({
  receive: (worker, message) => {
    const [from, ...rest] = message as [number, ...Array<unknown>];
    let known = routed.get(worker);
    if (known == null) {
      known = new Map();
      routed.set(worker, known);
    }
    let route = known.get(from);
    if (route == null) {
      route = client.route;
      client.route += 1;
      known.set(from, route);
      routes.set(route, { worker, client: from });
    }
    send(rest, route);
  },
  drop: (worker) => {
    const known = routed.get(worker)?.values() ?? [];
    for (const route of known) {
      send(["shutdown"], route);
      routes.delete(route);
    }
    routed.delete(worker);
  },
});

const interfaces = {
  IDBFactory,
  IDBDatabase,
  IDBTransaction,
  IDBObjectStore,
  IDBIndex,
  IDBCursor,
  IDBCursorWithValue,
  IDBKeyRange: FDBKeyRange,
  IDBRequest,
  IDBOpenDBRequest,
  IDBRecord,
  IDBVersionChangeEvent,
};
for (const [name, type] of Object.entries(interfaces)) idl(type, {}, name);

export async function storageEstimate(): Promise<Estimate> {
  return ask((id) => ["estimate", id]) as Promise<Estimate>;
}

export const storageGlobals = {
  indexedDB: new IDBFactory(TOKEN),
  IDBFactory,
  IDBDatabase,
  IDBTransaction,
  IDBObjectStore,
  IDBIndex,
  IDBCursor,
  IDBCursorWithValue,
  IDBKeyRange: FDBKeyRange,
  IDBRequest,
  IDBOpenDBRequest,
  IDBRecord,
  IDBVersionChangeEvent,
  caches: new CacheStorage(TOKEN),
  CacheStorage,
  Cache,
};
