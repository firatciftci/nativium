import type { Callable } from "./convert.ts";
import type { FuncType, Runtime } from "./runtime.ts";

const EXTERN = "ref null extern";
const STRING = "ref extern";
const CODES = "ref null i16-array";

export const STRING_BUILTINS = new Map<string, FuncType>([
  ["cast", { params: [EXTERN], results: [STRING] }],
  ["test", { params: [EXTERN], results: ["i32"] }],
  ["fromCharCodeArray", { params: [CODES, "i32", "i32"], results: [STRING] }],
  ["intoCharCodeArray", { params: [EXTERN, CODES, "i32"], results: ["i32"] }],
  ["fromCharCode", { params: ["i32"], results: [STRING] }],
  ["fromCodePoint", { params: ["i32"], results: [STRING] }],
  ["charCodeAt", { params: [EXTERN, "i32"], results: ["i32"] }],
  ["codePointAt", { params: [EXTERN, "i32"], results: ["i32"] }],
  ["length", { params: [EXTERN], results: ["i32"] }],
  ["concat", { params: [EXTERN, EXTERN], results: [STRING] }],
  ["substring", { params: [EXTERN, "i32", "i32"], results: [STRING] }],
  ["equals", { params: [EXTERN, EXTERN], results: ["i32"] }],
  ["compare", { params: [EXTERN, EXTERN], results: ["i32"] }],
]);

function offset(value: unknown): number {
  return Number(value) >>> 0;
}

export function stringBuiltins(runtime: Runtime): Map<string, Callable> {
  const text = (value: unknown): string =>
    typeof value === "string" ? value : runtime.trap("illegal cast");
  const array = (value: unknown, start: number, count: number): number => {
    if (value === null) runtime.trap("dereferencing a null pointer");
    const handle = runtime.gcHandle(value) ?? runtime.trap("illegal cast");
    if (start + count > runtime.arrayLength(handle))
      runtime.trap("array element access out of bounds");
    return handle;
  };
  const at = (value: unknown, index: unknown): [string, number] => {
    const string = text(value);
    const position = offset(index);
    if (position >= string.length) runtime.trap("string offset out of bounds");
    return [string, position];
  };
  const builtins: Record<string, Callable> = {
    cast: (value) => text(value),
    test: (value) => (typeof value === "string" ? 1 : 0),
    fromCharCodeArray: (value, start, end) => {
      const from = offset(start);
      const count = offset(end) - from;
      if (value !== null && count < 0)
        runtime.trap("array element access out of bounds");
      return runtime.arrayText(array(value, from, count), from, count);
    },
    intoCharCodeArray: (value, target, start) => {
      const string = text(value);
      const handle = array(target, offset(start), string.length);
      runtime.setArrayText(handle, offset(start), string);
      return string.length;
    },
    fromCharCode: (code) => String.fromCharCode(offset(code)),
    fromCodePoint: (code) => {
      const point = offset(code);
      if (point > 0x10_ff_ff) runtime.trap(`Invalid code point ${point}`);
      return String.fromCodePoint(point);
    },
    charCodeAt: (value, index) => {
      const [string, position] = at(value, index);
      return string.charCodeAt(position);
    },
    codePointAt: (value, index) => {
      const [string, position] = at(value, index);
      return string.codePointAt(position);
    },
    length: (value) => text(value).length,
    concat: (first, second) => text(first) + text(second),
    substring: (value, start, end) => {
      const string = text(value);
      const from = offset(start);
      const to = offset(end);
      return from > string.length || to < from ? "" : string.slice(from, to);
    },
    equals: (first, second) => {
      if (first !== null) text(first);
      if (second !== null) text(second);
      return first === second ? 1 : 0;
    },
    compare: (first, second) => {
      const a = text(first);
      const b = text(second);
      if (a === b) return 0;
      return a < b ? -1 : 1;
    },
  };
  return new Map(Object.entries(builtins));
}
