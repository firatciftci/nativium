import type { IDBErrorCode } from "#web/idb-errors";
import {
  IDBCursor,
  IDBDatabase,
  IDBFactory,
  IDBIndex,
  IDBKeyRange,
  IDBObjectStore,
  IDBOpenDBRequest,
  IDBRequest,
  IDBTransaction,
} from "#vendor/fake-indexeddb/index.js";
import { forStorage } from "#web/clone";
import { DOMException } from "#web/events";
import {
  checkDurability,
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
} from "#web/idb-errors";

type Site = {
  owner: string;
  member: string;
  target: unknown;
  args: Array<unknown>;
};
type Method = (this: unknown, ...args: Array<unknown>) => unknown;
type Check = (args: Array<unknown>, context: string) => void;

const MODES = new Set(["readonly", "readwrite"]);
const REQUIRED: Record<string, Record<string, number>> = {
  IDBFactory: { open: 1, deleteDatabase: 1, cmp: 2 },
  IDBDatabase: { createObjectStore: 1, deleteObjectStore: 1, transaction: 1 },
  IDBTransaction: { objectStore: 1 },
  IDBObjectStore: {
    put: 1,
    add: 1,
    delete: 1,
    get: 1,
    getKey: 1,
    index: 1,
    createIndex: 2,
    deleteIndex: 1,
  },
  IDBIndex: { get: 1, getKey: 1 },
  IDBCursor: { advance: 1, continuePrimaryKey: 2, update: 1 },
};
const READS = [
  "get",
  "getKey",
  "getAll",
  "getAllKeys",
  "getAllRecords",
  "count",
  "openCursor",
  "openKeyCursor",
];
const SCHEMA_CHANGES = new Set(["createIndex", "deleteIndex", "name"]);
const keys = {
  only: IDBKeyRange.only.bind(IDBKeyRange),
  lowerBound: IDBKeyRange.lowerBound.bind(IDBKeyRange),
};
const opened = new WeakMap<
  object,
  { factory: object; name: string; version: number }
>();

export const failures = new WeakMap<object, Error>();

function field(target: unknown, name: string): unknown {
  return Reflect.get(new Object(target), name);
}

function storeOf(target: unknown): unknown {
  return target instanceof IDBIndex ? field(target, "objectStore") : target;
}

function transactionOf(target: unknown): unknown {
  if (target instanceof IDBTransaction) return target;
  const source = target instanceof IDBCursor ? field(target, "source") : target;
  return field(storeOf(source), "transaction");
}

function isFinished(target: unknown): boolean {
  const state = field(transactionOf(target), "_state");
  return state === "finished" || state === "committing";
}

function isDeleted(target: unknown): boolean {
  return (
    field(field(storeOf(target), "_rawObjectStore"), "deleted") === true ||
    (target instanceof IDBIndex &&
      field(field(target, "_rawIndex"), "deleted") === true)
  );
}

function schemaState(member: string): IDBErrorCode {
  return SCHEMA_CHANGES.has(member) ? "notUpgrade" : "finished";
}

const STATE_ERRORS: Record<string, (site: Site) => IDBErrorCode> = {
  IDBRequest: () => "pending",
  IDBTransaction: ({ target }) =>
    isFinished(target) ? "finished" : "notActive",
  IDBDatabase({ member, target }) {
    if (member !== "transaction") return "notUpgrade";
    return field(target, "_closePending") === true
      ? "closing"
      : "upgradeRunning";
  },
  IDBObjectStore: ({ member, target }) =>
    isDeleted(target) ? "storeDeleted" : schemaState(member),
  IDBIndex: ({ member, target }) =>
    isDeleted(target) ? "indexDeleted" : schemaState(member),
  IDBCursor({ target }) {
    if (isDeleted(field(target, "source"))) return "sourceDeleted";
    return field(target, "_gotValue") === true ? "keyCursor" : "iterating";
  },
};

function cursorDataError({ member, target, args }: Site): IDBErrorCode {
  if (member === "update") return "updateKeyChanged";
  const candidates = member === "continue" ? args.slice(0, 1) : args;
  if (candidates.some((key) => !isKey(keys, key))) return "invalidKey";
  return String(field(target, "direction")).startsWith("prev")
    ? "notBeforePosition"
    : "notAfterPosition";
}

function writeDataError({ target, args }: Site): IDBErrorCode {
  const [value, key] = args;
  const keyPath = field(target, "keyPath") as string | Array<string> | null;
  if (key !== undefined) return keyPath == null ? "invalidKey" : "inlineKey";
  if (keyPath == null) return "outOfLineKey";
  if (evaluateKeyPath(keyPath, value).isFound) return "keyPathInvalid";
  return field(target, "autoIncrement") === true
    ? "keyInject"
    : "keyPathNoValue";
}

function dataError(site: Site): IDBErrorCode {
  const { owner, member, args } = site;
  if (owner === "IDBCursor") return cursorDataError(site);
  if (owner === "IDBObjectStore" && (member === "put" || member === "add"))
    return writeDataError(site);
  if (args[0] == null && ["get", "getKey", "delete"].includes(member))
    return "noKey";
  return "invalidKey";
}

function accessError({ member, target }: Site): IDBErrorCode {
  if (member === "createObjectStore") return "autoIncrementKeyPath";
  if (member === "createIndex") return "multiEntryArray";
  if (member === "transaction") return "emptyScope";
  return field(target, "source") instanceof IDBObjectStore
    ? "notIndex"
    : "uniqueDirection";
}

const CLASSIFIERS: Record<string, (site: Site) => IDBErrorCode | undefined> = {
  DataError: dataError,
  TransactionInactiveError: ({ target }) =>
    isFinished(target) ? "inactiveFinished" : "inactive",
  ReadOnlyError({ owner, member }) {
    if (owner !== "IDBCursor") return "readOnly";
    return member === "update" ? "readOnlyUpdate" : "readOnlyDelete";
  },
  InvalidStateError: (site) => STATE_ERRORS[site.owner]?.(site),
  NotFoundError({ owner, member }) {
    if (member === "transaction") return "storesNotFound";
    return owner === "IDBObjectStore" ? "indexNotFound" : "storeNotFound";
  },
  ConstraintError: ({ owner, member }) =>
    member === "createIndex" || owner === "IDBIndex"
      ? "indexExists"
      : "storeExists",
  InvalidAccessError: accessError,
  SyntaxError: ({ member }) =>
    member === "createObjectStore" ? "storeKeyPath" : "indexKeyPath",
};

function translate(error: unknown, site: Site, context: string): unknown {
  if (!(error instanceof Error)) return error;
  const { name, message } = error;
  if (name === "DataCloneError")
    return new DOMException(
      `${context}${message.replace("Failed to execute 'structuredClone' on 'Window': ", "")}`,
      name,
    );
  const code = CLASSIFIERS[name]?.(site);
  return code == null ? error : idbError(code, context);
}

function checkDirection([, direction]: Array<unknown>, context: string): void {
  if (direction !== undefined && !DIRECTIONS.has(String(direction)))
    throw idbError(
      "enumValue",
      context,
      String(direction),
      "IDBCursorDirection",
    );
}

function checkCount([, count]: Array<unknown>, context: string): void {
  if (count !== undefined)
    enforceRange(count, context, "unsigned long", MAX_UNSIGNED_LONG);
}

const CHECKS: Record<string, Check> = {
  open([, version], context) {
    if (version === undefined) return;
    const type = "unsigned long long";
    if (enforceRange(version, context, type, Number.MAX_SAFE_INTEGER) === 0)
      throw idbError("versionZero", context);
  },
  transaction([, mode, options], context) {
    if (
      mode !== undefined &&
      mode !== "versionchange" &&
      !MODES.has(String(mode))
    )
      throw idbError("enumValue", context, String(mode), "IDBTransactionMode");
    checkDurability(options, context);
    if (mode === "versionchange") throw idbError("upgradeMode", context);
  },
  openCursor: checkDirection,
  openKeyCursor: checkDirection,
  getAll: checkCount,
  getAllKeys: checkCount,
  advance([count], context) {
    if (enforceRange(count, context, "unsigned long", MAX_UNSIGNED_LONG) === 0)
      throw idbError("advanceZero", context);
  },
};

function precheck({ owner, member, args }: Site, context: string): void {
  const required = REQUIRED[owner]?.[member] ?? 0;
  if (args.length < required)
    throw missingArguments(context, required, args.length);
  CHECKS[member]?.(args, context);
}

function wrapMethods(
  prototype: object,
  owner: string,
  names: Array<string>,
): void {
  for (const member of names) {
    const original: unknown = Reflect.get(prototype, member);
    if (typeof original !== "function") continue;
    const context = executing(member, owner);
    Object.defineProperty(prototype, member, {
      configurable: true,
      writable: true,
      value(this: unknown, ...args: Array<unknown>): unknown {
        const site = { owner, member, target: this, args };
        precheck(site, context);
        try {
          return forStorage((): unknown => Reflect.apply(original, this, args));
        } catch (error) {
          throw translate(error, site, context);
        }
      },
    });
  }
}

function wrapAccessor(
  prototype: object,
  member: string,
  kind: "get" | "set",
  wrap: (original: Method) => Method,
): void {
  const descriptor = Object.getOwnPropertyDescriptor(prototype, member);
  const original: unknown =
    descriptor == null ? undefined : Reflect.get(descriptor, kind);
  if (typeof original !== "function")
    throw new TypeError(`fake-indexeddb has no ${kind}ter for ${member}`);
  Object.defineProperty(prototype, member, {
    ...descriptor,
    [kind]: wrap(original as Method),
  });
}

function guardSetter(prototype: object, owner: string): void {
  const context = setting("name", owner);
  wrapAccessor(
    prototype,
    "name",
    "set",
    (original) =>
      function (this: unknown, value: unknown): void {
        const site = { owner, member: "name", target: this, args: [value] };
        try {
          Reflect.apply(original, this, [value]);
        } catch (error) {
          throw translate(error, site, context);
        }
      },
  );
}

function requestError(request: object, error: unknown): unknown {
  if (!(error instanceof Error)) return error;
  if (error.name === "AbortError")
    return idbError(
      request instanceof IDBOpenDBRequest ? "upgradeAborted" : "requestAborted",
    );
  const open = opened.get(request);
  if (open == null || error.name !== "VersionError") return error;
  const databases = field(open.factory, "_databases") as Map<
    string,
    { version: number }
  >;
  const existing = databases.get(open.name)?.version ?? 0;
  return idbError("lowerVersion", "", open.version, existing);
}

function guardRequest(): void {
  const { prototype } = IDBRequest;
  for (const member of ["result", "error"]) {
    const context = reading(member, "IDBRequest");
    wrapAccessor(
      prototype,
      member,
      "get",
      (original) =>
        function (this: unknown): unknown {
          const site = { owner: "IDBRequest", member, target: this, args: [] };
          try {
            return Reflect.apply(original, this, []);
          } catch (error) {
            throw translate(error, site, context);
          }
        },
    );
  }
  const errors = new WeakMap<object, unknown>();
  Object.defineProperty(prototype, "_error", {
    configurable: true,
    get(this: object): unknown {
      return errors.get(this);
    },
    set(this: object, value: unknown): void {
      const error = requestError(this, value);
      const transaction = field(this, "transaction");
      if (error instanceof Error && transaction instanceof IDBTransaction)
        failures.set(transaction, error);
      errors.set(this, error);
    },
  });
}

function trackOpen(): void {
  const open = Reflect.get(IDBFactory.prototype, "open") as Method;
  Object.defineProperty(IDBFactory.prototype, "open", {
    configurable: true,
    writable: true,
    value(this: object, ...args: Array<unknown>): unknown {
      const request = new Object(Reflect.apply(open, this, args));
      opened.set(request, {
        factory: this,
        name: String(args[0]),
        version: Math.trunc(Number(args[1] ?? 1)),
      });
      return request;
    },
  });
}

export function translateErrors(): void {
  trackOpen();
  wrapMethods(IDBFactory.prototype, "IDBFactory", [
    "open",
    "deleteDatabase",
    "cmp",
  ]);
  wrapMethods(IDBDatabase.prototype, "IDBDatabase", [
    "createObjectStore",
    "deleteObjectStore",
    "transaction",
  ]);
  wrapMethods(IDBTransaction.prototype, "IDBTransaction", [
    "objectStore",
    "abort",
    "commit",
  ]);
  wrapMethods(IDBObjectStore.prototype, "IDBObjectStore", [
    ...READS,
    "put",
    "add",
    "delete",
    "clear",
    "index",
    "createIndex",
    "deleteIndex",
  ]);
  wrapMethods(IDBIndex.prototype, "IDBIndex", READS);
  wrapMethods(IDBCursor.prototype, "IDBCursor", [
    "advance",
    "continue",
    "continuePrimaryKey",
    "update",
    "delete",
  ]);
  guardSetter(IDBObjectStore.prototype, "IDBObjectStore");
  guardSetter(IDBIndex.prototype, "IDBIndex");
  guardRequest();
  guardKeyRange(IDBKeyRange);
}
