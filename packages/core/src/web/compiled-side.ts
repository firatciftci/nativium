import { ENGINE_URL } from "#dev/protocol";
import { callerTable } from "./classic-script.ts";
import { CODE_IDS } from "./runtime-path.ts";

const ORIGIN = /^[a-z][a-z0-9+.-]*:\/\/[^/]*\//iu;
const ENGINE_FILE = /^(?:intl\.js|__nativium\/(?!chunks\/).+)$/u;

function isAppAt(starts: Array<number>, address: number): boolean {
  let low = 0;
  let high = starts.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((starts[middle] ?? Infinity) <= address) low = middle + 1;
    else high = middle;
  }
  return low % 2 === 1;
}

type Code = Array<number> | "engine";

const codes = new Map<string, Code>();

function codeOf(url: string): Code | null {
  const file = url.replace(ORIGIN, "");
  if (url === ENGINE_URL || ENGINE_FILE.test(file)) return "engine";
  const idOf: unknown = Reflect.get(globalThis, Symbol.for(CODE_IDS));
  if (typeof idOf !== "function") return null;
  const id: unknown = Reflect.apply(idOf, undefined, [file]);
  const [wanted, starts] = id == null ? [] : (callerTable()?.[file] ?? []);
  return starts != null && wanted === id ? starts : null;
}

export function compiledSide(
  url: string,
  address: number,
): "engine" | "app" | null {
  const code = codes.get(url) ?? codeOf(url);
  if (code == null) return null;
  codes.set(url, code);
  return code !== "engine" && isAppAt(code, address) ? "app" : "engine";
}
