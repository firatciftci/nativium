import type { SNElement } from "#renderer";
import {
  document,
  documentURL,
  during,
  ownerOf,
  scriptContext,
  slots,
  watchHandlerAttributes,
} from "#renderer";
import {
  evaluator,
  loadScriptTools,
  syntaxError,
  thrownFrom,
} from "#web/classic-script";
import { isAllowedInline } from "#web/csp";
import {
  isHandlerProperty,
  LazyHandler,
  registerSource,
  report,
  setHandler,
} from "#web/events";
import { withSourceText } from "#web/idl";
import { elementPolicies } from "./csp.ts";
import {
  HTML_NAMESPACE,
  MATHML_NAMESPACE,
  SVG_NAMESPACE,
} from "./interfaces.ts";
import { documentRealms } from "./realms.ts";
import { WINDOW_HANDLERS } from "./reflection.ts";
import { canRunScripts } from "./sandbox.ts";

type Resolve = (name: string, mode: number) => object;
type Factory = (resolve: Resolve) => (...args: Array<unknown>) => unknown;
type GlobalHolder = { v: object; c: object; t: object; h: () => boolean };

const CALL = 1;
const TYPEOF = 2;
const WRITE = 3;
const NAMESPACES = new Set([HTML_NAMESPACE, SVG_NAMESPACE, MATHML_NAMESPACE]);
const FORM_ASSOCIATED = new Set([
  "button",
  "fieldset",
  "input",
  "object",
  "output",
  "select",
  "textarea",
]);
const WINDOW_NAMES = new Set(
  WINDOW_HANDLERS.split(" ").map((event) => `on${event}`),
);
const ERROR_PARAMETERS = ["event", "source", "lineno", "colno", "error"];
const handlerCount = { value: 0 };

const factories = new WeakMap<object, Map<string, Factory>>();
const globalHolders = new WeakMap<object, Map<string, GlobalHolder>>();

function perRealm<T>(
  maps: WeakMap<object, Map<string, T>>,
  realm: object,
): Map<string, T> {
  const known = maps.get(realm);
  if (known != null) return known;
  const created = new Map<string, T>();
  maps.set(realm, created);
  return created;
}

function realmOf(element: SNElement): object | null {
  const owner = ownerOf(element);
  if (owner === document) return globalThis;
  return documentRealms.get(owner) ?? null;
}

function globalHolder(realm: object, name: string): GlobalHolder {
  const holders = perRealm(globalHolders, realm);
  const known = holders.get(name);
  if (known != null) return known;
  const run = Reflect.get(realm, "eval") as (code: string) => GlobalHolder;
  const created = run(
    `({v:{get ${name}(){return ${name}},set ${name}(__sn_v){${name}=__sn_v}},c:{${name}(...__sn_a){return ${name}(...__sn_a)}},t:{get ${name}(){return typeof ${name}==="undefined"?void 0:${name}}},h(){try{${name};return true}catch(__sn_e){return !(__sn_e instanceof ReferenceError)}}})`,
  );
  holders.set(name, created);
  return created;
}

function isInScope(holder: object, name: string): boolean {
  if (!Reflect.has(holder, name)) return false;
  const unscopables: unknown = Reflect.get(holder, Symbol.unscopables);
  if (unscopables == null || typeof unscopables !== "object") return true;
  const isBlocked: unknown = Reflect.get(unscopables, name);
  return [false, 0, -0, 0n, "", null, undefined, NaN].includes(
    isBlocked as never,
  );
}

function scopeOf(element: SNElement): Array<object> {
  const owner = ownerOf(element);
  const form =
    slots(element).namespaceURI === HTML_NAMESPACE &&
    FORM_ASSOCIATED.has(slots(element).tag)
      ? (Reflect.get(element, "form") as object | null)
      : null;
  return form == null ? [element, owner] : [element, form, owner];
}

function resolver(element: SNElement, realm: object): Resolve {
  const objects = scopeOf(element);
  const resolve = (name: string, mode: number): object => {
    for (const holder of objects) if (isInScope(holder, name)) return holder;
    const holder = globalHolder(realm, name);
    if (mode === TYPEOF) return holder.t;
    if (mode === WRITE) return holder.v;
    if (!Reflect.has(realm, name) && !holder.h())
      throw thrownFrom(new ReferenceError(`${name} is not defined`), resolve);
    return mode === CALL ? holder.c : holder.v;
  };
  return resolve;
}

function factoryOf(
  realm: object,
  url: string,
  name: string,
  parameters: Array<string>,
  body: string,
): Factory | null {
  const known = perRealm(factories, realm);
  const key = `${name}(${parameters.join(",")})${body}`;
  const cached = known.get(key);
  if (cached != null) return cached;
  const tools = loadScriptTools();
  if (tools == null) return null;
  const result = tools.transformHandler(name, parameters, body);
  if ("error" in result) {
    report(
      syntaxError(
        `${scriptContext()}${result.error}`,
        url,
        result.line,
        result.column,
      ),
    );
    return null;
  }
  const evaluatedAs = `inline-handler-${(handlerCount.value += 1)}`;
  registerSource(evaluatedAs, url, result.mappings);
  const factory = evaluator(realm === globalThis ? null : realm)(
    result.code,
    evaluatedAs,
  ) as Factory;
  known.set(key, factory);
  return factory;
}

function compile(
  element: SNElement,
  realm: object,
  name: string,
  body: string,
  isWindow: boolean,
): unknown {
  const parameters =
    isWindow && name === "onerror"
      ? ERROR_PARAMETERS
      : [slots(element).namespaceURI === SVG_NAMESPACE ? "evt" : "event"];
  const url = documentURL(ownerOf(element));
  const factory = factoryOf(realm, url, name, parameters, body);
  if (factory == null) return null;
  const handler = factory(resolver(element, realm));
  withSourceText(
    handler,
    `function ${name}(${parameters.join(", ")}) {\n${body}\n}`,
  );
  return handler;
}

function isAllowed(element: SNElement, text: string): boolean {
  return isAllowedInline(elementPolicies(element), "script-src-attr", text, {
    element,
  });
}

function changed(element: SNElement, name: string, text: string | null): void {
  if (!NAMESPACES.has(slots(element).namespaceURI ?? "")) return;
  const isWindow =
    slots(element).namespaceURI === HTML_NAMESPACE &&
    (slots(element).tag === "body" || slots(element).tag === "frameset") &&
    WINDOW_NAMES.has(name);
  if (!isWindow && !isHandlerProperty(element, name)) return;
  const windowRealm = isWindow ? realmOf(element) : null;
  if (isWindow && windowRealm == null) return;
  if (text != null && !isAllowed(element, text)) return;
  setHandler(
    windowRealm ?? element,
    name,
    text == null
      ? null
      : new LazyHandler((context) => {
          const realm = realmOf(element);
          if (
            realm == null ||
            !canRunScripts(ownerOf(element)) ||
            !isAllowed(element, text)
          )
            return null;
          const run = (): unknown =>
            compile(element, realm, name, text, isWindow);
          return context === "" ? run() : during(context, run);
        }),
  );
}

watchHandlerAttributes(changed);
