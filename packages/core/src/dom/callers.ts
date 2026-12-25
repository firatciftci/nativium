import type { SNDocument } from "#renderer";
import { nativeHost } from "#connection";
import { document } from "#renderer";
import { hasRunIn, isClaimed, realmHost } from "#web/classic-script";
import { compiledSide } from "#web/compiled-side";
import { documentRealms, inRealm } from "./realms.ts";

type CallSite = {
  getFileName: () => string | null | undefined;
  getScriptNameOrSourceURL?: () => string | null | undefined;
  getBytecodeAddress?: () => number | null;
  getLineNumber: () => number | null;
  getColumnNumber: () => number | null | undefined;
  getFunctionName: () => string | null;
  isEval: () => boolean | null;
};
type Place = { file: string; address: number | null };
type Line = Place & { name: string; position: string };

type FunctionLocation = {
  isNative: boolean;
  fileName?: string;
  virtualOffset?: number;
};

const NativeError = Error;
const { toString: sourceText } = Function.prototype as {
  toString: (this: unknown) => string;
};
const { getFunctionLocation: locationOf } = (Reflect.get(
  globalThis,
  "HermesInternal",
) ?? {}) as { getFunctionLocation?: (value: unknown) => FunctionLocation };
const LIMIT = 100;
const RUNTIME = /^node:|^InternalBytecode\.js$/u;
const ENGINE = /^.*\/(?:packages|@nativium)\/core\/(?:src|dist)\//u;

function withErrorProperty<T>(
  name: string,
  value: unknown,
  run: () => T | null,
): T | null {
  const own = Reflect.getOwnPropertyDescriptor(NativeError, name);
  const isSet = Reflect.defineProperty(NativeError, name, {
    configurable: true,
    writable: true,
    value,
  });
  if (!isSet) return null;
  try {
    return run();
  } finally {
    if (own == null) Reflect.deleteProperty(NativeError, name);
    else Reflect.defineProperty(NativeError, name, own);
  }
}

function runningLines(): { lines: Array<Line>; isWhole: boolean } | null {
  const sites = withErrorProperty("stackTraceLimit", LIMIT, () =>
    withErrorProperty(
      "prepareStackTrace",
      (_error: Error, found: Array<CallSite>) => found,
      () => new NativeError("caller").stack as unknown,
    ),
  );
  if (!Array.isArray(sites)) return null;
  const lines: Array<Line> = [];
  for (const site of sites as Array<CallSite>) {
    if (site.getLineNumber() == null) continue;
    if (site.isEval() === true) return { lines, isWhole: false };
    const column = site.getColumnNumber();
    const address = site.getBytecodeAddress?.() ?? null;
    lines.push({
      file: site.getScriptNameOrSourceURL?.() ?? site.getFileName() ?? "",
      name: site.getFunctionName() ?? "",
      address: column == null ? address : null,
      position: `${site.getLineNumber()}:${column ?? "bytecode"}:${address}`,
    });
  }
  return { lines, isWhole: sites.length < LIMIT };
}

const realmEntry: { line: Line | null } = { line: null };

function isRealmEntry({ file, position }: Line): boolean {
  realmEntry.line ??=
    inRealm(null, runningLines)?.lines.find(
      ({ name }) => name === inRealm.name,
    ) ?? null;
  return (
    realmEntry.line?.file === file && realmEntry.line.position === position
  );
}

type Callers = { nearest: Array<SNDocument> | null; isCertain: boolean };

const UNKNOWN: Callers = { nearest: null, isCertain: false };

function ownersOf(
  { file, address }: Place,
  engine: string | undefined,
  framed: Array<SNDocument>,
): Array<SNDocument> | "engine" | null {
  const side = address == null ? null : compiledSide(file, address);
  if (side === "app") return [document];
  if (side === "engine") return "engine";
  if (isClaimed(file)) return null;
  const found = framed.filter((owner) => {
    const global = documentRealms.get(owner);
    return global != null && hasRunIn(global, file);
  });
  const served = nativeHost()?.scriptSide?.(file);
  if (served === "app" || hasRunIn(globalThis, file)) found.push(document);
  if (found.length > 0) return found;
  const isEngine =
    served === "engine" || (engine != null && file.startsWith(engine));
  if (isEngine || RUNTIME.test(file)) return "engine";
  if (locationOf != null || engine == null || file === "") return null;
  return file.includes("/node_modules/") ? "engine" : [document];
}

export function owningDocuments(
  callback: unknown,
  framed: Array<SNDocument>,
): Array<SNDocument> | "engine" | null {
  if (typeof callback !== "function") return "engine";
  if (locationOf == null) {
    const text = Reflect.apply(sourceText, callback, []);
    if (text.includes("[native code]")) return "engine";
    const found = framed.filter((owner) => {
      const global = documentRealms.get(owner);
      return global != null && realmHost()?.hasSource?.(global, text) === true;
    });
    return found.length > 0 ? found : [document];
  }
  const { isNative, fileName: file, virtualOffset } = locationOf(callback);
  if (isNative) return "engine";
  if (file == null) return null;
  return virtualOffset == null && file === locationOf(inRealm).fileName
    ? "engine"
    : ownersOf({ file, address: virtualOffset ?? null }, undefined, framed);
}

export function callingDocuments(
  framed: Array<SNDocument>,
  incumbent: SNDocument | null,
): Callers {
  let running: ReturnType<typeof runningLines> = null;
  try {
    running = runningLines();
  } catch {
    return UNKNOWN;
  }
  if (running == null) return UNKNOWN;
  const { lines, isWhole } = running;
  const engine = ENGINE.exec(lines[0]?.file ?? "")?.[0];
  let nearest: Callers["nearest"] = null;
  for (const line of lines) {
    const owners = ownersOf(line, engine, framed);
    if (owners == null) return { nearest, isCertain: false };
    if (owners !== "engine") nearest ??= owners;
    else if (nearest == null && isRealmEntry(line))
      return incumbent == null
        ? UNKNOWN
        : { nearest: [incumbent], isCertain: true };
  }
  return { nearest, isCertain: isWhole && nearest != null };
}
