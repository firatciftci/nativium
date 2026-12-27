import * as cssom from "@acemir/cssom";
import type { SNNode } from "#renderer";
import {
  addStyle,
  beforeFlush,
  document,
  documentURL,
  frameRootOf,
  interfaces,
  readAttribute,
  removeStyle,
  scheduleFlush,
  slots,
  SNDocument,
  SNElement,
  SNShadowRoot,
  watchSheetOwners,
} from "#renderer";
import { isAllowedInline, isAllowedURL } from "#web/csp";
import { dispatch, DOMException, Event, trust } from "#web/events";
import { idl, illegal, unsupportedIndex } from "#web/idl";
import { loadSubresource } from "#web/load";
import { elementPolicies, nonceOf } from "./csp.ts";
import { upgradeRules } from "./css-rules.ts";
import { linkResourceChanged } from "./link-resources.ts";
import {
  CSSStyleDeclaration,
  parseInMode,
  POSITION_TRY_PROPERTIES,
  setParentRule,
  withProperties,
} from "./style.ts";

type ScopeKey = number | object | undefined;

type Scope = {
  readonly id: number | undefined;
  readonly isRendered: boolean;
  readonly isDocument: boolean;
  readonly owners: Set<SNElement>;
  ordered: Array<CSSStyleSheet> | null;
  adopted: Array<CSSStyleSheet>;
  applied: Array<{ sheet: CSSStyleSheet; text: string; id: number }>;
};

type SheetState = {
  source: string;
  base: string | null;
  isParsed: boolean;
  isDirty: boolean;
  isDisabled: boolean;
  isOriginClean: boolean;
  readonly scopes: Set<Scope>;
};

type Owner = {
  readonly scope: Scope;
  readonly key: string;
  sheet: CSSStyleSheet | null;
};

const MUTATORS = new Set([
  "insertRule",
  "deleteRule",
  "addRule",
  "removeRule",
  "appendRule",
  "replaceSync",
  "appendMedium",
  "deleteMedium",
]);

const COMBINATORS = new Set([">", "+", "~", ","]);

const EXPOSED = new Set([
  "CSSRule",
  "CSSGroupingRule",
  "CSSConditionRule",
  "CSSStyleRule",
  "CSSMediaRule",
  "CSSSupportsRule",
  "CSSContainerRule",
  "CSSImportRule",
  "CSSNamespaceRule",
  "CSSFontFaceRule",
  "CSSKeyframesRule",
  "CSSKeyframeRule",
  "CSSLayerBlockRule",
  "CSSLayerStatementRule",
  "CSSPropertyRule",
  "CSSStartingStyleRule",
  "CSSScopeRule",
  "CSSPageRule",
  "CSSMarginRule",
  "CSSCounterStyleRule",
  "CSSPositionTryRule",
  "CSSViewTransitionRule",
  "CSSNestedDeclarations",
  "MediaList",
  "StyleSheet",
]);

const scopes = new Map<ScopeKey, Scope>();
const stale = new Set<Scope>();
const states = new WeakMap<object, SheetState>();
const owners = new Map<SNElement, Owner>();
const bundled = new Map<string, string>();
const mediaOwners = new WeakMap<object, object>();
const quiet = { depth: 0 };
const installed = { isDone: false };

function scopeOf(key: ScopeKey, isFrame = false): Scope {
  const known = scopes.get(key);
  if (known != null) return known;
  const isRendered = typeof key !== "object";
  const scope: Scope = {
    id: typeof key === "number" ? key : undefined,
    isRendered,
    isDocument:
      isFrame || (isRendered ? key === undefined : key instanceof SNDocument),
    owners: new Set(),
    ordered: null,
    adopted: [],
    applied: [],
  };
  scopes.set(key, scope);
  return scope;
}

function keyOf(root: object): ScopeKey {
  if (root === document) return undefined;
  if (root instanceof SNDocument) {
    const frame = frameRootOf(root);
    if (frame == null) return root;
    scopeOf(frame, true);
    return frame;
  }
  if (root instanceof SNShadowRoot && root.host.ownerDocument === document)
    return slots(root).nodeId;
  return root;
}

function markStale(scope: Scope): void {
  if (!scope.isRendered) return;
  stale.add(scope);
  scheduleFlush();
}

function stateOf(sheet: object): SheetState {
  const known = states.get(sheet);
  if (known != null) return known;
  const state: SheetState = {
    source: "",
    base: null,
    isParsed: true,
    isDirty: false,
    isDisabled: false,
    isOriginClean: true,
    scopes: new Set(),
  };
  states.set(sheet, state);
  return state;
}

function quietly<T>(run: () => T): T {
  quiet.depth += 1;
  try {
    return run();
  } finally {
    quiet.depth -= 1;
  }
}

function rootSheet(item: unknown): CSSStyleSheet | null {
  let current: unknown = item;
  for (;;) {
    if (current instanceof RuleStyle) current = current.parentRule;
    else if (current instanceof cssom.MediaList)
      current = mediaOwners.get(current) ?? null;
    else if (current instanceof cssom.CSSRule)
      current = current.parentRule ?? current.parentStyleSheet;
    else if (current instanceof cssom.CSSStyleSheet) {
      if (current.ownerRule == null)
        return current instanceof CSSStyleSheet ? current : null;
      current = current.ownerRule;
    } else return null;
  }
}

function edited(item: unknown): void {
  if (quiet.depth > 0) return;
  const sheet = rootSheet(item);
  if (sheet == null) return;
  const state = stateOf(sheet);
  state.isDirty = true;
  for (const scope of state.scopes) markStale(scope);
}

class RuleStyle extends CSSStyleDeclaration {
  constructor() {
    let text = "";
    const owner: { style: RuleStyle | null } = { style: null };
    super({
      read: () => text,
      write: (next: string) => {
        text = next;
        edited(owner.style);
      },
    });
    owner.style = withProperties(this);
    return owner.style;
  }

  override get parentRule(): object | null {
    return super.parentRule;
  }

  override set parentRule(rule: object | null) {
    setParentRule(this, rule);
  }
}

class CSSPositionTryDescriptors extends RuleStyle {}

function camelCase(name: string): string {
  return name.replaceAll(/-([a-z])/g, (_, letter: string) =>
    letter.toUpperCase(),
  );
}

for (const name of POSITION_TRY_PROPERTIES) {
  const keys = new Set([name, camelCase(name)]);
  for (const key of keys)
    Object.defineProperty(CSSPositionTryDescriptors.prototype, key, {
      configurable: true,
      enumerable: true,
      get(this: CSSStyleDeclaration) {
        return this.getPropertyValue(name);
      },
      set(this: CSSStyleDeclaration, value: unknown) {
        this.setProperty(name, value == null ? "" : String(value));
      },
    });
}

class CSSStyleSheet extends cssom.CSSStyleSheet {
  override insertRule(
    ...args: Parameters<cssom.CSSStyleSheet["insertRule"]>
  ): number {
    return parseInMode(this.ownerNode, () => super.insertRule(...args));
  }

  override get cssRules(): cssom.CSSRuleList {
    if (!stateOf(this).isOriginClean)
      throw new DOMException(
        "Failed to read the 'cssRules' property from 'CSSStyleSheet': Cannot access rules",
        "SecurityError",
      );
    return parsedRules(this);
  }

  override get rules(): cssom.CSSRuleList {
    return this.cssRules;
  }

  override get disabled(): boolean {
    return stateOf(this).isDisabled;
  }

  override set disabled(value: boolean) {
    const state = stateOf(this);
    if (state.isDisabled === value) return;
    state.isDisabled = value;
    for (const scope of state.scopes) markStale(scope);
  }

  override async replace(text: string): Promise<this> {
    this.replaceSync(text);
    return this;
  }
}

idl(CSSStyleSheet);

function parsedRules(sheet: CSSStyleSheet): cssom.CSSRuleList {
  const state = stateOf(sheet);
  const rules: cssom.CSSRuleList = Reflect.get(
    cssom.CSSStyleSheet.prototype,
    "cssRules",
    sheet,
  );
  if (!state.isParsed) {
    state.isParsed = true;
    quietly(() => {
      cssom.parse(state.source, { styleSheet: sheet, cssRules: rules });
      dropInvalidImports(sheet, rules);
    });
  }
  return rules;
}

function isSupportedImport(rule: cssom.CSSImportRule): boolean {
  const declaration = /^\s*([-\w]+)\s*:(.*)$/s.exec(rule.supportsText ?? "");
  if (declaration == null) return true;
  const css = Reflect.get(globalThis, "CSS") as
    | { supports?: (name: string, value: string) => boolean }
    | undefined;
  return (
    css?.supports?.(declaration[1] ?? "", (declaration[2] ?? "").trim()) ?? true
  );
}

function dropInvalidImports(
  sheet: CSSStyleSheet,
  rules: cssom.CSSRuleList,
): void {
  let isLeading = Reflect.get(sheet, "__constructed") !== true;
  for (let index = 0; index < rules.length; index++) {
    const rule = rules[index];
    if (rule instanceof cssom.CSSImportRule) {
      if (isLeading && isSupportedImport(rule)) continue;
      sheet.deleteRule(index);
      index -= 1;
    } else if (!(rule instanceof cssom.CSSLayerStatementRule))
      isLeading = false;
  }
}

type Loaded = { readonly source: string; readonly base: string | null };

const imported = new Map<string, Loaded | null>();
const importing = new Map<string, Promise<void>>();
const importSheets = new WeakMap<cssom.CSSImportRule, CSSStyleSheet>();

function topSheet(sheet: cssom.CSSStyleSheet): cssom.CSSStyleSheet {
  let current = sheet;
  while (current.ownerRule?.parentStyleSheet != null)
    current = current.ownerRule.parentStyleSheet;
  return current;
}

function based(sheet: CSSStyleSheet, source: string): string {
  const base = stateOf(sheet).base ?? document.baseURI;
  return source.trim() === ""
    ? source
    : `@-sn-base ${JSON.stringify(base)};\n${source}`;
}

function importURL(rule: cssom.CSSImportRule): string | null {
  const parent = rule.parentStyleSheet;
  const base = parent == null ? null : stateOf(parent).base;
  try {
    return new URL(rule.href, base ?? document.baseURI).href;
  } catch {
    return null;
  }
}

function startImport(url: string, owner: unknown): void {
  if (imported.has(url) || importing.has(url)) return;
  if (url.startsWith("data:") || bundled.has(url)) {
    imported.set(url, atHand(url));
    return;
  }
  if (
    owner instanceof SNElement &&
    !isAllowedURL(elementPolicies(owner), "style-src-elem", url, {
      nonce: nonceOf(owner),
    })
  ) {
    imported.set(url, null);
    return;
  }
  const loading = (async () => {
    await Promise.resolve();
    try {
      const found = await loadSubresource({
        kind: "style",
        url,
        integrity: "",
        isCors: false,
      });
      imported.set(url, found);
    } catch {
      imported.set(url, null);
    }
    importing.delete(url);
    for (const scope of scopes.values())
      if (scope.owners.size > 0) markStale(scope);
  })();
  importing.set(url, loading);
}

function importSheet(rule: cssom.CSSImportRule): CSSStyleSheet | null {
  const known = importSheets.get(rule);
  if (known != null) return known;
  const url = importURL(rule);
  if (url == null) return null;
  const parent = rule.parentStyleSheet;
  startImport(
    url,
    parent == null ? null : Reflect.get(topSheet(parent), "__ownerNode"),
  );
  const found = imported.get(url);
  if (found == null) return null;
  const sheet = new CSSStyleSheet();
  Reflect.set(sheet, "__constructed", false);
  Reflect.set(sheet, "__href", url);
  Reflect.set(sheet, "__ownerRule", rule);
  Reflect.set(rule, "__styleSheet", sheet);
  const state = stateOf(sheet);
  state.source = found.source;
  state.base = found.base;
  state.isParsed = false;
  state.isOriginClean =
    url.startsWith("data:") ||
    new URL(url).origin === new URL(documentURL(document)).origin;
  importSheets.set(rule, sheet);
  return sheet;
}

function importsOf(sheet: CSSStyleSheet): Array<cssom.CSSImportRule> {
  if (!/@import/i.test(stateOf(sheet).source) && !stateOf(sheet).isDirty)
    return [];
  const found: Array<cssom.CSSImportRule> = [];
  for (const rule of parsedRules(sheet)) {
    if (rule instanceof cssom.CSSImportRule) found.push(rule);
    else if (!(rule instanceof cssom.CSSLayerStatementRule)) break;
  }
  return found;
}

function supportsCondition(text: string): string {
  return /^\s*[-\w]+\s*:/.test(text) ? `(${text})` : text;
}

function importedText(sheet: CSSStyleSheet, seen: Set<string>): string {
  const parts: Array<string> = [];
  for (const rule of importsOf(sheet)) {
    const inner = importSheet(rule);
    const url = inner?.href;
    if (inner == null || url == null || seen.has(url)) continue;
    let text = `${importedText(inner, new Set([...seen, url]))}\n${based(inner, stateOf(inner).source)}`;
    if (rule.layerName != null)
      text = `@layer${rule.layerName === "" ? "" : ` ${rule.layerName}`} {\n${text}\n}`;
    if (rule.supportsText != null)
      text = `@supports ${supportsCondition(rule.supportsText)} {\n${text}\n}`;
    if (rule.media.mediaText !== "")
      text = `@media ${rule.media.mediaText} {\n${text}\n}`;
    parts.push(text);
  }
  return parts.join("\n");
}

function pendingImports(sheet: CSSStyleSheet): Array<Promise<void>> {
  const pending: Array<Promise<void>> = [];
  for (const rule of importsOf(sheet)) {
    const inner = importSheet(rule);
    const url = importURL(rule);
    const loading = url == null ? undefined : importing.get(url);
    if (loading != null) pending.push(loading);
    else if (inner != null) pending.push(...pendingImports(inner));
  }
  return pending;
}

function hasFailedImport(sheet: CSSStyleSheet): boolean {
  return importsOf(sheet).some((rule) => {
    const inner = importSheet(rule);
    return inner == null || hasFailedImport(inner);
  });
}

function afterImports(
  element: SNElement,
  owner: Owner,
  sheet: CSSStyleSheet,
): void {
  const pending = pendingImports(sheet);
  if (pending.length > 0) {
    void (async () => {
      await Promise.all(pending);
      afterImports(element, owner, sheet);
    })();
    return;
  }
  setTimeout(() => {
    if (owners.get(element) === owner)
      fire(element, hasFailedImport(sheet) ? "error" : "load");
  }, 0);
}

const sheetScopes = new WeakMap<object, Scope>();
const LIST = Symbol("StyleSheetList");

function isIndex(key: string | symbol): key is string {
  return typeof key === "string" && /^\d+$/.test(key);
}

function listScope(list: object): Scope {
  const scope = sheetScopes.get(list);
  if (scope == null) throw illegal();
  return scope;
}

class StyleSheetList {
  constructor(token?: symbol, scope?: Scope) {
    if (token !== LIST || scope == null)
      throw new TypeError(
        "Failed to construct 'StyleSheetList': Illegal constructor",
      );
    const list = new Proxy(this, {
      get(target, key, receiver) {
        if (isIndex(key)) return orderedSheets(scope)[Number(key)];
        return Reflect.get(target, key, receiver) as unknown;
      },
      has(target, key) {
        if (isIndex(key)) return Number(key) < orderedSheets(scope).length;
        return Reflect.has(target, key);
      },
      set(target, key, value: unknown, receiver) {
        if (isIndex(key)) throw unsupportedIndex("StyleSheetList", key);
        return Reflect.set(target, key, value, receiver);
      },
      deleteProperty(target, key) {
        if (!isIndex(key)) return Reflect.deleteProperty(target, key);
        if (Number(key) < orderedSheets(scope).length)
          throw unsupportedIndex("StyleSheetList", key, true);
        return true;
      },
      ownKeys(target) {
        return [
          ...orderedSheets(scope).map((_, index) => String(index)),
          ...Reflect.ownKeys(target),
        ];
      },
      getOwnPropertyDescriptor(target, key) {
        const sheet = isIndex(key) ? orderedSheets(scope)[Number(key)] : null;
        if (sheet == null) return Reflect.getOwnPropertyDescriptor(target, key);
        return {
          value: sheet,
          writable: false,
          enumerable: true,
          configurable: true,
        };
      },
    });
    sheetScopes.set(list, scope);
    return list;
  }

  get length(): number {
    return orderedSheets(listScope(this)).length;
  }

  item(index: number): CSSStyleSheet | null {
    return orderedSheets(listScope(this))[index] ?? null;
  }

  *[Symbol.iterator](): Iterator<CSSStyleSheet> {
    yield* orderedSheets(listScope(this));
  }
}

idl(StyleSheetList);

const hiddenFields = new WeakMap<object, Record<string, unknown>>();

const ruleArrays = new WeakMap<object, Array<unknown>>();

function rulesOf(list: object): Array<unknown> {
  const rules = ruleArrays.get(list);
  if (rules == null) throw illegal();
  return rules;
}

class CSSRuleList {
  constructor() {
    throw new TypeError(
      "Failed to construct 'CSSRuleList': Illegal constructor",
    );
  }

  get length(): number {
    return rulesOf(this).length;
  }

  item(...args: [index?: unknown]): unknown {
    if (args.length === 0) {
      rulesOf(this);
      throw new TypeError(
        "Failed to execute 'item' on 'CSSRuleList': 1 argument required, but only 0 present.",
      );
    }
    return rulesOf(this)[Number(args[0]) >>> 0] ?? null;
  }
}

idl(CSSRuleList);
Object.defineProperty(CSSRuleList.prototype, Symbol.iterator, {
  value: Array.prototype.values,
  writable: true,
  configurable: true,
});

const LIBRARY_ARRAY_METHODS = new Set([
  "every",
  "indexOf",
  "pop",
  "push",
  "reduce",
  "slice",
  "some",
  "splice",
]);

function ruleList(rules: Array<unknown>): object {
  const target = Object.create(CSSRuleList.prototype) as object;
  const list = new Proxy(target, {
    get(object, key, receiver) {
      if (isIndex(key)) return rules[Number(key)];
      if (typeof key === "string" && LIBRARY_ARRAY_METHODS.has(key))
        return (...args: Array<unknown>): unknown =>
          Reflect.apply(Reflect.get(Array.prototype, key), rules, args);
      return Reflect.get(object, key, receiver) as unknown;
    },
    set(object, key, value: unknown, receiver) {
      if (isIndex(key)) throw unsupportedIndex("CSSRuleList", key);
      return Reflect.set(object, key, value, receiver);
    },
    has(object, key) {
      if (isIndex(key)) return Number(key) < rules.length;
      return Reflect.has(object, key);
    },
    deleteProperty(object, key) {
      if (!isIndex(key)) return Reflect.deleteProperty(object, key);
      if (Number(key) < rules.length)
        throw unsupportedIndex("CSSRuleList", key, true);
      return true;
    },
    ownKeys(object) {
      return [...Array.from(rules.keys(), String), ...Reflect.ownKeys(object)];
    },
    getOwnPropertyDescriptor(object, key) {
      if (!isIndex(key) || Number(key) >= rules.length)
        return Reflect.getOwnPropertyDescriptor(object, key);
      return {
        value: rules[Number(key)],
        writable: false,
        enumerable: true,
        configurable: true,
      };
    },
    defineProperty(object, key, descriptor) {
      if (isIndex(key)) return false;
      return Reflect.defineProperty(object, key, descriptor);
    },
  });
  ruleArrays.set(list, rules);
  return list;
}

function setHidden(object: object, name: string, value: unknown): void {
  let fields = hiddenFields.get(object);
  if (fields == null) {
    fields = {};
    hiddenFields.set(object, fields);
  }
  fields[name] =
    name === "__cssRules" && Array.isArray(value) ? ruleList(value) : value;
}

function matchPositionTry(): void {
  Object.defineProperty(cssom.CSSPositionTryRule.prototype, "__style", {
    configurable: true,
    get(this: object): unknown {
      return hiddenFields.get(this)?.__style;
    },
    set(this: object, value: unknown) {
      if (value instanceof RuleStyle)
        Object.setPrototypeOf(value, CSSPositionTryDescriptors.prototype);
      setHidden(this, "__style", value);
    },
  });
}

function hideFields(prototype: object, names: Array<string>): void {
  for (const name of names)
    Object.defineProperty(prototype, name, {
      configurable: true,
      get(this: object): unknown {
        return hiddenFields.get(this)?.[name];
      },
      set(this: object, value: unknown) {
        setHidden(this, name, value);
      },
    });
}

const HIDDEN = [
  "__baseURL",
  "__conditionText",
  "__constructed",
  "__cssRules",
  "__disallowModification",
  "__end",
  "__ends",
  "__href",
  "__inherits",
  "__initialValue",
  "__layerName",
  "__media",
  "__name",
  "__namespaceURI",
  "__ownerNode",
  "__ownerRule",
  "__parentRule",
  "__parentStyleSheet",
  "__parseId",
  "__prefix",
  "__props",
  "__selectorText",
  "__start",
  "__starts",
  "__style",
  "__styleSheet",
  "__supportsText",
  "__syntax",
  "__title",
];

function hideMediaLength(): void {
  const lengths = new WeakMap<object, number>();
  Object.defineProperty(cssom.MediaList.prototype, "length", {
    configurable: true,
    enumerable: true,
    get(this: object): number {
      return lengths.get(this) ?? 0;
    },
    set(this: object, value: unknown) {
      lengths.set(this, Number(value));
    },
  });
}

function watchPrototype(prototype: object): void {
  for (const key of Object.getOwnPropertyNames(prototype)) {
    const descriptor = Object.getOwnPropertyDescriptor(prototype, key);
    if (!descriptor?.configurable) continue;
    const get: unknown = Reflect.get(descriptor, "get");
    const set: unknown = Reflect.get(descriptor, "set");
    const value: unknown = Reflect.get(descriptor, "value");
    if (typeof set === "function") {
      const watched: PropertyDescriptor = {
        ...descriptor,
        set(this: object, next: unknown) {
          Reflect.apply(set, this, [next]);
          edited(this);
        },
      };
      if (key === "media" && typeof get === "function")
        watched.get = function media(this: object): unknown {
          const list: unknown = Reflect.apply(get, this, []);
          if (list instanceof cssom.MediaList) mediaOwners.set(list, this);
          return list;
        };
      Object.defineProperty(prototype, key, watched);
    } else if (typeof value === "function" && MUTATORS.has(key))
      Object.defineProperty(prototype, key, {
        ...descriptor,
        value(this: object, ...args: Array<unknown>): unknown {
          const result: unknown = Reflect.apply(value, this, args);
          edited(this);
          return result;
        },
      });
  }
}

function keyText(text: string): string {
  return text
    .split(",")
    .map((key) => {
      const trimmed = key.trim().toLowerCase();
      if (trimmed === "from") return "0%";
      return trimmed === "to" ? "100%" : key.trim();
    })
    .join(", ");
}

function matchKeyframes(): void {
  const keys = new WeakMap<object, string>();
  Object.defineProperty(cssom.CSSKeyframeRule.prototype, "keyText", {
    configurable: true,
    get(this: object) {
      return keys.get(this) ?? "";
    },
    set(this: object, value: unknown) {
      keys.set(this, keyText(String(value)));
      edited(this);
    },
  });
  const names = new WeakMap<object, string>();
  const prototype: object = cssom.CSSKeyframesRule.prototype;
  const serialize: unknown = Reflect.get(
    Object.getOwnPropertyDescriptor(prototype, "cssText") ?? {},
    "get",
  );
  const spaced: object =
    typeof serialize === "function"
      ? (Object.create(prototype, {
          cssText: {
            configurable: true,
            get(this: object) {
              return String(Reflect.apply(serialize, this, [])).replace(
                " {\n",
                " { \n",
              );
            },
          },
        }) as object)
      : prototype;
  Object.defineProperty(prototype, "name", {
    configurable: true,
    get(this: object) {
      return names.get(this) ?? "";
    },
    set(this: object, value: unknown) {
      if (Object.getPrototypeOf(this) === prototype)
        Object.setPrototypeOf(this, spaced);
      names.set(this, String(value));
      edited(this);
    },
  });
}

function closing(text: string, start: number, end: string): number {
  for (let index = start + 1; index < text.length; index += 1) {
    const character = text[index];
    if (character === end) return index;
    if (character === "\\") index += 1;
    else if (character === '"' || character === "'")
      index = closing(text, index, character);
  }
  return text.length;
}

function attributeSelector(text: string): string {
  const match =
    /^\s*([^\s~|^$*=]+)\s*([~|^$*]?=)\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^\s"']+))\s*(?:([is])\s*)?$/i.exec(
      text,
    );
  if (match == null) return text.trim();
  const [, name, operator, double, single, bare, flag] = match;
  const value = double ?? single?.replaceAll('"', String.raw`\"`) ?? bare ?? "";
  return `${name}${operator}"${value}"${flag == null ? "" : ` ${flag}`}`;
}

function selectorParts(text: string): Array<string> {
  const parts: Array<string> = [];
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index] ?? "";
    if (character === "[") {
      const end = closing(text, index, "]");
      parts.push(`[${attributeSelector(text.slice(index + 1, end))}]`);
      index = end;
    } else if (character === "\\") {
      parts.push(text.slice(index, index + 2));
      index += 1;
    } else parts.push(character);
  }
  return parts;
}

function nesting(depth: number, part: string): number {
  if (part === "(") return depth + 1;
  return part === ")" ? Math.max(0, depth - 1) : depth;
}

function selectorText(text: string): string {
  let out = "";
  let depth = 0;
  let isSpaced = false;
  for (const part of selectorParts(text)) {
    const isTop = depth === 0;
    if (isTop && /^\s$/.test(part)) isSpaced = true;
    else if (isTop && COMBINATORS.has(part)) {
      out = `${out.trimEnd()}${part === "," ? ", " : ` ${part} `}`;
      isSpaced = false;
    } else {
      out += isSpaced && out !== "" && !out.endsWith(" ") ? ` ${part}` : part;
      isSpaced = false;
      depth = nesting(depth, part);
    }
  }
  return out.trim();
}

function normalizeSelectors(): void {
  const prototype: object = cssom.CSSStyleRule.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, "selectorText");
  const read: unknown = Reflect.get(descriptor ?? {}, "get");
  if (descriptor == null || typeof read !== "function") return;
  Object.defineProperty(prototype, "selectorText", {
    ...descriptor,
    get(this: object) {
      return selectorText(String(Reflect.apply(read, this, [])));
    },
  });
}

function lastDescriptors(text: string): string {
  const open = text.indexOf("{");
  if (open === -1) return text;
  const body = text.slice(open + 1).replace(/;?\s*\}\s*$/, "");
  const byName = new Map<string, string>();
  for (const part of body.split(";")) {
    const name = part.split(":", 1)[0]?.trim().toLowerCase() ?? "";
    if (name === "") continue;
    byName.delete(name);
    byName.set(name, part.trim());
  }
  return `${text.slice(0, open + 1)} ${[...byName.values()].join("; ")};}`;
}

function closeLastDescriptor(): void {
  const prototype: object = cssom.CSSPropertyRule.prototype;
  const parse: unknown = Reflect.get(prototype, "parse");
  if (typeof parse !== "function") return;
  const closed = Object.create(prototype, {
    parse: {
      configurable: true,
      value(this: object, text: string): unknown {
        return Reflect.apply(parse, this, [lastDescriptors(text)]);
      },
    },
  }) as object;
  Object.defineProperty(prototype, "__name", {
    configurable: true,
    get(this: object): unknown {
      return hiddenFields.get(this)?.__name;
    },
    set(this: object, value: unknown) {
      if (Object.getPrototypeOf(this) === prototype)
        Object.setPrototypeOf(this, closed);
      setHidden(this, "__name", value);
    },
  });
}

type Method = (...args: Array<unknown>) => unknown;

function replaceMethod(
  prototype: object,
  name: string,
  wrap: (
    original: Method,
  ) => (this: object, ...args: Array<unknown>) => unknown,
): void {
  const original: unknown = Reflect.get(prototype, name);
  if (typeof original !== "function") return;
  Object.defineProperty(prototype, name, {
    configurable: true,
    writable: true,
    value: wrap(original as Method),
  });
}

function ruleCount(owner: object): number {
  const rules: unknown = Reflect.get(owner, "cssRules");
  return (rules as { length: number }).length;
}

function sheetIndexError(
  method: string,
  index: number,
  length: number,
  isInsert: boolean,
): DOMException {
  const reason =
    !isInsert && length === 0
      ? "Style sheet is empty (length 0)."
      : `The index provided (${index}) is larger than the maximum index (${isInsert ? length : length - 1}).`;
  return new DOMException(
    `Failed to execute '${method}' on 'CSSStyleSheet': ${reason}`,
    "IndexSizeError",
  );
}

function groupingError(
  method: string,
  reason: string,
  name: string,
): DOMException {
  return new DOMException(
    `Failed to execute '${method}' on 'CSSGroupingRule': ${reason}`,
    name,
  );
}

function matchChromiumRuleErrors(): void {
  const sheet: object = cssom.CSSStyleSheet.prototype;
  replaceMethod(
    sheet,
    "deleteRule",
    (original) =>
      function deleteRule(this: object, ...args: Array<unknown>): unknown {
        if (args.length === 0) return Reflect.apply(original, this, args);
        const index = Number(args[0]) >>> 0;
        const length = ruleCount(this);
        if (index >= length)
          throw sheetIndexError("deleteRule", index, length, false);
        return Reflect.apply(original, this, [index]);
      },
  );
  replaceMethod(
    sheet,
    "removeRule",
    (original) =>
      function removeRule(this: object, ...args: Array<unknown>): unknown {
        const index = Number(args[0] ?? 0) >>> 0;
        const length = ruleCount(this);
        if (index >= length)
          throw sheetIndexError("removeRule", index, length, false);
        return Reflect.apply(original, this, [index]);
      },
  );
  replaceMethod(
    sheet,
    "addRule",
    (original) =>
      function addRule(this: object, ...args: Array<unknown>): unknown {
        const length = ruleCount(this);
        const index = args[2] === undefined ? length : Number(args[2]) >>> 0;
        if (index > length)
          throw sheetIndexError("addRule", index, length, true);
        return Reflect.apply(original, this, args);
      },
  );
  const grouping: unknown = Reflect.get(
    Reflect.get(cssom, "CSSGroupingRule"),
    "prototype",
  );
  if (typeof grouping !== "object" || grouping === null) return;
  replaceMethod(
    grouping,
    "deleteRule",
    (original) =>
      function deleteRule(this: object, ...args: Array<unknown>): unknown {
        if (args.length === 0) return Reflect.apply(original, this, args);
        const index = Number(args[0]) >>> 0;
        if (index >= ruleCount(this))
          throw groupingError(
            "deleteRule",
            `the index ${index} is greater than the length of the rule list.`,
            "IndexSizeError",
          );
        return Reflect.apply(original, this, [index]);
      },
  );
  replaceMethod(
    grouping,
    "insertRule",
    (original) =>
      function insertRule(this: object, ...args: Array<unknown>): unknown {
        if (args.length === 0) return Reflect.apply(original, this, args);
        const index = Number(args[1] ?? 0) >>> 0;
        if (index > ruleCount(this))
          throw groupingError(
            "insertRule",
            `the index ${index} must be less than or equal to the length of the rule list.`,
            "IndexSizeError",
          );
        try {
          return parseInMode(rootSheet(this)?.ownerNode, () =>
            Reflect.apply(original, this, [args[0], index]),
          );
        } catch (error) {
          if (!(error instanceof DOMException) || error.name !== "SyntaxError")
            throw error;
          throw groupingError(
            "insertRule",
            `the rule '${String(args[0])}' is invalid and cannot be parsed.`,
            "SyntaxError",
          );
        }
      },
  );
}

function setUp(): Record<string, unknown> {
  const globals: Record<string, unknown> = {};
  matchChromiumRuleErrors();
  const errors = { DOMException, TypeError, RangeError, SyntaxError };
  for (const [name, value] of Object.entries(cssom)) {
    if (typeof value !== "function" || !EXPOSED.has(name)) continue;
    Object.defineProperty(value, "name", { value: name });
    Object.defineProperty(value.prototype, Symbol.toStringTag, {
      configurable: true,
      value: name,
    });
    watchPrototype(value.prototype as object);
    globals[name] = value;
  }
  for (const type of [cssom.CSSRule, cssom.StyleSheet])
    Object.defineProperty(type.prototype, "__globalObject", { value: errors });
  watchPrototype(cssom.CSSStyleSheet.prototype);
  for (const prototype of [cssom.CSSRule.prototype, cssom.StyleSheet.prototype])
    hideFields(prototype, HIDDEN);
  hideFields(RuleStyle.prototype, ["__starts", "__ends"]);
  hideFields(cssom.StyleSheet.prototype, ["disabled"]);
  hideFields(cssom.CSSKeyframesRule.prototype, ["cssRules"]);
  hideFields(cssom.CSSLayerBlockRule.prototype, ["name"]);
  hideFields(cssom.CSSLayerStatementRule.prototype, ["nameList"]);
  Object.defineProperty(cssom.CSSKeyframesRule.prototype, "length", {
    configurable: true,
    get(this: { cssRules: cssom.CSSRuleList }) {
      return this.cssRules.length;
    },
  });
  matchPositionTry();
  Object.assign(globals, upgradeRules(edited));
  hideMediaLength();
  matchKeyframes();
  closeLastDescriptor();
  normalizeSelectors();
  cssom.setCSSStyleDeclaration(RuleStyle);
  for (const [name, type] of [
    ["CSSStyleSheet", CSSStyleSheet],
    ["CSSRuleList", CSSRuleList],
    ["StyleSheetList", StyleSheetList],
    ["CSSStyleDeclaration", CSSStyleDeclaration],
    ["CSSPositionTryDescriptors", CSSPositionTryDescriptors],
  ] as const) {
    Object.defineProperty(type, "name", { value: name });
    globals[name] = type;
  }
  return globals;
}

const globals = setUp();

function ancestry(node: SNNode): Array<SNNode> {
  const out: Array<SNNode> = [];
  for (
    let current: SNNode | null = node;
    current != null;
    current = slots(current).parent
  )
    out.push(current);
  return out.toReversed();
}

function treeOrder(left: SNNode, right: SNNode): number {
  const leftPath = ancestry(left);
  const rightPath = ancestry(right);
  let depth = 0;
  while (leftPath[depth] != null && leftPath[depth] === rightPath[depth])
    depth += 1;
  const leftBranch = leftPath[depth];
  if (leftBranch == null) return -1;
  const rightBranch = rightPath[depth];
  if (rightBranch == null) return 1;
  for (
    let sibling = slots(leftBranch).next;
    sibling != null;
    sibling = slots(sibling).next
  )
    if (sibling === rightBranch) return -1;
  return 1;
}

function orderedSheets(scope: Scope): Array<CSSStyleSheet> {
  scope.ordered ??= [...scope.owners].toSorted(treeOrder).flatMap((element) => {
    const sheet = owners.get(element)?.sheet;
    return sheet == null ? [] : [sheet];
  });
  return scope.ordered;
}

function coreText(sheet: CSSStyleSheet): string {
  const state = stateOf(sheet);
  if (state.isDirty) {
    state.isDirty = false;
    state.source = Array.from(parsedRules(sheet), (rule) => rule.cssText).join(
      "\n",
    );
  }
  const imports = importedText(sheet, new Set());
  const own =
    imports === "" && state.base == null
      ? state.source
      : based(sheet, state.source);
  const source = imports === "" ? own : `${imports}\n${own}`;
  const { mediaText } = sheet.media;
  const text =
    mediaText === "" || source.trim() === ""
      ? source
      : `@media ${mediaText} {\n${source}\n}`;
  const owner = scopeOwner(sheet, text);
  return owner == null ? text : `@-sn-owner ${owner};\n${text}`;
}

function scopeOwner(sheet: CSSStyleSheet, text: string): number | null {
  if (!/@scope/i.test(text)) return null;
  const node: unknown = Reflect.get(topSheet(sheet), "__ownerNode");
  if (!(node instanceof SNElement)) return null;
  const parent = node.parentNode;
  if (parent instanceof SNShadowRoot) return slots(parent.host).nodeId;
  return parent instanceof SNElement ? slots(parent).nodeId : null;
}

function wantedSheets(
  scope: Scope,
): Array<{ sheet: CSSStyleSheet; text: string }> {
  const adopted = scope.adopted.filter(
    (sheet, index) => scope.adopted.lastIndexOf(sheet) === index,
  );
  const wanted: Array<{ sheet: CSSStyleSheet; text: string }> = [];
  for (const sheet of [...orderedSheets(scope), ...adopted]) {
    if (sheet.disabled) continue;
    const text = coreText(sheet);
    if (text.trim() !== "") wanted.push({ sheet, text });
  }
  return wanted;
}

function syncScopes(): void {
  for (const scope of stale) {
    const wanted = wantedSheets(scope);
    const { applied } = scope;
    let kept = 0;
    while (
      kept < applied.length &&
      kept < wanted.length &&
      applied[kept]?.sheet === wanted[kept]?.sheet &&
      applied[kept]?.text === wanted[kept]?.text
    )
      kept += 1;
    for (const entry of applied.splice(kept)) removeStyle(entry.id);
    for (const { sheet, text } of wanted.slice(kept))
      applied.push({ sheet, text, id: addStyle(text, scope.id) });
  }
  stale.clear();
}

function isStyleType(element: SNElement): boolean {
  const type = (readAttribute(element, "type") ?? "").trim().toLowerCase();
  return type === "" || type === "text/css";
}

function linkURL(element: SNElement): string | null {
  const rel = (readAttribute(element, "rel") ?? "").toLowerCase().split(/\s+/);
  const href = readAttribute(element, "href") ?? "";
  if (!rel.includes("stylesheet") || href.trim() === "") return null;
  try {
    return new URL(href.trim(), document.baseURI).href;
  } catch {
    return null;
  }
}

function sourceKey(element: SNElement): string | null {
  if (!element.isConnected) return null;
  if (slots(element).tag === "link")
    return element.ownerDocument === document ? linkURL(element) : null;
  return isStyleType(element) ? (element.textContent ?? "") : null;
}

function describe(sheet: CSSStyleSheet, element: SNElement): void {
  quietly(() => {
    sheet.media.mediaText = readAttribute(element, "media") ?? "";
  });
  const title = readAttribute(element, "title") ?? "";
  Reflect.set(sheet, "__title", title === "" ? null : title);
}

function ownedSheet(
  element: SNElement,
  scope: Scope,
  { source, base }: Loaded,
  href: string | null,
): CSSStyleSheet {
  const sheet = new CSSStyleSheet();
  Reflect.set(sheet, "__constructed", false);
  Reflect.set(sheet, "__ownerNode", element);
  Reflect.set(sheet, "__href", href);
  const state = stateOf(sheet);
  state.source = source;
  state.base = base;
  state.isParsed = false;
  state.scopes.add(scope);
  if (href != null && !href.startsWith("data:"))
    state.isOriginClean =
      element.hasAttribute("crossorigin") ||
      new URL(href).origin === new URL(documentURL(document)).origin;
  describe(sheet, element);
  return sheet;
}

function release(element: SNElement, owner: Owner): void {
  owners.delete(element);
  owner.scope.owners.delete(element);
  owner.scope.ordered = null;
  markStale(owner.scope);
  if (owner.sheet == null) return;
  stateOf(owner.sheet).scopes.delete(owner.scope);
  Reflect.set(owner.sheet, "__ownerNode", null);
}

function fire(element: SNElement, type: string): void {
  const event = new Event(type);
  trust(event);
  dispatch(element, event);
}

function decodeData(url: string): string | null {
  const comma = url.indexOf(",");
  if (comma === -1) return null;
  const header = url.slice("data:".length, comma).toLowerCase();
  const body = url.slice(comma + 1);
  try {
    if (!header.endsWith(";base64")) return decodeURIComponent(body);
    const binary = atob(decodeURIComponent(body));
    return new TextDecoder().decode(
      Uint8Array.from(binary, (character) => character.codePointAt(0) ?? 0),
    );
  } catch {
    return null;
  }
}

function atHand(url: string): Loaded | null {
  const isData = url.startsWith("data:");
  const source = bundled.get(url) ?? (isData ? decodeData(url) : null);
  return source == null ? null : { source, base: isData ? null : url };
}

function loaded(element: SNElement, owner: Owner, found: Loaded): void {
  owner.sheet = ownedSheet(element, owner.scope, found, owner.key);
  owner.scope.ordered = null;
  markStale(owner.scope);
}

async function refuse(element: SNElement, owner: Owner): Promise<void> {
  await Promise.resolve();
  if (owners.get(element) === owner) fire(element, "error");
}

async function load(element: SNElement, owner: Owner): Promise<void> {
  if (
    !isAllowedURL(elementPolicies(element), "style-src-elem", owner.key, {
      nonce: nonceOf(element),
    })
  )
    return refuse(element, owner);
  if (owner.key.startsWith("data:") || bundled.has(owner.key)) {
    const found = atHand(owner.key);
    if (found != null) loaded(element, owner, found);
    await Promise.resolve();
    if (owners.get(element) !== owner) return;
    if (owner.sheet == null) fire(element, "error");
    else afterImports(element, owner, owner.sheet);
    return;
  }
  let found: Loaded;
  try {
    found = await loadSubresource({
      kind: "style",
      url: owner.key,
      integrity: element.getAttribute("integrity") ?? "",
      isCors: element.hasAttribute("crossorigin"),
    });
  } catch {
    if (owners.get(element) === owner) fire(element, "error");
    return;
  }
  if (owners.get(element) !== owner) return;
  loaded(element, owner, found);
  if (owner.sheet != null) afterImports(element, owner, owner.sheet);
}

export function provideSheet(url: string, source: string): void {
  bundled.set(url, source);
  for (const [element, owner] of owners)
    if (owner.key === url && slots(element).tag === "link")
      loaded(element, owner, { source, base: url });
}

function ownerChanged(element: SNElement): void {
  const key = sourceKey(element);
  const previous = owners.get(element);
  const scope = key == null ? null : scopeOf(keyOf(element.getRootNode()));
  if (previous != null && (previous.scope !== scope || previous.key !== key))
    release(element, previous);
  if (key == null || scope == null) return;
  const current = owners.get(element);
  if (current == null) {
    const owner: Owner = { scope, key, sheet: null };
    owners.set(element, owner);
    scope.owners.add(element);
    if (slots(element).tag !== "style") void load(element, owner);
    else if (
      isAllowedInline(elementPolicies(element), "style-src-elem", key, {
        element,
        nonce: nonceOf(element),
      })
    ) {
      owner.sheet = ownedSheet(
        element,
        scope,
        { source: key, base: null },
        null,
      );
      afterImports(element, owner, owner.sheet);
    }
  } else if (current.sheet != null) describe(current.sheet, element);
  scope.ordered = null;
  markStale(scope);
}

function adoptable(
  value: unknown,
  interfaceName: string,
  scope: Scope,
): CSSStyleSheet {
  if (!(value instanceof CSSStyleSheet))
    throw new TypeError(
      `Failed to set the 'adoptedStyleSheets' property on '${interfaceName}': Failed to convert value to 'CSSStyleSheet'.`,
    );
  if (Reflect.get(value, "__constructed") !== true)
    throw new DOMException(
      `Failed to set the 'adoptedStyleSheets' property on '${interfaceName}': Can't adopt non-constructed stylesheets.`,
      "NotAllowedError",
    );
  if (!scope.isRendered)
    throw new DOMException(
      `Failed to set the 'adoptedStyleSheets' property on '${interfaceName}': Sharing constructed stylesheets in multiple documents is not allowed`,
      "NotAllowedError",
    );
  return value;
}

type Adoption = {
  observed: Array<CSSStyleSheet>;
  assign: (value: Iterable<unknown>) => void;
};

const adoptions = new WeakMap<Scope, Adoption>();
const sheetLists = new WeakMap<Scope, StyleSheetList>();

function adoption(key: ScopeKey): Adoption {
  const scope = scopeOf(key);
  const found = adoptions.get(scope);
  if (found != null) return found;
  const interfaceName = scope.isDocument ? "Document" : "ShadowRoot";
  const list: Array<CSSStyleSheet> = [];
  const update = (): void => {
    for (const sheet of scope.adopted) stateOf(sheet).scopes.delete(scope);
    scope.adopted = list.filter((sheet) => sheet instanceof CSSStyleSheet);
    for (const sheet of scope.adopted) stateOf(sheet).scopes.add(scope);
    markStale(scope);
  };
  const assign = (value: Iterable<unknown>): void => {
    const sheets = [...value].map((sheet) => {
      if (sheet instanceof CSSStyleSheet) return sheet;
      throw new TypeError(
        `Failed to set the 'adoptedStyleSheets' property on '${interfaceName}': Failed to convert value to 'CSSStyleSheet'.`,
      );
    });
    list.length = 0;
    try {
      for (const sheet of sheets)
        list.push(adoptable(sheet, interfaceName, scope));
    } finally {
      update();
    }
  };
  const observed = new Proxy(list, {
    set(array, key, value: unknown) {
      const next =
        typeof key === "string" && /^\d+$/.test(key)
          ? adoptable(value, interfaceName, scope)
          : value;
      const isSet = Reflect.set(array, key, next);
      update();
      return isSet;
    },
    deleteProperty(array, key) {
      const isDeleted = Reflect.deleteProperty(array, key);
      update();
      return isDeleted;
    },
  });
  const created = { observed, assign };
  adoptions.set(scope, created);
  return created;
}

function sheetList(key: ScopeKey): StyleSheetList {
  const scope = scopeOf(key);
  const found = sheetLists.get(scope);
  if (found != null) return found;
  const list = new StyleSheetList(LIST, scope);
  sheetLists.set(scope, list);
  return list;
}

function defineSheets(target: object): void {
  Object.defineProperties(target, {
    adoptedStyleSheets: {
      configurable: true,
      enumerable: true,
      get(this: object) {
        return adoption(keyOf(this)).observed;
      },
      set(this: object, value: Iterable<unknown>) {
        adoption(keyOf(this)).assign(value);
      },
    },
    styleSheets: {
      configurable: true,
      enumerable: true,
      get(this: object) {
        return sheetList(keyOf(this));
      },
    },
  });
}

watchSheetOwners((element) => {
  if (slots(element).tag === "link") linkResourceChanged(element);
  ownerChanged(element);
});
beforeFlush(syncScopes);
defineSheets(SNShadowRoot.prototype);

export function installStyleSheets(): Record<string, unknown> {
  if (!installed.isDone) {
    installed.isDone = true;
    defineSheets(SNDocument.prototype);
    interfaces.define({
      media: {
        configurable: true,
        get(this: SNElement) {
          return this.getAttribute("media") ?? "";
        },
        set(this: SNElement, value: unknown) {
          this.setAttribute("media", String(value));
        },
      },
      sheet: {
        configurable: true,
        get(this: SNElement) {
          return owners.get(this)?.sheet ?? null;
        },
      },
    });
  }
  return globals;
}
