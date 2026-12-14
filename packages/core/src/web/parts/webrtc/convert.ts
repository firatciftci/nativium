export type Dict = Record<string, unknown>;

export function dictionary(value: unknown, type: string, prefix: string): Dict {
  if (value == null) return {};
  if (typeof value !== "object" && typeof value !== "function")
    throw new TypeError(
      `${prefix}The provided value is not of type '${type}'.`,
    );
  return value as Dict;
}

export function enumValue<T extends string>(
  value: unknown,
  allowed: ReadonlyArray<T>,
  type: string,
  prefix: string,
): T {
  const text = String(value);
  if (!allowed.includes(text as T))
    throw new TypeError(
      `${prefix}The provided value '${text}' is not a valid enum value of type ${type}.`,
    );
  return text as T;
}

export function enforceRange(
  value: unknown,
  max: number,
  type: string,
  prefix: string,
): number {
  const number = Number(value);
  if (!Number.isFinite(number))
    throw new TypeError(`${prefix}Value is not a finite number.`);
  const integer = Math.trunc(number);
  if (integer < 0 || integer > max)
    throw new TypeError(`${prefix}Value is outside the '${type}' value range.`);
  return integer;
}

export function unsignedShort(value: unknown): number {
  const number = Math.trunc(Number(value));
  return Number.isFinite(number) ? ((number % 65_536) + 65_536) % 65_536 : 0;
}

export function member(type: string, key: string, prefix: string): string {
  return `${prefix}Failed to read the '${key}' property from '${type}': `;
}

export function sequence(value: unknown, prefix: string): Array<unknown> {
  if (
    value == null ||
    typeof value !== "object" ||
    typeof (value as Iterable<unknown>)[Symbol.iterator] !== "function"
  )
    throw new TypeError(
      `${prefix}The object must have a callable @@iterator property.`,
    );
  return [...(value as Iterable<unknown>)];
}

export function stringSequence(value: unknown, prefix: string): Array<string> {
  return sequence(value, prefix).map(String);
}

export function long(value: unknown): number {
  return Int32Array.of(Number(value))[0] ?? 0;
}
