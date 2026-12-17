import { Blob as WebBlob } from "#web/form-data";
import type { Descriptor, WireType } from "./types.ts";

function show(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "bigint") return `${value}n`;
  if (value === null || typeof value !== "object") return String(value);
  return Array.isArray(value) ? "an array" : "an object";
}

function list(values: Array<string>): string {
  const quoted = values.map((value) => JSON.stringify(value));
  if (quoted.length < 3) return quoted.join(" or ");
  return `${quoted.slice(0, -1).join(", ")}, or ${quoted.at(-1)}`;
}

const VIEWS = new Set([
  "Uint8Array",
  "Int8Array",
  "Uint8ClampedArray",
  "Uint16Array",
  "Int16Array",
  "Uint32Array",
  "Int32Array",
  "Float32Array",
  "Float64Array",
  "BigInt64Array",
  "BigUint64Array",
  "DataView",
]);

function recordProblem(
  types: Descriptor["types"],
  name: string,
  value: object,
): string | null {
  const fields = types.records[name] ?? [];
  for (const field of fields) {
    const found = problem(types, field.type, Reflect.get(value, field.name));
    if (found != null) return `.${field.name} ${found}`;
  }
  return null;
}

export function problem(
  types: Descriptor["types"],
  wire: WireType,
  value: unknown,
): string | null {
  const expect = (wanted: string): string =>
    `must be ${wanted}, got ${show(value)}`;
  let type = wire;
  while (type.kind === "optional") {
    if (value == null) return null;
    type = type.inner;
  }
  switch (type.kind) {
    case "number": {
      return typeof value === "number" ? null : expect("a number");
    }
    case "int": {
      return Number.isSafeInteger(value) &&
        (value as number) >= -0x80_00_00_00 &&
        (value as number) <= 0x7f_ff_ff_ff
        ? null
        : expect("a 32-bit integer");
    }
    case "bigint": {
      return typeof value === "bigint" ? null : expect("a bigint");
    }
    case "boolean": {
      return typeof value === "boolean" ? null : expect("a boolean");
    }
    case "string": {
      return typeof value === "string" ? null : expect("a string");
    }
    case "void":
    case "unknown": {
      return null;
    }
    case "date": {
      return value instanceof Date ? null : expect("a Date");
    }
    case "url": {
      return typeof value === "string" || value instanceof URL
        ? null
        : expect("a URL");
    }
    case "blob":
    case "file": {
      return value instanceof Blob || value instanceof WebBlob
        ? null
        : expect(`a ${type.kind === "file" ? "File" : "Blob"}`);
    }
    case "element":
    case "node": {
      return value instanceof Element
        ? null
        : expect(type.kind === "node" ? "an Element" : "an HTMLElement");
    }
    case "signal": {
      return value == null || value instanceof AbortSignal
        ? null
        : expect("an AbortSignal");
    }
    case "callback": {
      return typeof value === "function" ? null : expect("a function");
    }
    case "buffer": {
      if (type.view === "ArrayBuffer")
        return Object.prototype.toString.call(value) === "[object ArrayBuffer]"
          ? null
          : expect("an ArrayBuffer");
      return ArrayBuffer.isView(value) &&
        (!VIEWS.has(type.view) || value.constructor.name === type.view)
        ? null
        : expect(`a ${type.view}`);
    }
    case "enum": {
      const values = types.enums[type.name] ?? [];
      return typeof value === "string" && values.includes(value)
        ? null
        : expect(list(values));
    }
    case "record": {
      if (typeof value !== "object" || value == null)
        return expect("an object");
      return recordProblem(types, type.name, value);
    }
    case "union": {
      const union = types.unions[type.name];
      if (typeof value !== "object" || value == null || union == null)
        return expect("an object");
      const tag: unknown = Reflect.get(value, union.tag);
      const variant = union.variants.find((each) => each.value === tag);
      if (variant == null)
        return `.${union.tag} must be ${list(union.variants.map((each) => each.value))}, got ${show(tag)}`;
      return recordProblem(types, variant.record, value);
    }
    case "object": {
      return typeof value === "object" && value != null
        ? null
        : expect(`a ${type.name}`);
    }
    case "array": {
      if (!Array.isArray(value)) return expect("an array");
      for (const [index, item] of value.entries()) {
        const found = problem(types, type.item, item);
        if (found != null) return `[${index}] ${found}`;
      }
      return null;
    }
    case "map": {
      if (typeof value !== "object" || value == null || Array.isArray(value))
        return expect("an object");
      for (const [key, item] of Object.entries(value)) {
        const found = problem(types, type.value, item);
        if (found != null) return `[${JSON.stringify(key)}] ${found}`;
      }
      return null;
    }
    case "stream": {
      return null;
    }
    default: {
      return null;
    }
  }
}

export function checkArguments(
  descriptor: Descriptor,
  member: string,
  params: Array<{ name: string; type: WireType; optional: boolean }>,
  args: ArrayLike<unknown>,
): void {
  for (const [index, param] of params.entries()) {
    const value = args[index];
    if (value === undefined && param.optional) continue;
    const found = problem(descriptor.types, param.type, value);
    if (found != null)
      throw new TypeError(
        `${descriptor.name}.${member}: argument ${index + 1} (${param.name}) ${found}`,
      );
  }
}
