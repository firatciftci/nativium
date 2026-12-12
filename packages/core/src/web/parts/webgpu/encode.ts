import type { Wire } from "./wire.ts";
import { ENUMS } from "./idl.ts";

export type Dict = Record<string, unknown>;

export const UNDEFINED_U32 = 0xff_ff_ff_ff;

export function num(dict: Dict, key: string, fallback = 0): number {
  const value = dict[key];
  return typeof value === "number" ? value : fallback;
}

export function text(dict: Dict, key: string): string | undefined {
  const value = dict[key];
  return typeof value === "string" ? value : undefined;
}

export function sub(dict: Dict, key: string): Dict | undefined {
  const value = dict[key];
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Dict)
    : undefined;
}

export function list(dict: Dict, key: string): Array<unknown> {
  const value = dict[key];
  return Array.isArray(value) ? value : [];
}

export function enumValue(name: string, value: unknown): number {
  return typeof value === "string" ? (ENUMS[name]?.[value] ?? 0) : 0;
}

export function enumName(name: string, value: number): string {
  const entries = Object.entries(ENUMS[name] ?? {});
  return entries.find(([, found]) => found === value)?.[0] ?? "";
}

function shape(
  value: unknown,
  keys: Array<string>,
  fallbacks: Array<number>,
  rule: [string, number, string],
  where: string,
): Array<number> {
  if (Array.isArray(value)) {
    const [name, minimum, wording] = rule;
    if (value.length > keys.length || value.length < minimum)
      throw new TypeError(
        `${where}A sequence of number used as a ${name} must have ${wording} elements.`,
      );
    return keys.map(
      (_, index) =>
        (value[index] as number | undefined) ?? fallbacks[index] ?? 0,
    );
  }
  const dict = (value ?? {}) as Dict;
  return keys.map((key, index) => num(dict, key, fallbacks[index] ?? 0));
}

export function extent(value: unknown, where = ""): Array<number> {
  return shape(
    value,
    ["width", "height", "depthOrArrayLayers"],
    [0, 1, 1],
    ["GPUExtent3D", 1, "between 1 and 3"],
    where,
  );
}

export function origin2D(value: unknown, where = ""): Array<number> {
  return shape(
    value,
    ["x", "y"],
    [0, 0],
    ["GPUOrigin2D", 0, "at most 2"],
    where,
  );
}

export function origin3D(value: unknown, where = ""): Array<number> {
  return shape(
    value,
    ["x", "y", "z"],
    [0, 0, 0],
    ["GPUOrigin3D", 0, "at most 3"],
    where,
  );
}

export function color(value: unknown, where = ""): Array<number> {
  if (Array.isArray(value)) {
    if (value.length !== 4)
      throw new TypeError(
        `${where}A sequence of number used as a GPUColor must have exactly 4 elements.`,
      );
    return value as Array<number>;
  }
  const dict = (value ?? {}) as Dict;
  return ["r", "g", "b", "a"].map((key) => num(dict, key));
}

export function writeExtent(wire: Wire, value: unknown, where = ""): void {
  for (const item of extent(value, where)) wire.number(item);
}

export function writeOrigin(wire: Wire, value: unknown, where = ""): void {
  for (const item of origin3D(value, where)) wire.number(item);
}

export function writeOptional(wire: Wire, value: unknown): void {
  wire.number(typeof value === "number" ? value : UNDEFINED_U32);
}

export function writeEntryPoint(wire: Wire, value: unknown): void {
  wire.bool(typeof value === "string");
  wire.string(typeof value === "string" ? value : "");
}

export function writeConstants(wire: Wire, value: unknown): void {
  const entries = Object.entries((value ?? {}) as Record<string, number>);
  wire.number(entries.length);
  for (const [key, item] of entries) {
    wire.string(key);
    wire.number(item);
  }
}
