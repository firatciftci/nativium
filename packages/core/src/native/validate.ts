import type { Descriptor, SlotDescriptor, WireType } from "./types.ts";

export function show(value: unknown): string {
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

export function toInt32(value: number): number {
  return value & 0xff_ff_ff_ff;
}

export function int32(value: unknown): number {
  const int = (value as number) & 0xff_ff_ff_ff;
  if (int !== value)
    throw new TypeError(`expected a 32-bit integer, got ${show(value)}`);
  return int;
}

export function indexOf(values: Array<string>, value: unknown): number {
  const found = values.indexOf(value as string);
  if (found === -1)
    throw new TypeError(`expected ${list(values)}, got ${show(value)}`);
  return found;
}

const BLOBS = new Set(["[object Blob]", "[object File]"]);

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
      return BLOBS.has(Object.prototype.toString.call(value))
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

type Checked = Extract<SlotDescriptor, { k: "c" | "f" | "g" | "s" }>;

function label(descriptor: Descriptor, slot: SlotDescriptor): string {
  const owner = slot.owner == null || slot.k === "c" ? "" : `${slot.owner}.`;
  return `${descriptor.name}.${owner}${slot.name}`;
}

function typeAt(slot: Checked, index: number): WireType | undefined {
  return "params" in slot ? slot.params[index]?.type : slot.type;
}

function mismatch(
  descriptor: Descriptor,
  slot: Checked,
  index: number,
  value: unknown,
): TypeError | null {
  const type = typeAt(slot, index);
  const found = type == null ? null : problem(descriptor.types, type, value);
  if (found == null) return null;
  const param =
    "params" in slot
      ? `: argument ${index + 1} (${slot.params[index]?.name})`
      : "";
  return new TypeError(`${label(descriptor, slot)}${param} ${found}`);
}

export function checkArguments(
  descriptor: Descriptor,
  slot: Checked,
  args: ArrayLike<unknown>,
): void {
  const count = "params" in slot ? slot.params.length : 1;
  for (let index = 0; index < count; index += 1) {
    const error = mismatch(descriptor, slot, index, args[index]);
    if (error != null) throw error;
  }
}

export function answerError(
  descriptor: Descriptor,
  slot: Extract<SlotDescriptor, { k: "e" }>,
  answer: unknown,
  error: unknown,
): unknown {
  const found = problem(descriptor.types, slot.result, answer);
  return found == null
    ? error
    : new TypeError(`${label(descriptor, slot)}: the answer ${found}`);
}

function convertRecord(
  types: Descriptor["types"],
  name: string,
  value: object,
): object {
  const fields = types.records[name] ?? [];
  let changed: Record<string, unknown> | null = null;
  for (const field of fields) {
    const item: unknown = Reflect.get(value, field.name);
    const next = convert(types, field.type, item);
    if (Object.is(item, next)) continue;
    changed ??= {};
    changed[field.name] = next;
  }
  if (changed == null) return value;
  const out: Record<string, unknown> = { ...value };
  for (const field of fields) {
    const item: unknown = Reflect.get(value, field.name);
    if (item !== undefined) out[field.name] = item;
  }
  return Object.assign(out, changed);
}

function convertArray(
  types: Descriptor["types"],
  type: WireType,
  value: Array<unknown>,
): Array<unknown> {
  let out: Array<unknown> | null = null;
  let index = 0;
  for (const item of value) {
    const next = convert(types, type, item);
    if (!Object.is(item, next)) {
      out ??= [...value];
      out[index] = next;
    }
    index += 1;
  }
  return out ?? value;
}

function convert(
  types: Descriptor["types"],
  wire: WireType,
  value: unknown,
): unknown {
  let type = wire;
  while (type.kind === "optional") {
    if (value == null) return value;
    type = type.inner;
  }
  if (type.kind === "int") return int32(value);
  if (type.kind === "enum") {
    indexOf(types.enums[type.name] ?? [], value);
    return value;
  }
  if (type.kind === "element" || type.kind === "node") {
    if ((value as Partial<Element> | null)?.nodeType !== 1)
      throw new TypeError(`expected an Element, got ${show(value)}`);
    return value;
  }
  if (typeof value !== "object" || value == null) return value;
  switch (type.kind) {
    case "array": {
      return Array.isArray(value)
        ? convertArray(types, type.item, value)
        : value;
    }
    case "map": {
      let out: Record<string, unknown> | null = null;
      for (const [key, item] of Object.entries(value)) {
        const next = convert(types, type.value, item);
        if (Object.is(item, next)) continue;
        out ??= { ...value };
        out[key] = next;
      }
      return out ?? value;
    }
    case "record": {
      return convertRecord(types, type.name, value);
    }
    case "union": {
      const { tag, variants } = types.unions[type.name] ?? {
        tag: "",
        variants: [],
      };
      const chosen: unknown = Reflect.get(value, tag);
      const at = indexOf(
        variants.map((variant) => variant.value),
        chosen,
      );
      const next = convertRecord(types, variants[at]?.record ?? "", value);
      return next === value ? value : { ...next, [tag]: chosen };
    }
    default: {
      return value;
    }
  }
}

export function convertArguments(
  descriptor: Descriptor,
  slot: SlotDescriptor,
  args: Array<unknown>,
): Array<unknown> {
  if (!("checks" in slot) || slot.checks == null) return args;
  const out = [...args];
  for (const index of slot.checks) {
    const type = typeAt(slot, index);
    if (type == null) continue;
    try {
      const value = convert(descriptor.types, type, args[index]);
      if (index < args.length) out[index] = value;
    } catch (error) {
      throw mismatch(descriptor, slot, index, args[index]) ?? error;
    }
  }
  return out;
}

export function callChecked<Args>(
  isAsync: boolean,
  check: () => Args,
  run: (args: Args) => unknown,
): unknown {
  let args: Args;
  try {
    args = check();
  } catch (error) {
    if (isAsync) return Promise.reject(error);
    throw error;
  }
  return run(args);
}
