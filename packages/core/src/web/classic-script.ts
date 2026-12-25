import type { Host } from "#host";
import { host } from "#host";
import type { HandlerTransform } from "./handler-transform.ts";
import type { ModuleTransform } from "./module-transform.ts";
import type { ScriptAnalysis } from "./script-parser.ts";
import type { SyntaxFailure } from "./syntax-error.ts";
import {
  CALLERS_PATH,
  REALM_HANDOFF,
  REALM_PATH,
  withImports,
} from "./runtime-path.ts";

export const PARSER_PATH = "/__nativium/script-parser.js";

export type ScriptTools = {
  analyze: (source: string) => ScriptAnalysis | null;
  transformModule: (source: string, importName: string) => ModuleTransform;
  syntaxFailure: (source: string, isModule: boolean) => SyntaxFailure | null;
  functionFailure: (kind: string, parameters: string, body: string) => string;
  transformHandler: (
    name: string,
    parameters: Array<string>,
    body: string,
  ) => HandlerTransform;
};

export type CallerTable = Record<
  string,
  [id: string, starts: Array<number>] | undefined
>;

export type Realms = {
  create: () => object | null;
  evaluate: (
    global: object,
    source: string,
    url: string,
    map?: string,
  ) => unknown;
  createWindowProxy?: (global: object) => object;
  setWindowProxyTarget?: (proxy: object, global: object) => void;
  standIn?: (facade: object) => object;
  hasSource?: (global: object, text: string) => boolean;
};

export const scriptHost: {
  evaluate: ((source: string, url: string) => unknown) | null;
  tools: ScriptTools | null;
  realms: Realms | null;
} = { evaluate: null, tools: null, realms: null };

const DYNAMIC_IMPORT = /\bimport\s*\(/;
const SOURCE_NAME = /[#@]\s*sourceURL=\s*(\S+)/gu;
const REDECLARED = /^Identifier '(.+)' has already been declared$/;
const state: { parser: string | null; isWarned: boolean } = {
  parser: null,
  isWarned: false,
};

export function setParserURL(url: string): void {
  state.parser = url;
}

function internalURL(path: string): string {
  const location = Reflect.get(globalThis, "location") as Location | undefined;
  return new URL(path, host().baseURL ?? location?.href).href;
}

function parserURL(): string {
  return state.parser ?? internalURL(PARSER_PATH);
}

function nativeHost(): Host | undefined {
  return Reflect.get(globalThis, "__nativium") as Host | undefined;
}

export function loadScriptTools(): ScriptTools | null {
  if (scriptHost.tools != null) return scriptHost.tools;
  const native = nativeHost();
  if (native == null) return null;
  if (native.scriptTools == null) native.load?.(parserURL());
  if (native.scriptTools == null && !state.isWarned) {
    state.isWarned = true;
    console.warn(`[nativium] ${parserURL()} did not load`);
  }
  return native.scriptTools ?? null;
}

function evaluateIndirectly(source: string, url: string): unknown {
  const run = Reflect.get(globalThis, "eval") as (code: string) => unknown;
  return run(`${source}\n//# sourceURL=${url}`);
}

const scripts = new WeakMap<object, Set<string>>();
const claimedNames = new Set<string>();

export function hasRunIn(global: object, url: string): boolean {
  return (
    scripts.get(global)?.has(url) === true ||
    (global === globalThis && nativeHost()?.appScripts?.has(url) === true)
  );
}

export function isClaimed(url: string): boolean {
  return claimedNames.has(url);
}

export function rememberClaims(source: string): void {
  if (!source.includes("sourceURL=")) return;
  for (const [, name = ""] of source.matchAll(SOURCE_NAME))
    claimedNames.add(name);
}

export function evaluator(
  global: object | null = null,
): (source: string, url: string, map?: string) => unknown {
  const realms = global == null ? null : realmHost();
  const run =
    global != null && realms != null
      ? realms.evaluate.bind(realms, global)
      : (nativeHost()?.evaluate ?? scriptHost.evaluate ?? evaluateIndirectly);
  return (source, url, map) => {
    const known = scripts.get(global ?? globalThis) ?? new Set();
    scripts.set(global ?? globalThis, known.add(url));
    rememberClaims(source);
    return run(source, url, map);
  };
}

export function realmHost(): Realms | null {
  const native = nativeHost();
  const {
    createRealm,
    evaluateInRealm,
    createWindowProxy,
    setWindowProxyTarget,
  } = native ?? {};
  if (createRealm != null && evaluateInRealm != null)
    return {
      create: createRealm,
      evaluate: evaluateInRealm,
      ...(createWindowProxy != null && { createWindowProxy }),
      ...(setWindowProxyTarget != null && { setWindowProxyTarget }),
    };
  return scriptHost.realms;
}

export function thrownFrom<T extends Error>(
  error: T,
  caller: (...args: Array<never>) => unknown,
): T {
  const capture: unknown = Reflect.get(Error, "captureStackTrace");
  if (typeof capture === "function")
    Reflect.apply(capture, Error, [error, caller]);
  return error;
}

export function syntaxError(
  message: string,
  url: string,
  line = 1,
  column = 1,
): SyntaxError {
  const error = new SyntaxError(message);
  Object.defineProperty(error, "stack", {
    configurable: true,
    writable: true,
    value: `${error.name}: ${error.message}\n    at ${url}:${line}:${column}`,
  });
  return error;
}

export function runClassicScript(
  source: string,
  url: string,
  context = "",
  global: object | null = null,
): void {
  try {
    runScript(source, url, global);
  } catch (error) {
    throw error instanceof SyntaxError
      ? compileError(error, source, url, context)
      : error;
  }
}

function compileError(
  error: SyntaxError,
  source: string,
  url: string,
  context: string,
): SyntaxError {
  const tools = loadScriptTools();
  const failure = tools?.syntaxFailure(source, false);
  if (failure != null)
    return syntaxError(
      `${context}${failure.message}`,
      url,
      failure.line,
      failure.column,
    );
  const name = REDECLARED.exec(error.message)?.[1];
  const lexical = name == null ? [] : (tools?.analyze(source)?.lexical ?? []);
  if (name != null && lexical.includes(name))
    error.message = `${context}${error.message}`;
  return error;
}

function runScript(source: string, url: string, global: object | null): void {
  const analysis =
    nativeHost()?.setDynamicImportCallback == null &&
    DYNAMIC_IMPORT.test(source)
      ? loadScriptTools()?.analyze(source)
      : null;
  evaluator(global)(
    analysis == null ? source : withImports(source, analysis.imports),
    url,
  );
}

export function installRealmRuntime(scope: object): void {
  const load = nativeHost()?.load;
  if (load == null || Reflect.get(globalThis, "HermesInternal") == null) return;
  const installed: unknown = Reflect.get(
    Intl,
    Symbol.for("@formatjs/intlHostDefaultLocale"),
  );
  Object.defineProperty(scope, REALM_HANDOFF, {
    value: { intl: typeof installed === "string" },
    configurable: true,
  });
  load(internalURL(REALM_PATH), scope);
}

export function callerTable(): CallerTable | null {
  const native = nativeHost();
  if (native == null) return null;
  if (native.callers == null) native.load?.(internalURL(CALLERS_PATH));
  return native.callers ?? null;
}

nativeHost()?.setSyntaxErrorCallback?.(
  (kind, source, _message, isStrict, parameters = "", body = "") => {
    const tools = loadScriptTools();
    if (kind === "eval")
      return tools?.syntaxFailure(
        isStrict ? `"use strict";${source}` : source,
        false,
      )?.message;
    const message = tools?.functionFailure(kind, parameters, body);
    return message === "" ? undefined : message;
  },
);
