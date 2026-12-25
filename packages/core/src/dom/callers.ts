import type { SNDocument } from "#renderer";
import { document } from "#renderer";
import { hasRunIn, isClaimed } from "#web/classic-script";
import { documentRealms } from "./realms.ts";

type CallSite = {
  getFileName: () => string | null | undefined;
  getScriptNameOrSourceURL?: () => string | null | undefined;
  getLineNumber: () => number | null;
  isEval: () => boolean | null;
};

const NativeError = Error;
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

function runningFiles(): Array<string> | null {
  const sites = withErrorProperty("stackTraceLimit", LIMIT, () =>
    withErrorProperty(
      "prepareStackTrace",
      (_error: Error, found: Array<CallSite>) => found,
      () => new NativeError("caller").stack as unknown,
    ),
  );
  if (!Array.isArray(sites) || sites.length >= LIMIT) return null;
  const files: Array<string> = [];
  for (const site of sites as Array<CallSite>) {
    if (site.getLineNumber() == null) continue;
    if (site.isEval() === true) return null;
    files.push(site.getScriptNameOrSourceURL?.() ?? site.getFileName() ?? "");
  }
  return files;
}

type Callers = { nearest: Array<SNDocument> | null; isCertain: boolean };

const UNKNOWN: Callers = { nearest: null, isCertain: false };

export function callingDocuments(framed: Array<SNDocument>): Callers {
  let files: Array<string> | null = null;
  try {
    files = runningFiles();
  } catch {
    return UNKNOWN;
  }
  const engine = ENGINE.exec(files?.[0] ?? "")?.[0];
  if (files == null || engine == null) return UNKNOWN;
  let nearest: Callers["nearest"] = null;
  for (const file of files) {
    if (isClaimed(file)) return { nearest, isCertain: false };
    const found = framed.filter((owner) => {
      const global = documentRealms.get(owner);
      return global != null && hasRunIn(global, file);
    });
    if (hasRunIn(globalThis, file)) found.push(document);
    if (found.length > 0) nearest ??= found;
    else if (!file.startsWith(engine) && !RUNTIME.test(file))
      return { nearest, isCertain: false };
  }
  return { nearest, isCertain: nearest != null };
}
