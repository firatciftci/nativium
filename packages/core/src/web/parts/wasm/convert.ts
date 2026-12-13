export type Callable = (...args: Array<unknown>) => unknown;

const VALUE_TYPES = new Map([
  ["i32", "i32"],
  ["i64", "i64"],
  ["f32", "f32"],
  ["f64", "f64"],
  ["v128", "v128"],
  ["externref", "ref null extern"],
  ["anyfunc", "ref null func"],
  ["funcref", "ref null func"],
  ["anyref", "ref null any"],
  ["eqref", "ref null eq"],
  ["i31ref", "ref null i31"],
  ["structref", "ref null struct"],
  ["arrayref", "ref null array"],
  ["exnref", "ref null exn"],
]);

const TABLE_NAMES = new Map([
  ["ref null func", "funcref"],
  ["ref null extern", "externref"],
]);

export function isObject(value: unknown): value is object {
  return (
    (typeof value === "object" && value !== null) || typeof value === "function"
  );
}

export function incompatible(): TypeError {
  return new TypeError("type incompatibility when transforming from/to JS");
}

export function toNumber(value: unknown): number {
  if (typeof value === "bigint")
    throw new TypeError("Cannot convert a BigInt value to a number");
  return Number(value);
}

function primitiveOf(value: object): unknown {
  const exotic: unknown = Reflect.get(value, Symbol.toPrimitive);
  const methods =
    exotic == null
      ? [Reflect.get(value, "valueOf"), Reflect.get(value, "toString")]
      : [exotic];
  for (const method of methods) {
    if (typeof method !== "function") continue;
    const result: unknown = Reflect.apply(method as Callable, value, [
      "number",
    ]);
    if (!isObject(result)) return result;
  }
  throw new TypeError("Cannot convert object to primitive value");
}

export function toBigInt(value: unknown): bigint {
  const primitive = isObject(value) ? primitiveOf(value) : value;
  if (typeof primitive === "number")
    throw new TypeError(`Cannot convert ${primitive} to a BigInt`);
  if (primitive == null)
    throw new TypeError(`Cannot convert ${String(primitive)} to a BigInt`);
  if (typeof primitive === "symbol")
    throw new TypeError("Cannot convert a Symbol value to a BigInt");
  return BigInt.asIntN(64, BigInt(primitive as string | bigint | boolean));
}

export function enforceRange(
  value: unknown,
  context: string,
  property: string,
  upper: number,
): number {
  const number = toNumber(value);
  if (!Number.isFinite(number))
    throw new TypeError(
      `${context}: Property '${property}' must be convertible to a valid number`,
    );
  const integer = Math.trunc(number);
  if (integer < 0)
    throw new TypeError(
      `${context}: Property '${property}' must be non-negative`,
    );
  if (integer > 0xff_ff_ff_ff)
    throw new TypeError(
      `${context}: Property '${property}' must be in the unsigned long range`,
    );
  if (integer > upper)
    throw new RangeError(
      `${context}: Property '${property}': value ${integer} is above the upper bound ${upper}`,
    );
  return integer;
}

export function toIndex(value: unknown, context: string): number {
  const number = toNumber(value);
  if (!Number.isFinite(number) || number < 0 || number > 0xff_ff_ff_ff)
    throw new TypeError(
      `${context}: Argument 0 must be convertible to a valid number`,
    );
  return Math.trunc(number);
}

export function valueTypeName(text: unknown): string | null {
  if (text === undefined) return null;
  if (typeof text === "symbol")
    throw new TypeError("Cannot convert a Symbol value to a string");
  return VALUE_TYPES.get(String(text)) ?? null;
}

export function tableTypeName(type: string): string {
  return TABLE_NAMES.get(type) ?? type;
}

export function defaultValue(type: string): unknown {
  if (type === "i64") return 0n;
  if (type === "ref null extern") return undefined;
  if (type.startsWith("ref")) return null;
  return 0;
}
