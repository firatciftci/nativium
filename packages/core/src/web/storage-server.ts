import type { CacheStorage } from "./caches.ts";
import type { IndexedDBGlobals } from "./parts/indexeddb/indexeddb.ts";
import { Cache, cacheState, fromWire, toWire } from "./caches.ts";
import { serveStorage, workerStorage } from "./messaging.ts";
import { part } from "./parts.ts";

type Reply = (message: Array<unknown>) => void;
type Engine = { indexedDB: () => IndexedDBGlobals; caches: CacheStorage };

const METHODS = new Set([
  "add",
  "advance",
  "clear",
  "commit",
  "continue",
  "continuePrimaryKey",
  "count",
  "createIndex",
  "createObjectStore",
  "delete",
  "deleteIndex",
  "deleteObjectStore",
  "get",
  "getAll",
  "getAllKeys",
  "getAllRecords",
  "getKey",
  "index",
  "objectStore",
  "openCursor",
  "openKeyCursor",
  "put",
  "update",
]);
const QUERIES = new Set([
  "count",
  "delete",
  "get",
  "getAll",
  "getAllKeys",
  "getAllRecords",
  "getKey",
  "openCursor",
  "openKeyCursor",
]);
const CACHE_METHODS = new Set([
  "add",
  "addAll",
  "delete",
  "has",
  "keys",
  "match",
  "matchAll",
  "open",
  "put",
]);

function isRange(value: unknown): value is { range: Array<unknown> } {
  return (
    typeof value === "object" &&
    value !== null &&
    Array.isArray(Reflect.get(value, "range"))
  );
}

class Session {
  private readonly objects = new Map<number, object>();
  private readonly handles = new WeakMap<object, number>();
  private readonly owners = new Map<number, IDBTransaction>();
  private readonly transactions = new Set<IDBTransaction>();
  private readonly connections = new Set<IDBDatabase>();
  private nextHandle = -1;
  private readonly engine: Engine;
  private readonly reply: Reply;

  constructor(engine: Engine, reply: Reply) {
    this.engine = engine;
    this.reply = reply;
  }

  private bind(handle: number, object: object): number {
    this.objects.set(handle, object);
    this.handles.set(object, handle);
    return handle;
  }

  private handleOf(object: object): number {
    return this.handles.get(object) ?? this.bind(this.nextHandle--, object);
  }

  private query(value: unknown): unknown {
    const { IDBKeyRange } = this.engine.indexedDB();
    if (isRange(value)) {
      const [lower, upper, lowerOpen, upperOpen] = value.range;
      if (lower === undefined)
        return IDBKeyRange.upperBound(upper, upperOpen === true);
      if (upper === undefined)
        return IDBKeyRange.lowerBound(lower, lowerOpen === true);
      return IDBKeyRange.bound(
        lower,
        upper,
        lowerOpen === true,
        upperOpen === true,
      );
    }
    if (
      typeof value === "object" &&
      value !== null &&
      !Array.isArray(value) &&
      Object.hasOwn(value, "query")
    )
      return { ...value, query: this.query(Reflect.get(value, "query")) };
    return value;
  }

  private ownerOf(target: object): IDBTransaction | undefined {
    if (this.transactions.has(target as IDBTransaction))
      return target as IDBTransaction;
    return this.owners.get(this.handleOf(target));
  }

  private result(value: unknown, owner: IDBTransaction): Array<unknown> {
    const { IDBCursor, IDBCursorWithValue } = this.engine.indexedDB();
    const list: Array<unknown> = Array.isArray(value) ? value : [];
    if (Object.prototype.toString.call(list[0]) === "[object IDBRecord]")
      return [
        "records",
        list.map((record) =>
          ["key", "primaryKey", "value"].map(
            (name): unknown => Reflect.get(new Object(record), name) as unknown,
          ),
        ),
      ];
    if (!(value instanceof IDBCursor)) return ["value", value];
    const handle = this.handleOf(value);
    this.owners.set(handle, owner);
    return [
      "cursor",
      handle,
      value.key,
      value.primaryKey,
      value instanceof IDBCursorWithValue ? value.value : undefined,
    ];
  }

  private watchRequest(
    request: IDBRequest,
    handle: number,
    owner: IDBTransaction,
  ): void {
    request.addEventListener("success", () => {
      this.reply(["done", handle, true, this.result(request.result, owner)]);
    });
    request.addEventListener("error", (event) => {
      event.preventDefault();
      this.reply(["done", handle, false, request.error]);
    });
  }

  private watchTransaction(transaction: IDBTransaction, handle: number): void {
    part("indexeddb").hold(transaction);
    this.transactions.add(transaction);
    transaction.addEventListener("complete", () => {
      this.forget(transaction, handle);
      this.reply(["complete", handle]);
    });
    transaction.addEventListener("abort", () => {
      this.forget(transaction, handle);
      this.reply([
        "abort",
        handle,
        transaction.error,
        transaction.mode === "versionchange"
          ? part("indexeddb").schemaOf(transaction.db)
          : null,
      ]);
    });
  }

  private watchConnection(connection: IDBDatabase): number {
    const known = this.handles.get(connection);
    if (known != null) return known;
    const handle = this.handleOf(connection);
    this.connections.add(connection);
    connection.addEventListener("versionchange", (event) => {
      this.reply(["versionchange", handle, event.oldVersion, event.newVersion]);
    });
    connection.addEventListener("close", () => {
      this.connections.delete(connection);
      this.reply(["close", handle]);
    });
    return handle;
  }

  private forget(transaction: IDBTransaction, handle: number): void {
    this.transactions.delete(transaction);
    this.objects.delete(handle);
    for (const [owned, owner] of this.owners) {
      if (owner !== transaction) continue;
      this.owners.delete(owned);
      const object = this.objects.get(owned);
      if (!this.connections.has(object as IDBDatabase))
        this.objects.delete(owned);
    }
  }

  private open(handle: number, name: string, version: unknown): void {
    const { indexedDB } = this.engine.indexedDB();
    const request =
      version === undefined
        ? indexedDB.open(name)
        : indexedDB.open(name, Number(version));
    this.bind(handle, request);
    request.addEventListener("upgradeneeded", (event) => {
      const connection = this.watchConnection(request.result);
      const transaction = request.transaction;
      if (transaction == null) return;
      const id = this.handleOf(transaction);
      this.watchTransaction(transaction, id);
      this.owners.set(connection, transaction);
      this.reply([
        "upgrade",
        handle,
        connection,
        id,
        part("indexeddb").schemaOf(request.result),
        event.oldVersion,
        event.newVersion,
      ]);
    });
    request.addEventListener("success", () => {
      this.objects.delete(handle);
      const connection = this.watchConnection(request.result);
      this.owners.delete(connection);
      this.reply([
        "opened",
        handle,
        connection,
        part("indexeddb").schemaOf(request.result),
      ]);
    });
    this.watchVersioned(request, handle);
  }

  private remove(handle: number, name: string): void {
    const request = this.engine.indexedDB().indexedDB.deleteDatabase(name);
    request.addEventListener("success", (event) => {
      this.reply([
        "deleted",
        handle,
        (event as IDBVersionChangeEvent).oldVersion,
      ]);
    });
    this.watchVersioned(request, handle);
  }

  private watchVersioned(request: IDBOpenDBRequest, handle: number): void {
    request.addEventListener("error", (event) => {
      event.preventDefault();
      this.objects.delete(handle);
      this.reply(["failed", handle, request.error]);
    });
    request.addEventListener("blocked", (event) => {
      this.reply(["blocked", handle, event.oldVersion, event.newVersion]);
    });
  }

  private transaction(
    connection: IDBDatabase,
    handle: number,
    args: Array<unknown>,
  ): void {
    const [names, mode, options] = args as [
      Array<string>,
      IDBTransactionMode,
      IDBTransactionOptions | undefined,
    ];
    const transaction = connection.transaction(names, mode, options);
    this.bind(handle, transaction);
    this.watchTransaction(transaction, handle);
  }

  private call(
    target: object,
    method: string,
    args: Array<unknown>,
    handle: number,
  ): void {
    if (!METHODS.has(method)) throw new TypeError(`unknown method ${method}`);
    const owner = this.ownerOf(target);
    if (owner != null) part("indexeddb").activate(owner);
    const decoded = QUERIES.has(method)
      ? [this.query(args[0]), ...args.slice(1)]
      : args;
    const result: unknown = Reflect.apply(
      Reflect.get(target, method) as (...values: Array<unknown>) => unknown,
      target,
      decoded,
    );
    if (handle !== 0 && typeof result === "object" && result !== null) {
      this.bind(handle, result);
      if (owner != null) this.owners.set(handle, owner);
      if (owner != null && result instanceof this.engine.indexedDB().IDBRequest)
        this.watchRequest(result, handle, owner);
    }
    if (owner != null) part("indexeddb").wake(owner);
  }

  private rename(target: object, name: unknown): void {
    const owner = this.ownerOf(target);
    if (owner != null) part("indexeddb").activate(owner);
    Reflect.set(target, "name", String(name));
  }

  private finish(target: object, isCommit: boolean, reason: unknown): void {
    const transaction = target as IDBTransaction;
    const state: unknown = Reflect.get(transaction, "_state");
    if (
      state === "committing" ||
      state === "finished" ||
      !this.transactions.has(transaction)
    )
      return;
    if (isCommit) {
      part("indexeddb").release(transaction);
      return;
    }
    Reflect.set(transaction, "_state", "active");
    Reflect.apply(
      Reflect.get(transaction, "_abort") as (name: string | null) => void,
      transaction,
      [typeof reason === "string" ? reason : null],
    );
  }

  private cacheHandle(cache: Cache): number {
    const state = cacheState(cache);
    const handle = this.handles.get(state) ?? this.handleOf(cache);
    this.handles.set(state, handle);
    return handle;
  }

  private async cache(
    id: number,
    handle: number | null,
    method: string,
    args: Array<unknown>,
  ): Promise<void> {
    try {
      if (!CACHE_METHODS.has(method))
        throw new TypeError(`unknown method ${method}`);
      const target =
        handle == null ? this.engine.caches : this.objects.get(handle);
      if (target == null) throw new TypeError(`unknown cache ${handle}`);
      const result: unknown = await Reflect.apply(
        Reflect.get(target, method) as (...values: Array<unknown>) => unknown,
        target,
        args.map((arg) => fromWire(arg)),
      );
      this.reply([
        "reply",
        id,
        true,
        result instanceof Cache
          ? this.cacheHandle(result)
          : await toWire(result),
      ]);
    } catch (error) {
      this.reply(["reply", id, false, error]);
    }
  }

  private async estimate(id: number): Promise<void> {
    try {
      const estimate = await navigator.storage.estimate();
      this.reply(["reply", id, true, estimate]);
    } catch (error) {
      this.reply(["reply", id, false, error]);
    }
  }

  private async databases(id: number): Promise<void> {
    try {
      const list = await this.engine.indexedDB().indexedDB.databases();
      this.reply(["reply", id, true, list]);
    } catch (error) {
      this.reply(["reply", id, false, error]);
    }
  }

  private dispatch(message: Array<unknown>): void {
    const [op, handle, ...rest] = message as [
      string,
      number,
      ...Array<unknown>,
    ];
    const target = this.objects.get(handle);
    switch (op) {
      case "open": {
        this.open(handle, String(rest[0]), rest[1]);
        return;
      }
      case "delete": {
        this.remove(handle, String(rest[0]));
        return;
      }
      case "databases": {
        void this.databases(handle);
        return;
      }
      case "estimate": {
        void this.estimate(handle);
        return;
      }
      case "caches": {
        void this.cache(
          handle,
          rest[0] as number | null,
          String(rest[1]),
          rest.slice(2),
        );
        return;
      }
      default: {
        if (target != null) this.apply(target, op, rest);
      }
    }
  }

  private apply(target: object, op: string, rest: Array<unknown>): void {
    switch (op) {
      case "transaction": {
        this.transaction(target as IDBDatabase, Number(rest[0]), rest.slice(1));
        return;
      }
      case "call": {
        const [method, args, result] = rest;
        this.call(
          target,
          String(method),
          args as Array<unknown>,
          Number(result),
        );
        return;
      }
      case "rename": {
        this.rename(target, rest[0]);
        return;
      }
      case "release": {
        this.finish(target, true, null);
        return;
      }
      case "abort": {
        this.finish(target, false, rest[0]);
        return;
      }
      case "close": {
        this.connections.delete(target as IDBDatabase);
        (target as IDBDatabase).close();
        return;
      }
      default: {
        throw new TypeError(`unknown storage operation ${op}`);
      }
    }
  }

  receive(message: Array<unknown>): void {
    try {
      this.dispatch(message);
    } catch (error) {
      const [op, target, ...rest] = message;
      const created = op === "call" ? rest[2] : rest[0];
      this.reply([
        "thrown",
        op === "transaction" || (op === "call" && created !== 0)
          ? created
          : target,
        error,
      ]);
    }
  }

  close(): void {
    for (const transaction of this.transactions) {
      this.finish(transaction, false, null);
    }
    for (const connection of this.connections) connection.close();
    this.transactions.clear();
    this.connections.clear();
    this.objects.clear();
  }
}

export function serveEngine(engine: Engine): void {
  const sessions = new Map<object, Map<number, Session>>();
  serveStorage({
    receive: (worker, message) => {
      const [client, ...rest] = message as [number, ...Array<unknown>];
      let clients = sessions.get(worker);
      if (clients == null) {
        clients = new Map();
        sessions.set(worker, clients);
      }
      let session = clients.get(client);
      if (session == null) {
        session = new Session(engine, (reply) => {
          workerStorage(worker, [client, ...reply]);
        });
        clients.set(client, session);
      }
      if (rest[0] === "shutdown") {
        session.close();
        clients.delete(client);
      } else session.receive(rest);
    },
    drop: (worker) => {
      const clients = sessions.get(worker)?.values() ?? [];
      for (const session of clients) session.close();
      sessions.delete(worker);
    },
  });
}
