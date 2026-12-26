import { nativeHost } from "#connection";
import { bundledModule } from "#hooks";
import { evaluator, loadScriptTools, syntaxError } from "./classic-script.ts";
import { internalFetch } from "./csp.ts";
import { registerSource } from "./events.ts";
import { Request, setResourceKind } from "./fetch.ts";
import { isModuleType } from "./response-checks.ts";
import { IMPORT_FUNCTION } from "./runtime-path.ts";
import { sourceMap } from "./source-map.ts";

type Body = (
  load: (index: number) => object,
  bind: (name: string, read: () => unknown) => void,
  meta: object,
  dynamicImport: (specifier: unknown, options?: unknown) => Promise<object>,
  start: Promise<void>,
) => unknown;

export type ModuleRecord = {
  url: string;
  imports: Array<string>;
  types: Array<string | null>;
  exports: Array<string>;
  stars: Array<number>;
  requests: Array<[index: number, name: string, line: number, column: number]>;
  isAsync: boolean;
  deps: Array<ModuleRecord>;
  bindings: Map<string, () => unknown>;
  namespace: object | null;
  body: Body;
  run: (() => unknown) | null;
  status: "new" | "evaluating" | "evaluated" | "errored";
  evaluation: Promise<void> | null;
  error: unknown;
  map: ModuleMap;
};

type SpecifierMap = Map<string, string | null>;

export type ModuleMap = {
  global: object | null;
  redirect: RequestRedirect;
  records: Map<string, ModuleRecord>;
  fetching: Map<string, Promise<ModuleRecord>>;
  resolved: Set<string>;
  imports: SpecifierMap;
  scopes: Map<string, SpecifierMap>;
  integrity: Map<string, string>;
};

type ModuleInit = Pick<RequestInit, "integrity" | "mode">;

export class FetchFailure extends TypeError {}

const inline = { count: 0 };
const realmMaps = new WeakMap<object, ModuleMap>();

function newMap(global: object | null): ModuleMap {
  return {
    global,
    redirect: "follow",
    records: new Map(),
    fetching: new Map(),
    resolved: new Set(),
    imports: new Map(),
    scopes: new Map(),
    integrity: new Map(),
  };
}

export const mainModules = newMap(null);

export function modulesOf(global: object): ModuleMap {
  const known = realmMaps.get(global);
  if (known != null) return known;
  const map = newMap(global);
  realmMaps.set(global, map);
  return map;
}

function urlOf(value: string, base?: string): URL | null {
  return URL.canParse(value, base) ? new URL(value, base) : null;
}

function isPathLike(specifier: string): boolean {
  return (
    specifier.startsWith("/") ||
    specifier.startsWith("./") ||
    specifier.startsWith("../")
  );
}

function byLongest<T>(entries: Iterable<[string, T]>): Array<[string, T]> {
  return [...entries].toSorted(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0));
}

function specifierMap(value: unknown, base: string): SpecifierMap {
  const out: SpecifierMap = new Map();
  if (value == null || typeof value !== "object") return out;
  for (const [key, address] of Object.entries(
    value as Record<string, unknown>,
  )) {
    if (key === "") continue;
    const normalized = isPathLike(key)
      ? urlOf(key, base)?.href
      : (urlOf(key)?.href ?? key);
    if (normalized == null) continue;
    const target = typeof address === "string" ? urlOf(address, base) : null;
    out.set(
      normalized,
      target == null || (key.endsWith("/") && !target.href.endsWith("/"))
        ? null
        : target.href,
    );
  }
  return new Map(byLongest(out));
}

function isResolved(specifier: string, resolved: Set<string>): boolean {
  for (const used of resolved)
    if (
      used === specifier ||
      (specifier.endsWith("/") && used.startsWith(specifier))
    )
      return true;
  return false;
}

function merge(
  into: SpecifierMap,
  from: SpecifierMap,
  resolved: Set<string>,
): SpecifierMap {
  for (const [specifier, address] of from)
    if (!into.has(specifier) && !isResolved(specifier, resolved))
      into.set(specifier, address);
  return new Map(byLongest(into));
}

function registerIntegrity(
  integrity: unknown,
  base: string,
  map: ModuleMap,
): void {
  if (integrity == null || typeof integrity !== "object") return;
  for (const [key, hash] of Object.entries(integrity)) {
    const href = (isPathLike(key) ? urlOf(key, base) : urlOf(key))?.href;
    if (href != null && typeof hash === "string" && !map.integrity.has(href))
      map.integrity.set(href, hash);
  }
}

export function registerImportMap(
  text: string,
  base: string,
  map = mainModules,
): void {
  const parsed: unknown = JSON.parse(text);
  if (parsed == null || typeof parsed !== "object" || Array.isArray(parsed))
    throw new TypeError(
      "Failed to parse import map: the top-level value needs to be a JSON object.",
    );
  const { imports, scopes, integrity } = parsed as {
    imports?: unknown;
    scopes?: unknown;
    integrity?: unknown;
  };
  registerIntegrity(integrity, base, map);
  map.imports = merge(map.imports, specifierMap(imports, base), map.resolved);
  if (scopes == null || typeof scopes !== "object") return;
  for (const [prefix, entries] of Object.entries(
    scopes as Record<string, unknown>,
  )) {
    const scope = urlOf(prefix, base)?.href;
    if (scope == null) continue;
    map.scopes.set(
      scope,
      merge(
        map.scopes.get(scope) ?? new Map<string, string | null>(),
        specifierMap(entries, base),
        map.resolved,
      ),
    );
  }
  map.scopes = new Map(byLongest(map.scopes));
}

function fromMap(
  specifier: string,
  map: SpecifierMap,
): string | null | undefined {
  for (const [key, address] of map) {
    if (key === specifier) return address;
    if (key.endsWith("/") && specifier.startsWith(key))
      return address == null
        ? null
        : (urlOf(specifier.slice(key.length), address)?.href ?? null);
  }
  return undefined;
}

export function resolveModule(
  specifier: string,
  base: string,
  isMeta = false,
  modules = mainModules,
): string {
  const asURL = isPathLike(specifier)
    ? urlOf(specifier, base)
    : urlOf(specifier);
  const key = asURL?.href ?? specifier;
  let found: string | null | undefined;
  for (const [scope, map] of modules.scopes)
    if (scope === base || (scope.endsWith("/") && base.startsWith(scope))) {
      found = fromMap(key, map);
      if (found !== undefined) break;
    }
  if (found === undefined) found = fromMap(key, modules.imports);
  if (found === undefined) found = asURL?.href ?? null;
  if (found == null)
    throw new TypeError(
      `Failed to resolve module specifier ${isMeta ? `${specifier}:` : `"${specifier}".`} ${isPathLike(specifier) ? "Invalid relative url or base scheme isn't hierarchical." : 'Relative references must start with either "/", "./", or "../".'}`,
    );
  modules.resolved.add(key);
  return found;
}

function createRecord(
  url: string,
  evaluatedAs: string,
  source: string,
  context: string,
  map: ModuleMap,
): ModuleRecord {
  const transform = loadScriptTools()?.transformModule;
  if (transform == null)
    throw new Error("module scripts need the script parser, which didn't load");
  const result = transform(source, IMPORT_FUNCTION);
  if ("error" in result)
    throw syntaxError(
      `${context}${result.error}`,
      url,
      result.line,
      result.column,
    );
  const isMapsSources = nativeHost()?.evaluate != null;
  registerSource(evaluatedAs, url, isMapsSources ? [] : result.mappings);
  const encoded = isMapsSources
    ? sourceMap(evaluatedAs, result.mappings)
    : undefined;
  return {
    url,
    imports: result.imports,
    types: result.types,
    exports: result.exports,
    stars: result.stars,
    requests: result.requests,
    isAsync: result.isAsync,
    deps: [],
    bindings: new Map(),
    namespace: null,
    body: evaluator(map.global)(result.code, evaluatedAs, encoded) as Body,
    run: null,
    status: "new",
    evaluation: null,
    error: null,
    map,
  };
}

export function inlineModule(
  source: string,
  url: string,
  context = "",
  map = mainModules,
): ModuleRecord {
  inline.count += 1;
  return createRecord(
    url,
    `${url.split("#", 1)[0]}#module${inline.count}`,
    source,
    context,
    map,
  );
}

function valueRecord(
  url: string,
  value: unknown,
  map: ModuleMap,
): ModuleRecord {
  return {
    url,
    imports: [],
    types: [],
    exports: ["default"],
    stars: [],
    requests: [],
    isAsync: false,
    deps: [],
    bindings: new Map([["default", () => value]]),
    namespace: null,
    body: () => {},
    run: () => {},
    status: "evaluated",
    evaluation: null,
    error: null,
    map,
  };
}

async function fetchRecord(
  url: string,
  type: string,
  map: ModuleMap,
  init: ModuleInit,
): Promise<ModuleRecord> {
  let response: Response;
  try {
    const request = new Request(url, {
      redirect: map.redirect,
      integrity: map.integrity.get(url) ?? "",
      ...init,
    });
    setResourceKind(request, "script");
    response = await internalFetch(request);
  } catch {
    throw new FetchFailure(`Failed to fetch module script: ${url}`);
  }
  if (!response.ok || !isModuleType(response.headers, type))
    throw new FetchFailure(`Failed to load module script: ${url}`);
  const text = await response.text();
  if (type === "json") {
    const json = Reflect.get(map.global ?? globalThis, "JSON") as JSON;
    return valueRecord(url, json.parse(text), map);
  }
  if (type === "css") {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(text);
    return valueRecord(url, sheet, map);
  }
  return createRecord(url, url, text, "", map);
}

export async function fetchModule(
  url: string,
  type: string | null = null,
  map = mainModules,
  init: ModuleInit = {},
): Promise<ModuleRecord> {
  const key = `${type ?? "javascript"} ${url}`;
  const known = map.records.get(key);
  if (known != null) return known;
  const pending =
    map.fetching.get(key) ?? fetchRecord(url, type ?? "javascript", map, init);
  map.fetching.set(key, pending);
  try {
    const record = await pending;
    map.records.set(key, record);
    return record;
  } finally {
    map.fetching.delete(key);
  }
}

async function linkDep(
  record: ModuleRecord,
  index: number,
  url: string,
): Promise<ModuleRecord> {
  const dep = await fetchModule(url, record.types[index] ?? null, record.map);
  record.deps[index] = dep;
  return dep;
}

function checkRequests(record: ModuleRecord): void {
  for (const [index, name, line, column] of record.requests)
    if (!exportedNames(record.deps[index]!).has(name))
      throw syntaxError(
        `The requested module '${record.imports[index]}' does not provide an export named '${name}'`,
        record.url,
        line,
        column,
      );
}

export async function linkModule(root: ModuleRecord): Promise<void> {
  const seen = new Set<ModuleRecord>();
  let wave = [root];
  while (wave.length > 0) {
    const next: Array<Promise<ModuleRecord>> = [];
    for (const record of wave) {
      if (seen.has(record)) continue;
      seen.add(record);
      if (record.status !== "new") continue;
      const urls = record.imports.map((specifier) =>
        resolveModule(specifier, record.url, false, record.map),
      );
      for (const [index, url] of urls.entries())
        next.push(linkDep(record, index, url));
    }
    wave = await Promise.all(next);
  }
  const fresh = [...seen].filter((record) => record.status === "new");
  for (const record of fresh) checkRequests(record);
  for (const record of fresh) instantiate(record);
}

function exportedNames(
  record: ModuleRecord,
  visited = new Set<ModuleRecord>(),
): Set<string> {
  const names = new Set(record.exports);
  if (visited.has(record)) return names;
  visited.add(record);
  for (const index of record.stars) {
    const starred = exportedNames(record.deps[index]!, visited);
    for (const name of starred) if (name !== "default") names.add(name);
  }
  return names;
}

function starOwner(
  record: ModuleRecord,
  name: string,
): ModuleRecord | undefined {
  for (const index of record.stars) {
    const dep = record.deps[index]!;
    if (exportedNames(dep).has(name)) return dep;
  }
  return undefined;
}

function read(record: ModuleRecord, name: string): unknown {
  let owner: ModuleRecord | undefined = record;
  while (owner != null) {
    const local = owner.bindings.get(name);
    if (local != null) return local();
    owner = starOwner(owner, name);
  }
  return undefined;
}

function namespaceOf(record: ModuleRecord): object {
  if (record.namespace != null) return record.namespace;
  const names = [...exportedNames(record)].toSorted((a, b) =>
    a < b ? -1 : Number(a > b),
  );
  const target = Object.create(null) as object;
  for (const name of names)
    Object.defineProperty(target, name, { writable: true, enumerable: true });
  Object.defineProperty(target, Symbol.toStringTag, { value: "Module" });
  Object.preventExtensions(target);
  const isExported = (key: string | symbol): key is string =>
    typeof key === "string" && names.includes(key);
  record.namespace = new Proxy(target, {
    get: (object, key): unknown =>
      isExported(key) ? read(record, key) : Reflect.get(object, key),
    getOwnPropertyDescriptor: (object, key) =>
      isExported(key)
        ? {
            value: read(record, key),
            writable: true,
            enumerable: true,
            configurable: false,
          }
        : Reflect.getOwnPropertyDescriptor(object, key),
    set: () => {
      throw new TypeError("Assignment to constant variable.");
    },
    defineProperty: () => false,
    deleteProperty: (_, key) => !isExported(key),
  });
  return record.namespace;
}

function fail(record: ModuleRecord, error: unknown): never {
  record.status = "errored";
  record.error = error;
  throw error;
}

function instantiate(record: ModuleRecord): void {
  if (record.run != null) return;
  const meta = {
    url: record.url,
    resolve: (specifier: unknown): string =>
      resolveModule(String(specifier), record.url, true, record.map),
  };
  const gate: { open: () => void } = { open: () => {} };
  const start = new Promise<void>((resolve) => {
    gate.open = resolve;
  });
  const { body } = record;
  const result = body(
    (index) => namespaceOf(record.deps[index]!),
    (name, value) => record.bindings.set(name, value),
    meta,
    async (specifier, options) =>
      importModule(specifier, record.url, options, record.map),
    start,
  );
  if (record.isAsync) {
    record.run = () => {
      gate.open();
      return result;
    };
    return;
  }
  const generator = result as Generator;
  generator.next();
  record.run = () => generator.next();
}

function execute(record: ModuleRecord): Promise<void> | null {
  try {
    const result = record.run?.();
    if (!record.isAsync) {
      record.status = "evaluated";
      return null;
    }
    return settle(record, result);
  } catch (error) {
    return fail(record, error);
  }
}

async function settle(record: ModuleRecord, result: unknown): Promise<void> {
  try {
    await result;
    record.status = "evaluated";
  } catch (error) {
    fail(record, error);
  }
}

async function after(
  waiting: Promise<void>,
  run: (from: number) => Promise<void> | null,
  from: number,
): Promise<void> {
  await waiting;
  await run(from);
}

export function evaluateModule(record: ModuleRecord): Promise<void> | null {
  if (record.status === "errored") throw record.error;
  if (record.status !== "new") return record.evaluation;
  record.status = "evaluating";
  const run = (from: number): Promise<void> | null => {
    for (const [index, dep] of record.deps.entries()) {
      if (index < from) continue;
      const waiting = evaluateModule(dep);
      if (waiting != null) return after(waiting, run, index + 1);
    }
    return execute(record);
  };
  try {
    record.evaluation = run(0);
  } catch (error) {
    fail(record, error);
  }
  return record.evaluation;
}

function isObject(value: unknown): value is object {
  return (
    (typeof value === "object" && value !== null) || typeof value === "function"
  );
}

function attributesOf(options: unknown): Record<string, string> {
  const attributes: Record<string, string> = Object.create(null) as Record<
    string,
    string
  >;
  if (options === undefined) return attributes;
  if (!isObject(options))
    throw new TypeError("The second argument to import() must be an object");
  const given: unknown = Reflect.get(options, "with");
  if (given === undefined) return attributes;
  if (!isObject(given))
    throw new TypeError("The 'with' option must be an object");
  for (const key of Object.keys(given)) {
    const value: unknown = Reflect.get(given, key);
    if (typeof value !== "string")
      throw new TypeError("Import attribute value must be a string");
    attributes[key] = value;
  }
  return attributes;
}

export async function importModule(
  specifier: unknown,
  base: string,
  options?: unknown,
  map = mainModules,
): Promise<object> {
  const specifierString = "".concat(specifier as string);
  const { type } = attributesOf(options);
  const bundled =
    map === mainModules ? bundledModule(specifierString) : undefined;
  if (bundled != null) return (await bundled()) as object;
  const record = await fetchModule(
    resolveModule(specifierString, base, false, map),
    type ?? null,
    map,
  );
  await linkModule(record);
  await evaluateModule(record);
  return namespaceOf(record);
}

function documentBase(): string {
  const document = Reflect.get(globalThis, "document") as Document | undefined;
  const location = Reflect.get(globalThis, "location") as Location | undefined;
  return document?.baseURI ?? location?.href ?? "about:blank";
}

export function installDynamicImport(
  global: object,
  map: ModuleMap,
  base: () => string,
): void {
  Object.defineProperty(global, IMPORT_FUNCTION, {
    configurable: true,
    writable: true,
    value: async (specifier: unknown, options?: unknown): Promise<object> =>
      importModule(specifier, base(), options, map),
  });
}

installDynamicImport(globalThis, mainModules, documentBase);
nativeHost()?.setDynamicImportCallback?.(
  async (specifier, attributes, _referrer, global) => {
    const load = Reflect.get(global, IMPORT_FUNCTION) as (
      specifier: string,
      options: object,
    ) => Promise<object>;
    return load(specifier, { with: attributes });
  },
);
