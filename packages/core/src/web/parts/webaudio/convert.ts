import { DOMException, missingArguments } from "#web/events";

export const FLOAT_MAX = 3.4028234663852886e38;

export function executing(method: string, owner: string): string {
  return `Failed to execute '${method}' on '${owner}': `;
}

export function setting(attribute: string, owner: string): string {
  return `Failed to set the '${attribute}' property on '${owner}': `;
}

export function constructing(owner: string): string {
  return `Failed to construct '${owner}': `;
}

export function reading(
  where: string,
  key: string,
  dictionary: string,
): string {
  return `${where}Failed to read the '${key}' property from '${dictionary}': `;
}

export function double(value: unknown, where: string): number {
  const number = Number(value);
  if (!Number.isFinite(number))
    throw new TypeError(`${where}The provided double value is non-finite.`);
  return number;
}

export function float(value: unknown, where: string): number {
  const number = Number(value);
  if (!Number.isFinite(number))
    throw new TypeError(`${where}The provided float value is non-finite.`);
  const rounded = Math.fround(number);
  if (!Number.isFinite(rounded))
    throw new TypeError(
      `${where}The provided float value is outside the range of values that can be represented as a float.`,
    );
  return rounded;
}

export function unsignedLong(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  const truncated = Math.trunc(number);
  return ((truncated % 2 ** 32) + 2 ** 32) % 2 ** 32;
}

export function atLeast(
  present: number,
  required: number,
  owner: string,
  method?: string,
): void {
  if (present < required)
    throw missingArguments(owner, required, present, method);
}

export function enumValue<T extends string>(
  value: unknown,
  values: ReadonlyArray<T>,
  type: string,
  where: string,
): T {
  const text = String(value);
  const match = values.find((candidate) => candidate === text);
  if (match == null)
    throw new TypeError(
      `${where}The provided value '${text}' is not a valid enum value of type ${type}.`,
    );
  return match;
}

export function dictionary(
  value: unknown,
  where: string,
  name: string,
): Record<string, unknown> {
  if (value == null) return {};
  if (typeof value !== "object" && typeof value !== "function")
    throw new TypeError(`${where}The provided value is not of type '${name}'.`);
  return value as Record<string, unknown>;
}

export function sequence<T>(
  value: unknown,
  where: string,
  convert: (item: unknown) => T,
): Array<T> {
  if (
    value == null ||
    (typeof value !== "object" && typeof value !== "function") ||
    typeof (value as { [Symbol.iterator]?: unknown })[Symbol.iterator] !==
      "function"
  )
    throw new TypeError(
      `${where}The provided value cannot be converted to a sequence.`,
    );
  const items: Array<T> = Array.from(value as Iterable<unknown>, (item) =>
    convert(item),
  );
  return items;
}

export function required(
  options: Record<string, unknown>,
  key: string,
  where: string,
  name: string,
): unknown {
  const value = options[key];
  if (value === undefined)
    throw new TypeError(
      `${reading(where, key, name)}Required member is undefined.`,
    );
  return value;
}

export function notSupported(message: string): DOMException {
  return new DOMException(message, "NotSupportedError");
}

export function indexSize(message: string): DOMException {
  return new DOMException(message, "IndexSizeError");
}

export function invalidState(message: string): DOMException {
  return new DOMException(message, "InvalidStateError");
}

export function invalidAccess(message: string): DOMException {
  return new DOMException(message, "InvalidAccessError");
}

export function notType(where: string, index: number, type: string): TypeError {
  return new TypeError(`${where}parameter ${index} is not of type '${type}'.`);
}

export function float32Array(
  value: unknown,
  where: string,
  index: number,
): Float32Array {
  if (!(value instanceof Float32Array))
    throw notType(where, index, "Float32Array");
  return value;
}

export function checkRate(
  rate: number,
  where: string,
  label = "sample rate",
): void {
  if (!(rate >= 3000 && rate <= 768_000))
    throw notSupported(
      `${where}The ${label} provided (${rate}) is outside the range [3000, 768000].`,
    );
}

export function checkChannels(channels: number, where: string): void {
  if (channels < 1 || channels > 32)
    throw notSupported(
      `${where}The number of channels provided (${channels}) is outside the range [1, 32].`,
    );
}

export function checkLength(length: number, where: string): void {
  if (length < 1)
    throw notSupported(
      `${where}The number of frames provided (${length}) is less than or equal to the minimum bound (0).`,
    );
}

export function checkFrames(length: number, where: string): void {
  if (length < 1)
    throw notSupported(
      `${where}The number of frames provided (${length}) is less than the minimum bound (1).`,
    );
}
