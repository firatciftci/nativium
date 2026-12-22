import { DOMException } from "./events.ts";

const ERRORS = {
  invalidKey: ["DataError", "The parameter is not a valid key."],
  noKey: ["DataError", "No key or key range specified."],
  lowerGreater: ["DataError", "The lower key is greater than the upper key."],
  equalOpen: [
    "DataError",
    "The lower key and upper key are equal and one of the bounds is open.",
  ],
  inlineKey: [
    "DataError",
    "The object store uses in-line keys and the key parameter was provided.",
  ],
  outOfLineKey: [
    "DataError",
    "The object store uses out-of-line keys and has no key generator and the key parameter was not provided.",
  ],
  keyPathNoValue: [
    "DataError",
    "Evaluating the object store's key path did not yield a value.",
  ],
  keyPathInvalid: [
    "DataError",
    "Evaluating the object store's key path yielded a value that is not a valid key.",
  ],
  keyInject: [
    "DataError",
    "A generated key could not be inserted into the value.",
  ],
  updateKeyChanged: [
    "DataError",
    "The effective object store of this cursor uses in-line keys and evaluating the key path of the value parameter results in a different value than the cursor's effective key.",
  ],
  notAfterPosition: [
    "DataError",
    "The parameter is less than or equal to this cursor's position.",
  ],
  notBeforePosition: [
    "DataError",
    "The parameter is greater than or equal to this cursor's position.",
  ],
  inactive: ["TransactionInactiveError", "The transaction is not active."],
  inactiveFinished: [
    "TransactionInactiveError",
    "The transaction has finished.",
  ],
  finished: ["InvalidStateError", "The transaction has finished."],
  notActive: ["InvalidStateError", "The transaction is not active."],
  readOnly: ["ReadOnlyError", "The transaction is read-only."],
  readOnlyUpdate: [
    "ReadOnlyError",
    "The record may not be updated inside a read-only transaction.",
  ],
  readOnlyDelete: [
    "ReadOnlyError",
    "The record may not be deleted inside a read-only transaction.",
  ],
  pending: ["InvalidStateError", "The request has not finished."],
  notUpgrade: [
    "InvalidStateError",
    "The database is not running a version change transaction.",
  ],
  upgradeRunning: [
    "InvalidStateError",
    "A version change transaction is running.",
  ],
  closing: ["InvalidStateError", "The database connection is closing."],
  storeDeleted: ["InvalidStateError", "The object store has been deleted."],
  indexDeleted: [
    "InvalidStateError",
    "The index or its object store has been deleted.",
  ],
  sourceDeleted: [
    "InvalidStateError",
    "The cursor's source or effective object store has been deleted.",
  ],
  iterating: [
    "InvalidStateError",
    "The cursor is being iterated or has iterated past its end.",
  ],
  keyCursor: ["InvalidStateError", "The cursor is a key cursor."],
  storeNotFound: ["NotFoundError", "The specified object store was not found."],
  storesNotFound: [
    "NotFoundError",
    "One of the specified object stores was not found.",
  ],
  indexNotFound: ["NotFoundError", "The specified index was not found."],
  storeExists: [
    "ConstraintError",
    "An object store with the specified name already exists.",
  ],
  indexExists: [
    "ConstraintError",
    "An index with the specified name already exists.",
  ],
  keyExists: ["ConstraintError", "Key already exists in the object store."],
  notUnique: [
    "ConstraintError",
    "Unable to add key to index '%s': at least one key does not satisfy the uniqueness requirements.",
  ],
  autoIncrementKeyPath: [
    "InvalidAccessError",
    "The autoIncrement option was set but the keyPath option was empty or an array.",
  ],
  multiEntryArray: [
    "InvalidAccessError",
    "The keyPath argument was an array and the multiEntry option is true.",
  ],
  emptyScope: ["InvalidAccessError", "The storeNames parameter was empty."],
  notIndex: ["InvalidAccessError", "The cursor's source is not an index."],
  uniqueDirection: [
    "InvalidAccessError",
    "The cursor's direction is not 'next' or 'prev'.",
  ],
  storeKeyPath: ["SyntaxError", "The keyPath option is not a valid key path."],
  indexKeyPath: [
    "SyntaxError",
    "The keyPath argument contains an invalid key path.",
  ],
  requestAborted: [
    "AbortError",
    "The transaction was aborted, so the request cannot be fulfilled.",
  ],
  upgradeAborted: [
    "AbortError",
    "Version change transaction was aborted in upgradeneeded event handler.",
  ],
  lowerVersion: [
    "VersionError",
    "The requested version (%s) is less than the existing version (%s).",
  ],
  openFailed: [
    "UnknownError",
    "Internal error opening backing store for indexedDB.%s.",
  ],
  deleteFailed: ["UnknownError", "Internal error deleting database."],
  arguments: ["TypeError", "%s required, but only %s present."],
  enumValue: [
    "TypeError",
    "The provided value '%s' is not a valid enum value of type %s.",
  ],
  versionZero: ["TypeError", "The version provided must not be 0."],
  outOfRange: ["TypeError", "Value is outside the '%s' value range."],
  notOfType: ["TypeError", "Value is not of type '%s'."],
  infinite: ["TypeError", "Value is infinite and not of type '%s'."],
  upgradeMode: [
    "TypeError",
    "The mode provided ('versionchange') is not one of 'readonly' or 'readwrite'.",
  ],
  advanceZero: [
    "TypeError",
    "A count argument with value 0 (zero) was supplied, must be greater than 0.",
  ],
} as const;
const REQUIRED: Record<string, number> = {
  only: 1,
  lowerBound: 1,
  upperBound: 1,
  bound: 2,
  includes: 1,
};
const guarded = new WeakSet<object>();

type Keys = {
  only: (value: unknown) => unknown;
  lowerBound: (value: unknown, isOpen?: boolean) => unknown;
};
type Range = { includes: (key: unknown) => boolean };
type Method = (this: unknown, ...args: Array<unknown>) => unknown;

export type IDBErrorCode = keyof typeof ERRORS;

export const DIRECTIONS = new Set(["next", "nextunique", "prev", "prevunique"]);
const DURABILITIES = new Set(["default", "strict", "relaxed"]);
export const MAX_UNSIGNED_LONG = 4_294_967_295;

export function executing(member: string, owner: string): string {
  return `Failed to execute '${member}' on '${owner}': `;
}

export function reading(property: string, owner: string): string {
  return `Failed to read the '${property}' property from '${owner}': `;
}

export function setting(property: string, owner: string): string {
  return `Failed to set the '${property}' property on '${owner}': `;
}

export function idbError(
  code: IDBErrorCode,
  context = "",
  ...values: Array<string | number>
): DOMException | TypeError {
  const [name, template] = ERRORS[code];
  const parts = template.split("%s");
  let message = context + (parts[0] ?? "");
  for (const [index, part] of parts.slice(1).entries())
    message += String(values[index]) + part;
  return name === "TypeError"
    ? new TypeError(message)
    : new DOMException(message, name);
}

export function missingArguments(
  context: string,
  required: number,
  present: number,
): TypeError {
  const count = `${required} ${required === 1 ? "argument" : "arguments"}`;
  return idbError("arguments", context, count, present);
}

export function enforceRange(
  value: unknown,
  context: string,
  type: string,
  max: number,
): number {
  const number = Number(value);
  if (Number.isNaN(number)) throw idbError("notOfType", context, type);
  if (!Number.isFinite(number)) throw idbError("infinite", context, type);
  const integer = Math.trunc(number);
  if (integer < 0 || integer > max) throw idbError("outOfRange", context, type);
  return integer;
}

export function checkDurability(options: unknown, context: string): void {
  if (options == null || typeof options !== "object") return;
  const durability: unknown = Reflect.get(options, "durability");
  if (durability !== undefined && !DURABILITIES.has(String(durability)))
    throw idbError(
      "enumValue",
      context + reading("durability", "IDBTransactionOptions"),
      String(durability),
      "IDBTransactionDurability",
    );
}

export function evaluateKeyPath(
  keyPath: string | Array<string>,
  value: unknown,
): { isFound: boolean; key: unknown } {
  if (Array.isArray(keyPath)) {
    const parts = keyPath.map((path) => evaluateKeyPath(path, value));
    return {
      isFound: parts.every((part) => part.isFound),
      key: parts.map((part) => part.key),
    };
  }
  let current = value;
  if (keyPath === "") return { isFound: true, key: current };
  for (const part of keyPath.split(".")) {
    if (current == null || !Reflect.has(new Object(current), part))
      return { isFound: false, key: undefined };
    current = Reflect.get(new Object(current), part);
  }
  return { isFound: true, key: current };
}

export function canInjectKey(keyPath: string, value: unknown): boolean {
  let current = value;
  const parents = keyPath.split(".").slice(0, -1);
  for (const part of parents) {
    if (typeof current !== "object" || current === null) return false;
    if (!Object.hasOwn(current, part)) return true;
    current = Reflect.get(current, part);
  }
  return typeof current === "object" && current !== null;
}

export function isKey(keys: Keys, value: unknown): boolean {
  try {
    keys.only(value);
    return true;
  } catch {
    return false;
  }
}

export function compareKeys(
  keys: Keys,
  first: unknown,
  second: unknown,
): number {
  if ((keys.only(first) as Range).includes(second)) return 0;
  return (keys.lowerBound(first, true) as Range).includes(second) ? -1 : 1;
}

export function guardKeyRange(keyRange: Keys & { prototype: object }): void {
  if (guarded.has(keyRange)) return;
  guarded.add(keyRange);
  const keys: Keys = {
    only: keyRange.only.bind(keyRange),
    lowerBound: keyRange.lowerBound.bind(keyRange),
  };
  const holders: Array<[object, Array<string>]> = [
    [keyRange, ["only", "lowerBound", "upperBound", "bound"]],
    [keyRange.prototype, ["includes"]],
  ];
  for (const [holder, names] of holders)
    for (const name of names) {
      const original = Reflect.get(holder, name) as Method;
      const context = executing(name, "IDBKeyRange");
      const required = REQUIRED[name] ?? 0;
      Object.defineProperty(holder, name, {
        configurable: true,
        writable: true,
        value(this: unknown, ...args: Array<unknown>): unknown {
          if (args.length < required)
            throw missingArguments(context, required, args.length);
          try {
            return Reflect.apply(original, this, args);
          } catch (error) {
            if (!(error instanceof Error) || error.name !== "DataError")
              throw error;
            const [lower, upper] = args;
            if (name !== "bound" || !isKey(keys, lower) || !isKey(keys, upper))
              throw idbError("invalidKey", context);
            throw idbError(
              compareKeys(keys, lower, upper) > 0
                ? "lowerGreater"
                : "equalOpen",
              context,
            );
          }
        },
      });
    }
}
