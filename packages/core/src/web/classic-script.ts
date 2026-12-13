import type { Host } from "#host";
import { host } from "#host";
import type { HandlerTransform } from "./handler-transform.ts";
import type { ModuleTransform } from "./module-transform.ts";
import type { ScriptAnalysis } from "./script-parser.ts";
import type { SyntaxFailure } from "./syntax-error.ts";
import { installToString, looksNative } from "./idl.ts";
import { installStackFrames } from "./stack.ts";

export const PARSER_PATH = "/__nativium/script-parser.js";

export type ScriptTools = {
  analyze: (source: string) => ScriptAnalysis | null;
  transformModule: (source: string, importName: string) => ModuleTransform;
  syntaxFailure: (source: string, isModule: boolean) => SyntaxFailure | null;
  functionFailure: (parameters: string, body: string) => string;
  transformHandler: (
    name: string,
    parameters: Array<string>,
    body: string,
  ) => HandlerTransform;
};

export type Realms = {
  create: () => object | null;
  evaluate: (global: object, source: string, url: string) => unknown;
};

export const scriptHost: {
  evaluate: ((source: string, url: string) => unknown) | null;
  tools: ScriptTools | null;
  realms: Realms | null;
} = { evaluate: null, tools: null, realms: null };

const DYNAMIC_IMPORT = /\bimport\s*\(/;
const REDECLARED = /^Identifier '(.+)' has already been declared$/;
export const IMPORT_FUNCTION = "$snimp";
const state: { parser: string | null; isWarned: boolean } = {
  parser: null,
  isWarned: false,
};

export function setParserURL(url: string): void {
  state.parser = url;
}

function parserURL(): string {
  if (state.parser != null) return state.parser;
  const location = Reflect.get(globalThis, "location") as Location | undefined;
  return new URL(PARSER_PATH, host().baseURL ?? location?.href).href;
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

export function evaluator(
  global: object | null = null,
): (source: string, url: string) => unknown {
  if (global != null) {
    const realms = realmHost();
    if (realms != null)
      return (source, url) => realms.evaluate(global, source, url);
  }
  return nativeHost()?.evaluate ?? scriptHost.evaluate ?? evaluateIndirectly;
}

export function realmHost(): Realms | null {
  const native = nativeHost();
  const { createRealm, evaluateInRealm } = native ?? {};
  if (createRealm != null && evaluateInRealm != null)
    return { create: createRealm, evaluate: evaluateInRealm };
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

function withImports(source: string, imports: Array<number>): string {
  let code = source;
  for (const index of imports)
    code = `${code.slice(0, index)}${IMPORT_FUNCTION}${code.slice(index + 6)}`;
  return code;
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
  const analysis = DYNAMIC_IMPORT.test(source)
    ? loadScriptTools()?.analyze(source)
    : null;
  evaluator(global)(
    analysis == null ? source : withImports(source, analysis.imports),
    url,
  );
}

function rebuilt(
  scope: object,
  args: Array<unknown>,
  target: unknown,
  error: SyntaxError,
): unknown {
  const texts = args.map(String);
  const parameters = texts.slice(0, -1).join(",");
  const body = texts.at(-1) ?? "";
  const message = loadScriptTools()?.functionFailure(parameters, body);
  if (message == null) throw error;
  if (message !== "")
    throw new (Reflect.get(scope, "SyntaxError") as SyntaxErrorConstructor)(
      message,
    );
  const made: unknown = evaluator(scope === globalThis ? null : scope)(
    `(function anonymous(${parameters}\n) {\n${body}\n})`,
    "",
  );
  if (typeof target === "function" && typeof made === "function")
    Object.setPrototypeOf(made, target.prototype as object);
  return made;
}

function installFunction(scope: object): void {
  const Native = Reflect.get(scope, "Function") as FunctionConstructor;
  function Function(...args: Array<unknown>): unknown {
    const target: unknown = new.target;
    try {
      return typeof target === "function"
        ? Reflect.construct(Native, args, target)
        : Reflect.apply(Native, undefined, args);
    } catch (error) {
      const Syntax = Reflect.get(
        scope,
        "SyntaxError",
      ) as SyntaxErrorConstructor;
      if (!(error instanceof Syntax)) throw error;
      return rebuilt(scope, args, target, error);
    }
  }
  Object.defineProperties(Function, {
    length: { value: 1 },
    name: { value: "Function" },
    prototype: { value: Native.prototype, writable: false },
  });
  Object.setPrototypeOf(Function, Native.prototype);
  Object.defineProperty(Native.prototype, "constructor", { value: Function });
  Object.defineProperty(scope, "Function", { value: Function });
  const made = Reflect.apply(Reflect.get(scope, "eval") as Eval, scope, [
    "[function* () {}, async function () {}, async function* () {}]",
  ]) as Array<object>;
  for (const kind of made) {
    const constructor: unknown = Reflect.get(
      Object.getPrototypeOf(kind) as object,
      "constructor",
    );
    if (typeof constructor === "function" && constructor !== Function)
      Object.setPrototypeOf(constructor, Function);
  }
  looksNative(Function, "Function");
}

type Eval = (source: string) => unknown;

const LOCALE_METHODS: Array<[string, Array<string>]> = [
  ["Date", ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"]],
  ["Number", ["toLocaleString"]],
  ["String", ["localeCompare"]],
];

function prototypeOf(scope: object, name: string): object {
  return Reflect.get(Reflect.get(scope, name) as object, "prototype") as object;
}

function shareLocales(scope: object): void {
  const intl = Object.getOwnPropertyDescriptor(globalThis, "Intl");
  if (intl != null) Object.defineProperty(scope, "Intl", intl);
  for (const [name, keys] of LOCALE_METHODS)
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(
        prototypeOf(globalThis, name),
        key,
      );
      if (descriptor != null)
        Object.defineProperty(prototypeOf(scope, name), key, descriptor);
    }
}

function installRuntimeFixes(scope: object): void {
  if (Reflect.get(globalThis, "HermesInternal") == null) return;
  installFunction(scope);
  installStackFrames(Reflect.get(scope, "Error") as ErrorConstructor);
}

export function fixRealm(scope: object): void {
  installToString(scope);
  installRuntimeFixes(scope);
  if (Reflect.get(globalThis, "HermesInternal") != null) shareLocales(scope);
}

installRuntimeFixes(globalThis);
