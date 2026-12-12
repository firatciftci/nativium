import type { IdlType } from "./idl.ts";
import { DICTIONARIES, ENUMS, OPERATIONS } from "./idl.ts";

const interfaces = new Map<string, (value: unknown) => boolean>();

export function registerInterface(
  name: string,
  isMatch: (value: unknown) => boolean,
): void {
  interfaces.set(name, isMatch);
}

function fail(where: string, message: string): never {
  throw new TypeError(`${where}${message}`);
}

const RANGES: Record<string, [number, number]> = {
  byte: [-128, 127],
  octet: [0, 255],
  short: [-32_768, 32_767],
  "unsigned short": [0, 65_535],
  long: [-2_147_483_648, 2_147_483_647],
  "unsigned long": [0, 4_294_967_295],
  "long long": [-Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
  "unsigned long long": [0, Number.MAX_SAFE_INTEGER],
};

function toNumber(value: unknown, where: string): number {
  if (typeof value === "symbol" || typeof value === "bigint")
    fail(where, "Cannot convert value to a number.");
  return Number(value);
}

function integer(
  value: unknown,
  name: string,
  mode: string,
  where: string,
): number {
  const [low, high] = RANGES[name] ?? [0, 0];
  const number = toNumber(value, where);
  if (mode === "E") {
    if (!Number.isFinite(number))
      fail(where, `Value is not of type '${name}'.`);
    const truncated = Math.trunc(number);
    if (truncated < low || truncated > high)
      fail(where, `Value is outside the '${name}' value range.`);
    return truncated + 0;
  }
  if (mode === "C") {
    if (Number.isNaN(number)) return 0;
    const clamped = Math.min(Math.max(number, low), high);
    const floor = Math.floor(clamped);
    const rounded =
      clamped - floor === 0.5 ? floor + (floor % 2) : Math.round(clamped);
    return rounded + 0;
  }
  if (!Number.isFinite(number)) return 0;
  const span = high - low + 1;
  const wrapped = ((Math.trunc(number) % span) + span) % span;
  return wrapped > high ? wrapped - span : wrapped;
}

function number(
  value: unknown,
  name: string,
  mode: string,
  where: string,
): number {
  if (Object.hasOwn(RANGES, name)) return integer(value, name, mode, where);
  const converted = toNumber(value, where);
  if (!name.startsWith("unrestricted") && !Number.isFinite(converted))
    fail(where, `The provided ${name} value is non-finite.`);
  return name.endsWith("float") ? Math.fround(converted) : converted;
}

function string(value: unknown, where: string): string {
  if (typeof value === "symbol")
    fail(where, "Cannot convert a Symbol value to a string.");
  const text = String(value);
  return text.isWellFormed() ? text : text.toWellFormed();
}

function isObject(value: unknown): value is object {
  return (
    (typeof value === "object" && value !== null) || typeof value === "function"
  );
}

function isIterable(value: object): value is Iterable<unknown> {
  return typeof Reflect.get(value, Symbol.iterator) === "function";
}

function buffer(value: unknown, name: string, where: string): unknown {
  if (name === "Uint32Array") {
    if (!(value instanceof Uint32Array))
      fail(where, "The provided value is not of type 'Uint32Array'.");
    return value;
  }
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return value;
  if (
    typeof SharedArrayBuffer === "function" &&
    value instanceof SharedArrayBuffer
  )
    return value;
  return fail(
    where,
    "The provided value is not of type '(ArrayBuffer or ArrayBufferView)'.",
  );
}

function defaultValue(
  type: IdlType,
  fallback: unknown,
  where: string,
): unknown {
  if (Array.isArray(fallback)) return [];
  if (typeof fallback === "object" && fallback !== null)
    return convert(type, undefined, where);
  return fallback;
}

const BLINK_NAMES: Record<string, string> = {
  GPUCopyExternalImageDestInfo: "GPUTexelCopyTextureInfo",
  GPUCopyExternalImageSourceInfo: "GPUImageCopyExternalImage",
};

function dictionary(name: string, value: unknown, where: string): unknown {
  const shown = BLINK_NAMES[name] ?? name;
  if (value != null && !isObject(value))
    fail(where, `The provided value is not of type '${shown}'.`);
  const result: Record<string, unknown> = {};
  const members = DICTIONARIES[name] ?? [];
  for (const [member, type, required, fallback] of members) {
    const raw: unknown = value == null ? undefined : Reflect.get(value, member);
    if (raw === undefined) {
      if (required === 1)
        fail(
          where,
          `Failed to read the '${member}' property from '${shown}': Required member is undefined.`,
        );
      const filled = defaultValue(type, fallback, where);
      if (filled !== undefined) result[member] = filled;
      continue;
    }
    result[member] = convert(
      type,
      raw,
      `${where}Failed to read the '${member}' property from '${shown}': `,
    );
  }
  return result;
}

function objectMember(
  kinds: (kind: string) => Array<IdlType>,
  value: object,
): IdlType | undefined {
  const isBuffer = value instanceof ArrayBuffer || ArrayBuffer.isView(value);
  return (
    kinds("i").find(
      (type) => interfaces.get(String(type[1]))?.(value) === true,
    ) ??
    (isBuffer ? kinds("x")[0] : undefined) ??
    (isIterable(value) ? kinds("q")[0] : undefined) ??
    kinds("d")[0]
  );
}

function union(
  types: ReadonlyArray<IdlType>,
  value: unknown,
  where: string,
): unknown {
  const kinds = (kind: string): Array<IdlType> =>
    types.filter((type) => type[0] === kind);
  if (value === undefined && kinds("0").length > 0) return undefined;
  const [dictionaryType] = kinds("d");
  if (value == null && dictionaryType != null)
    return convert(dictionaryType, value, where);
  if (isObject(value)) {
    const found = objectMember(kinds, value);
    if (found != null) return convert(found, value, where);
  }
  const [booleanType] = kinds("b");
  if (typeof value === "boolean" && booleanType != null) return value;
  const [numberType] = kinds("n");
  if (typeof value === "number" && numberType != null)
    return convert(numberType, value, where);
  const [textType] = [...kinds("s"), ...kinds("e")];
  if (textType != null) return convert(textType, value, where);
  if (numberType != null) return convert(numberType, value, where);
  if (booleanType != null) return Boolean(value);
  if (types.every((type) => type[0] === "i"))
    fail(
      where,
      `The provided value is not of type '(${types
        .map((type) => String(type[1]))
        .toSorted((a, b) => a.localeCompare(b))
        .join(" or ")})'.`,
    );
  return fail(where, "The provided value is not of any accepted type.");
}

function enumeration(name: string, value: unknown, where: string): string {
  const text = string(value, where);
  if (!Object.hasOwn(ENUMS[name] ?? {}, text))
    fail(
      where,
      `The provided value '${text}' is not a valid enum value of type ${name}.`,
    );
  return text;
}

function record(
  type: IdlType,
  value: unknown,
  where: string,
): Record<string, unknown> {
  if (value == null) return {};
  if (!isObject(value))
    fail(where, "The provided value is not of type 'record'.");
  const result: Record<string, unknown> = {};
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") continue;
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (descriptor?.enumerable !== true) continue;
    result[key] = convert(type, Reflect.get(value, key), where);
  }
  return result;
}

export function convert(type: IdlType, value: unknown, where: string): unknown {
  const [kind, detail, mode] = type;
  switch (kind) {
    case "n": {
      return number(value, String(detail), String(mode), where);
    }
    case "b": {
      return Boolean(value);
    }
    case "s": {
      return string(value, where);
    }
    case "e": {
      return enumeration(String(detail), value, where);
    }
    case "d": {
      return dictionary(String(detail), value, where);
    }
    case "i": {
      if (interfaces.get(String(detail))?.(value) !== true)
        fail(where, `Failed to convert value to '${String(detail)}'.`);
      return value;
    }
    case "q": {
      if (!isObject(value) || !isIterable(value))
        fail(where, "The provided value cannot be converted to a sequence.");
      return Array.from(value, (item) =>
        convert(detail as IdlType, item, where),
      );
    }
    case "r": {
      return record(detail as IdlType, value, where);
    }
    case "u": {
      return union(detail as ReadonlyArray<IdlType>, value, where);
    }
    case "?": {
      return value == null ? null : convert(detail as IdlType, value, where);
    }
    case "x": {
      return buffer(value, String(detail), where);
    }
    case "0": {
      return undefined;
    }
    default: {
      return value;
    }
  }
}

export function convertArguments(
  owner: string,
  name: string,
  values: ArrayLike<unknown>,
): Array<unknown> {
  const where = `Failed to execute '${name}' on '${owner}': `;
  const signature = OPERATIONS[owner]?.[name] ?? [];
  const required = signature.filter(([, optional]) => optional === 0).length;
  if (values.length < required)
    fail(
      where,
      `${required} argument${required === 1 ? "" : "s"} required, but only ${values.length} present.`,
    );
  const result: Array<unknown> = [];
  for (const [index, [type, , fallback]] of signature.entries()) {
    const value = values[index];
    if (value === undefined && fallback !== undefined) {
      result.push(
        typeof fallback === "object" && fallback !== null
          ? convert(type, undefined, where)
          : fallback,
      );
      continue;
    }
    if (value === undefined && type[0] !== "d") {
      result.push(undefined);
      continue;
    }
    result.push(convert(type, value, where));
  }
  return result;
}
