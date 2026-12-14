import * as cssom from "@acemir/cssom";
import { addStyle } from "#renderer";
import { DOMException } from "#web/events";
import { CSSStyleDeclaration } from "./style.ts";

type Token = {
  kind: "ident" | "string" | "integer" | "comma" | "other";
  text: string;
};

type Item =
  | { kind: "declaration"; name: string; value: string }
  | { kind: "block"; name: string; prelude: string; body: string };

type Parameter = {
  name: string;
  type: string;
  defaultValue: string | undefined;
  text: string;
};

const CSS_WIDE = new Set([
  "initial",
  "inherit",
  "unset",
  "revert",
  "revert-layer",
  "default",
]);

const GENERIC_FAMILIES = new Set([
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "fantasy",
  "system-ui",
  "math",
  "emoji",
  "fangsong",
  "ui-serif",
  "ui-sans-serif",
  "ui-monospace",
  "ui-rounded",
]);

const FIXED_COUNTER_STYLES = new Set([
  "decimal",
  "disc",
  "square",
  "circle",
  "disclosure-open",
  "disclosure-closed",
]);

const PREDEFINED_COUNTER_STYLES = new Set([
  ...FIXED_COUNTER_STYLES,
  "decimal-leading-zero",
  "arabic-indic",
  "armenian",
  "upper-armenian",
  "lower-armenian",
  "bengali",
  "cambodian",
  "khmer",
  "cjk-decimal",
  "devanagari",
  "georgian",
  "gujarati",
  "gurmukhi",
  "hebrew",
  "kannada",
  "lao",
  "malayalam",
  "mongolian",
  "myanmar",
  "oriya",
  "persian",
  "lower-roman",
  "upper-roman",
  "tamil",
  "telugu",
  "thai",
  "tibetan",
  "lower-alpha",
  "lower-latin",
  "upper-alpha",
  "upper-latin",
  "lower-greek",
  "hiragana",
  "hiragana-iroha",
  "katakana",
  "katakana-iroha",
  "cjk-earthly-branch",
  "cjk-heavenly-stem",
  "japanese-informal",
  "japanese-formal",
  "korean-hangul-formal",
  "korean-hanja-informal",
  "korean-hanja-formal",
  "simp-chinese-informal",
  "simp-chinese-formal",
  "trad-chinese-informal",
  "trad-chinese-formal",
  "ethiopic-numeric",
]);

const COUNTER_DESCRIPTORS = [
  ["system", "system"],
  ["symbols", "symbols"],
  ["additive-symbols", "additiveSymbols"],
  ["negative", "negative"],
  ["prefix", "prefix"],
  ["suffix", "suffix"],
  ["pad", "pad"],
  ["range", "range"],
  ["fallback", "fallback"],
  ["speak-as", "speakAs"],
] as const;

const SPEAK_AS = new Set(["auto", "bullets", "numbers", "words", "spell-out"]);

const FEATURE_LIMITS = new Map([
  ["annotation", 1],
  ["ornaments", 1],
  ["stylistic", 1],
  ["swash", 1],
  ["character-variant", 2],
  ["styleset", Infinity],
]);

const COUNTER_SYSTEMS = new Set([
  "cyclic",
  "numeric",
  "alphabetic",
  "symbolic",
  "additive",
]);

const PALETTE_DESCRIPTORS = ["font-family", "base-palette", "override-colors"];

const SYNTAX_TYPES = new Set([
  "angle",
  "color",
  "custom-ident",
  "image",
  "integer",
  "length",
  "length-percentage",
  "number",
  "percentage",
  "resolution",
  "string",
  "time",
  "transform-function",
  "transform-list",
  "url",
]);

const IDENT = /^(?:--|-?(?:[a-z_\P{ASCII}]|\\.))(?:[\w\-\P{ASCII}]|\\.)*$/iu;

const RELATIVE =
  /var\(|env\(|attr\(|\d(?:r?em|r?ex|r?cap|r?ch|r?ic|r?lh|[sld]?v(?:[whib]|min|max)|cq(?:[whib]|min|max))\b/i;

const DEPTH: Record<string, number> = {
  "(": 1,
  "[": 1,
  "{": 1,
  ")": -1,
  "]": -1,
  "}": -1,
};

const hooks: { edited: (item: unknown) => void } = { edited: () => {} };
const registered = new Set<string>();
const counterValues = new WeakMap<object, Map<string, string>>();
const counterNames = new WeakMap<object, string>();
const functionOwners = new WeakMap<object, object>();

function scan(
  text: string,
  from: number,
  isEnd: (character: string, depth: number) => boolean,
): number {
  let depth = 0;
  let quote = "";
  for (let index = from; index < text.length; index += 1) {
    const character = text[index] ?? "";
    if (quote === "") {
      if (character === '"' || character === "'") quote = character;
      depth += DEPTH[character] ?? 0;
      if (isEnd(character, depth)) return index;
    } else if (character === "\\") {
      index += 1;
    } else if (character === quote) {
      quote = "";
    }
  }
  return text.length;
}

function closing(text: string, open: number): number {
  return scan(
    text,
    open,
    (character, depth) =>
      depth === 0 && (character === "}" || character === ")"),
  );
}

function splitTopLevel(text: string, separator: string): Array<string> {
  const out: Array<string> = [];
  let start = 0;
  for (;;) {
    const end = scan(
      text,
      start,
      (character, depth) => character === separator && depth === 0,
    );
    out.push(text.slice(start, end));
    if (end >= text.length) return out;
    start = end + 1;
  }
}

function readString(text: string, start: number): [Token, number] | null {
  const quote = text[start];
  let value = "";
  let index = start + 1;
  while (index < text.length && text[index] !== quote) {
    if (text[index] === "\\") index += 1;
    value += text[index] ?? "";
    index += 1;
  }
  return index < text.length
    ? [{ kind: "string", text: value }, index + 1]
    : null;
}

function wordKind(word: string): Token["kind"] {
  if (/^[+-]?\d+$/.test(word)) return "integer";
  return IDENT.test(word) ? "ident" : "other";
}

function readWord(text: string, start: number): [Token, number] {
  const end = scan(
    text,
    start,
    (character, depth) =>
      depth === 0 && (character === "," || /\s/.test(character)),
  );
  const word = text.slice(start, end);
  return [{ kind: wordKind(word), text: word }, end];
}

function tokens(text: string): Array<Token> | null {
  const out: Array<Token> = [];
  let index = 0;
  while (index < text.length) {
    const character = text[index] ?? "";
    if (/\s/.test(character)) {
      index += 1;
    } else if (character === ",") {
      out.push({ kind: "comma", text: "," });
      index += 1;
    } else {
      const read =
        character === '"' || character === "'"
          ? readString(text, index)
          : readWord(text, index);
      if (read == null) return null;
      out.push(read[0]);
      index = read[1];
    }
  }
  return out;
}

function readBlock(body: string, start: number): [Item | null, number] {
  const open = body.indexOf("{", start);
  const semicolon = body.indexOf(";", start);
  if (open === -1 || (semicolon !== -1 && semicolon < open))
    return [null, semicolon === -1 ? body.length : semicolon + 1];
  const end = closing(body, open);
  const head = body.slice(start + 1, open).trim();
  const name = /^[\w-]+/.exec(head)?.[0] ?? "";
  const item: Item = {
    kind: "block",
    name: name.toLowerCase(),
    prelude: head.slice(name.length).trim(),
    body: body.slice(open + 1, end),
  };
  return [item, end + 1];
}

function readDeclaration(body: string, start: number): [Item | null, number] {
  const end = scan(
    body,
    start,
    (character, depth) => character === ";" && depth === 0,
  );
  const text = body.slice(start, end);
  const colon = text.indexOf(":");
  if (colon === -1) return [null, end + 1];
  const name = text.slice(0, colon).trim();
  const item: Item = {
    kind: "declaration",
    name: name.startsWith("--") ? name : name.toLowerCase(),
    value: text
      .slice(colon + 1)
      .trim()
      .replace(/\s*!\s*important$/i, ""),
  };
  return [item, end + 1];
}

function items(body: string): Array<Item> {
  const out: Array<Item> = [];
  let index = 0;
  while (index < body.length) {
    if (/\s/.test(body[index] ?? "")) {
      index += 1;
      continue;
    }
    const [item, next] =
      body[index] === "@"
        ? readBlock(body, index)
        : readDeclaration(body, index);
    if (item != null) out.push(item);
    index = next;
  }
  return out;
}

function quoted(value: string): string {
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', String.raw`\"`)}"`;
}

function groups(list: Array<Token>): Array<Array<Token>> {
  const out: Array<Array<Token>> = [[]];
  for (const token of list) {
    if (token.kind === "comma") out.push([]);
    else out.at(-1)?.push(token);
  }
  return out;
}

function symbol(token: Token | undefined): string | null {
  if (token?.kind === "string") return quoted(token.text);
  return token?.kind === "ident" ? token.text : null;
}

function integer(token: Token | undefined, minimum = -Infinity): number | null {
  if (token?.kind !== "integer") return null;
  const value = Number(token.text);
  return value >= minimum ? value : null;
}

function counterName(token: Token | undefined): string | null {
  if (token?.kind !== "ident") return null;
  const lower = token.text.toLowerCase();
  if (lower === "none" || CSS_WIDE.has(lower)) return null;
  return PREDEFINED_COUNTER_STYLES.has(lower) ? lower : token.text;
}

function symbols(list: Array<Token>, maximum: number): string | null {
  const out = list.map((token) => symbol(token));
  if (out.length === 0 || out.length > maximum) return null;
  return out.includes(null) ? null : out.join(" ");
}

function weighted(list: Array<Token>): [number, string] | null {
  const [first, second] = list;
  if (list.length !== 2) return null;
  const weight = integer(first, 0) ?? integer(second, 0);
  const text = symbol(first?.kind === "integer" ? second : first);
  return weight == null || text == null ? null : [weight, text];
}

function fixedSystem(list: Array<Token>): string | null {
  if (list.length === 1) return "fixed 1";
  const start = integer(list[1]);
  return start != null && list.length === 2 ? `fixed ${start}` : null;
}

function counterSystem(list: Array<Token>): string | null {
  const [first, second] = list;
  const keyword = first?.kind === "ident" ? first.text.toLowerCase() : "";
  if (COUNTER_SYSTEMS.has(keyword)) return list.length === 1 ? keyword : null;
  if (keyword === "fixed") return fixedSystem(list);
  if (keyword !== "extends" || list.length !== 2) return null;
  const name = counterName(second);
  return name == null ? null : `extends ${name}`;
}

function additiveSymbols(list: Array<Token>): string | null {
  const out: Array<string> = [];
  let last = Infinity;
  for (const group of groups(list)) {
    const pair = weighted(group);
    if (pair == null || pair[0] >= last) return null;
    [last] = pair;
    out.push(pair.join(" "));
  }
  return out.join(", ");
}

function rangeBound(token: Token, isLower: boolean): number | null {
  if (token.kind === "integer") return Number(token.text);
  if (token.kind !== "ident" || token.text.toLowerCase() !== "infinite")
    return null;
  return isLower ? -Infinity : Infinity;
}

function counterRange(list: Array<Token>): string | null {
  if (list.length === 1 && list[0]?.text.toLowerCase() === "auto")
    return "auto";
  const out: Array<string> = [];
  for (const group of groups(list)) {
    const [lower, upper] = group.map((token, index) =>
      rangeBound(token, index === 0),
    );
    if (lower == null || upper == null || group.length !== 2 || lower > upper)
      return null;
    out.push(
      [lower, upper]
        .map((bound) => (Number.isFinite(bound) ? String(bound) : "infinite"))
        .join(" "),
    );
  }
  return out.join(", ");
}

function speakAs(list: Array<Token>): string | null {
  const [first] = list;
  if (first?.kind !== "ident" || list.length !== 1) return null;
  return SPEAK_AS.has(first.text.toLowerCase())
    ? first.text
    : counterName(first);
}

const COUNTER_VALIDATORS: Record<
  string,
  (list: Array<Token>) => string | null
> = {
  system: counterSystem,
  symbols: (list) => symbols(list, Infinity),
  "additive-symbols": additiveSymbols,
  negative: (list) => symbols(list, 2),
  prefix: (list) => symbols(list, 1),
  suffix: (list) => symbols(list, 1),
  pad: (list) => weighted(list)?.join(" ") ?? null,
  range: counterRange,
  fallback: (list) => (list.length === 1 ? counterName(list[0]) : null),
  "speak-as": speakAs,
};

function validCounter(descriptor: string, value: string): string | null {
  const validate = COUNTER_VALIDATORS[descriptor];
  const list = tokens(value);
  if (validate == null || list == null || list.length === 0) return null;
  return validate(list);
}

function counterStyleName(value: string): string | null {
  const list = tokens(value);
  if (list?.length !== 1) return null;
  const name = counterName(list[0]);
  return name == null || FIXED_COUNTER_STYLES.has(name.toLowerCase())
    ? null
    : name;
}

function valuesOf(rule: object): Map<string, string> {
  const known = counterValues.get(rule);
  if (known != null) return known;
  const created = new Map<string, string>();
  counterValues.set(rule, created);
  return created;
}

function counterDescriptor(
  descriptor: string,
): PropertyDescriptor & ThisType<object> {
  return {
    configurable: true,
    enumerable: true,
    get(this: object) {
      return valuesOf(this).get(descriptor) ?? "";
    },
    set(this: object, value: unknown) {
      const values = valuesOf(this);
      const next = validCounter(descriptor, String(value));
      const system = (values.get("system") ?? "").split(" ", 1)[0];
      const isSameSystem =
        descriptor !== "system" || next?.split(" ", 1)[0] === system;
      if (next == null || !isSameSystem) return;
      values.set(descriptor, next);
      hooks.edited(this);
    },
  };
}

function installCounterStyle(): void {
  const prototype: object = cssom.CSSCounterStyleRule.prototype;
  Object.defineProperties(prototype, {
    name: {
      configurable: true,
      get(this: object) {
        return counterNames.get(this) ?? "";
      },
      set(this: object, value: unknown) {
        const name = counterStyleName(String(value));
        if (name == null) return;
        counterNames.set(this, name);
        hooks.edited(this);
      },
    },
    parse: {
      configurable: true,
      value(this: object, text: string) {
        const values = valuesOf(this);
        const body = text.slice(text.indexOf("{") + 1, text.lastIndexOf("}"));
        for (const item of items(body)) {
          const value =
            item.kind === "declaration"
              ? validCounter(item.name, item.value)
              : null;
          if (value != null) values.set(item.name, value);
        }
      },
    },
    cssText: {
      configurable: true,
      get(this: object & { name: string }) {
        const values = valuesOf(this);
        const body = COUNTER_DESCRIPTORS.filter(([descriptor]) =>
          values.has(descriptor),
        )
          .map(
            ([descriptor]) =>
              ` ${descriptor}: ${values.get(descriptor) ?? ""};`,
          )
          .join("");
        return `@counter-style ${this.name} {${body} }`;
      },
    },
  });
  for (const [descriptor, property] of COUNTER_DESCRIPTORS)
    Object.defineProperty(prototype, property, counterDescriptor(descriptor));
}

function familyName(text: string): string | null {
  const list = tokens(text.trim());
  const [first] = list ?? [];
  if (list == null || first == null) return null;
  if (first.kind === "string" && list.length === 1) {
    const lower = first.text.toLowerCase();
    const isBare =
      IDENT.test(first.text) &&
      !GENERIC_FAMILIES.has(lower) &&
      !CSS_WIDE.has(lower);
    return isBare ? first.text : quoted(first.text);
  }
  if (list.some((token) => token.kind !== "ident")) return null;
  if (list.length > 1) return quoted(list.map((token) => token.text).join(" "));
  const lower = first.text.toLowerCase();
  return GENERIC_FAMILIES.has(lower) || CSS_WIDE.has(lower) ? null : first.text;
}

function familyList(text: string): string | null {
  const names = splitTopLevel(text, ",").map((part) => familyName(part));
  return names.includes(null) ? null : names.join(", ");
}

function specifiedColor(value: string): string | null {
  let text = "";
  const style = new CSSStyleDeclaration({
    read: () => text,
    write: (next: string) => {
      text = next;
    },
  });
  style.setProperty("color", value);
  const color = style.getPropertyValue("color");
  return color === "" || /currentcolor/i.test(color) ? null : color;
}

function basePalette(list: Array<Token>): string | null {
  const [first] = list;
  if (first == null || list.length !== 1) return null;
  const keyword = first.text.toLowerCase();
  if (first.kind === "ident" && (keyword === "light" || keyword === "dark"))
    return keyword;
  const index = integer(first, 0);
  return index == null ? null : String(index);
}

function overrideColors(value: string): string | null {
  const out: Array<string> = [];
  for (const part of splitTopLevel(value, ",")) {
    const trimmed = part.trim();
    const space = trimmed.search(/\s/);
    if (space === -1) return null;
    const index = integer(tokens(trimmed.slice(0, space))?.[0], 0);
    const color = specifiedColor(trimmed.slice(space + 1));
    if (index == null || color == null) return null;
    out.push(`${index} ${color}`);
  }
  return out.join(", ");
}

function paletteDescriptor(name: string, value: string): string | null {
  if (name === "font-family") return familyList(value);
  if (name === "override-colors") return overrideColors(value);
  const list = tokens(value);
  return name === "base-palette" && list != null ? basePalette(list) : null;
}

function featureEntries(
  body: string,
  maximum: number,
): Array<[string, Array<number>]> | null {
  const out: Array<[string, Array<number>]> = [];
  for (const item of items(body)) {
    if (item.kind !== "declaration") return null;
    const values = (tokens(item.value) ?? []).map((token) => integer(token, 0));
    const numbers = values.filter((value) => value != null);
    if (
      numbers.length !== values.length ||
      numbers.length === 0 ||
      numbers.length > maximum
    )
      return null;
    out.push([item.name, numbers]);
  }
  return out;
}

function syntaxOf(text: string): string | null {
  const trimmed = text.trim();
  const inner = /^type\(([\s\S]*)\)$/i.exec(trimmed)?.[1]?.trim() ?? trimmed;
  if (inner === "*") return inner;
  const parts = inner.split("|").map((part) => part.trim());
  for (const part of parts) {
    const type = /^<([a-z-]+)>[+#]?$/.exec(part)?.[1];
    const isValid =
      type == null
        ? /^[a-z_-][\w-]*[+#]?$/i.test(part)
        : SYNTAX_TYPES.has(type);
    if (!isValid) return null;
  }
  return parts.join(" | ");
}

function parameterOf(part: string): Parameter | null {
  const [head = "", ...rest] = splitTopLevel(part, ":");
  const trimmed = head.trim();
  const name = /^--[\w-]*/.exec(trimmed)?.[0];
  if (name == null) return null;
  const written = trimmed.slice(name.length).trim();
  const type = written === "" ? "*" : syntaxOf(written);
  if (type == null) return null;
  const defaultValue = rest.length === 0 ? undefined : rest.join(":").trim();
  const text = written === "" ? name : `${name} ${written}`;
  return {
    name,
    type,
    defaultValue,
    text: defaultValue == null ? text : `${text}: ${defaultValue}`,
  };
}

function returnTypeOf(tail: string): string | null {
  if (tail === "") return "*";
  return /^returns\s/i.test(tail) ? syntaxOf(tail.slice(7)) : null;
}

function adopt(rule: object, parent: object, sheet: unknown): void {
  Reflect.set(rule, "__parentRule", parent);
  Reflect.set(rule, "__parentStyleSheet", sheet);
}

function conditionRule(item: Item): cssom.CSSGroupingRule | null {
  if (item.kind !== "block") return null;
  if (item.name === "media") {
    const media = new cssom.CSSMediaRule();
    media.media.mediaText = item.prelude;
    return media;
  }
  if (item.name !== "supports") return null;
  const supports = new cssom.CSSSupportsRule();
  supports.conditionText = item.prelude;
  return supports;
}

function tagged<T extends abstract new (...args: Array<never>) => unknown>(
  type: T,
  name: string,
): T {
  Object.defineProperty(type, "name", { value: name });
  Object.defineProperty(type.prototype, Symbol.toStringTag, {
    configurable: true,
    value: name,
  });
  return type;
}

class CSSFontFeatureValuesMap {
  readonly #entries = new Map<string, Array<number>>();
  readonly #owner: object;
  readonly #maximum: number;

  constructor(owner: object, maximum: number) {
    this.#owner = owner;
    this.#maximum = maximum;
  }

  get size(): number {
    return this.#entries.size;
  }

  set(key: string, value: number | Array<number>): this {
    const list = (Array.isArray(value) ? value : [value]).map(
      (item) => Math.trunc(Number(item)) >>> 0,
    );
    if (list.length > 0 && list.length <= this.#maximum) {
      this.#entries.set(key, list);
      hooks.edited(this.#owner);
    }
    return this;
  }

  clear(): void {
    this.#entries.clear();
    hooks.edited(this.#owner);
  }

  delete(key: string): boolean {
    const isDeleted = this.#entries.delete(key);
    if (isDeleted) hooks.edited(this.#owner);
    return isDeleted;
  }

  entries(): MapIterator<[string, Array<number>]> {
    return this.#entries.entries();
  }

  forEach(
    callback: (value: Array<number>, key: string, map: this) => void,
    thisArg?: unknown,
  ): void {
    for (const [key, value] of this.#entries)
      Reflect.apply(callback, thisArg, [value, key, this]);
  }

  get(key: string): Array<number> | undefined {
    return this.#entries.get(key);
  }

  has(key: string): boolean {
    return this.#entries.has(key);
  }

  keys(): MapIterator<string> {
    return this.#entries.keys();
  }

  values(): MapIterator<Array<number>> {
    return this.#entries.values();
  }

  [Symbol.iterator](): MapIterator<[string, Array<number>]> {
    return this.#entries.entries();
  }
}

class CSSFontFeatureValuesRule extends cssom.CSSRule {
  static from(prelude: string, body: string): CSSFontFeatureValuesRule | null {
    const family = prelude.trim() === "" ? null : familyList(prelude);
    if (family == null) return null;
    const rule = new CSSFontFeatureValuesRule();
    rule.#fontFamily = family;
    for (const item of items(body)) {
      if (item.kind !== "block") continue;
      const maximum = FEATURE_LIMITS.get(item.name);
      const entries =
        maximum == null ? null : featureEntries(item.body, maximum);
      if (entries == null) continue;
      const map = rule.#map(item.name);
      for (const [key, value] of entries) map.set(key, value);
    }
    return rule;
  }

  #fontFamily = "";
  readonly #maps = new Map(
    [...FEATURE_LIMITS].map(([name, maximum]) => [
      name,
      new CSSFontFeatureValuesMap(this, maximum),
    ]),
  );

  #map(name: string): CSSFontFeatureValuesMap {
    const map = this.#maps.get(name);
    if (map == null) throw new TypeError(`no ${name} map`);
    return map;
  }

  get type(): number {
    return 14;
  }

  get fontFamily(): string {
    return this.#fontFamily;
  }

  set fontFamily(value: string) {
    const family = familyList(value);
    if (family == null) return;
    this.#fontFamily = family;
    hooks.edited(this);
  }

  get annotation(): CSSFontFeatureValuesMap {
    return this.#map("annotation");
  }

  get ornaments(): CSSFontFeatureValuesMap {
    return this.#map("ornaments");
  }

  get stylistic(): CSSFontFeatureValuesMap {
    return this.#map("stylistic");
  }

  get swash(): CSSFontFeatureValuesMap {
    return this.#map("swash");
  }

  get characterVariant(): CSSFontFeatureValuesMap {
    return this.#map("character-variant");
  }

  get styleset(): CSSFontFeatureValuesMap {
    return this.#map("styleset");
  }

  override get cssText(): string {
    const blocks = [...this.#maps]
      .filter(([, map]) => map.size > 0)
      .map(([name, map]) => {
        const body = [...map]
          .map(([key, value]) => ` ${key}: ${value.join(" ")};`)
          .join("");
        return ` @${name} {${body} }`;
      })
      .join("");
    return `@font-feature-values ${this.#fontFamily} {${blocks} }`;
  }
}

class CSSFontPaletteValuesRule extends cssom.CSSRule {
  static from(prelude: string, body: string): CSSFontPaletteValuesRule | null {
    const name = prelude.trim();
    if (!name.startsWith("--") || !IDENT.test(name)) return null;
    const rule = new CSSFontPaletteValuesRule();
    rule.#name = name;
    for (const item of items(body)) {
      const value =
        item.kind === "declaration"
          ? paletteDescriptor(item.name, item.value)
          : null;
      if (value != null) rule.#values.set(item.name, value);
    }
    return rule;
  }

  #name = "";
  readonly #values = new Map<string, string>();

  get type(): number {
    return 0;
  }

  get name(): string {
    return this.#name;
  }

  get fontFamily(): string {
    return this.#values.get("font-family") ?? "";
  }

  get basePalette(): string {
    return this.#values.get("base-palette") ?? "";
  }

  get overrideColors(): string {
    return this.#values.get("override-colors") ?? "";
  }

  override get cssText(): string {
    const body = PALETTE_DESCRIPTORS.filter((descriptor) =>
      this.#values.has(descriptor),
    )
      .map(
        (descriptor) =>
          ` ${descriptor}: ${this.#values.get(descriptor) ?? ""};`,
      )
      .join("");
    return `@font-palette-values ${this.#name} {${body} }`;
  }
}

class CSSFunctionDescriptors extends CSSStyleDeclaration {
  readonly #entries = new Map<string, string>();

  constructor() {
    super({ read: () => "", write: () => {} });
  }

  #put(name: string, value: string): boolean {
    if (name !== "result" && !name.startsWith("--")) return false;
    this.#entries.set(name, value);
    return true;
  }

  override get parentRule(): object | null {
    return functionOwners.get(this) ?? null;
  }

  override get cssText(): string {
    return [...this.#entries]
      .map(([name, value]) => `${name}: ${value};`)
      .join(" ");
  }

  override set cssText(text: string) {
    this.#entries.clear();
    for (const item of items(text))
      if (item.kind === "declaration") this.#put(item.name, item.value);
    hooks.edited(functionOwners.get(this));
  }

  override get length(): number {
    return this.#entries.size;
  }

  get result(): string {
    return this.#entries.get("result") ?? "";
  }

  set result(value: string) {
    this.setProperty("result", value);
  }

  override item(index: number): string {
    return [...this.#entries.keys()][index] ?? "";
  }

  override getPropertyValue(name: string): string {
    return this.#entries.get(name) ?? "";
  }

  override getPropertyPriority(): string {
    return "";
  }

  override setProperty(name: string, value: unknown): void {
    const text = value == null ? "" : String(value).trim();
    if (text === "") this.removeProperty(name);
    else if (this.#put(name, text)) hooks.edited(functionOwners.get(this));
  }

  override removeProperty(name: string): string {
    const value = this.#entries.get(name) ?? "";
    if (this.#entries.delete(name)) hooks.edited(functionOwners.get(this));
    return value;
  }
}

class CSSFunctionDeclarations extends cssom.CSSRule {
  readonly #style = new CSSFunctionDescriptors();

  constructor() {
    super();
    functionOwners.set(this.#style, this);
  }

  get type(): number {
    return 0;
  }

  get style(): CSSFunctionDescriptors {
    return this.#style;
  }

  override get cssText(): string {
    return this.#style.cssText;
  }
}

function fill(
  parent: cssom.CSSGroupingRule,
  body: string,
  sheet: unknown,
): void {
  let declarations: CSSFunctionDeclarations | null = null;
  for (const item of items(body)) {
    if (item.kind === "declaration") {
      if (declarations == null) {
        declarations = new CSSFunctionDeclarations();
        adopt(declarations, parent, sheet);
        parent.cssRules.push(declarations);
      }
      declarations.style.setProperty(item.name, item.value);
      continue;
    }
    declarations = null;
    const nested = conditionRule(item);
    if (nested == null) continue;
    adopt(nested, parent, sheet);
    fill(nested, item.body, sheet);
    parent.cssRules.push(nested);
  }
}

class CSSFunctionRule extends cssom.CSSGroupingRule {
  static from(
    prelude: string,
    body: string,
    sheet: unknown,
  ): CSSFunctionRule | null {
    const open = prelude.indexOf("(");
    const close = open === -1 ? prelude.length : closing(prelude, open);
    const name = prelude.slice(0, Math.max(open, 0)).trim();
    if (close >= prelude.length || !IDENT.test(name)) return null;
    const list = prelude.slice(open + 1, close).trim();
    const parts = list === "" ? [] : splitTopLevel(list, ",");
    const parameters = parts.map((part) => parameterOf(part));
    const returnType = returnTypeOf(prelude.slice(close + 1).trim());
    if (returnType == null || parameters.includes(null)) return null;
    const rule = new CSSFunctionRule();
    rule.#name = name;
    rule.#returnType = returnType;
    rule.#parameters = parameters.filter((parameter) => parameter != null);
    fill(rule, body, sheet);
    return rule;
  }

  #name = "";
  #returnType = "*";
  #parameters: Array<Parameter> = [];

  get type(): number {
    return 0;
  }

  get name(): string {
    return this.#name;
  }

  get returnType(): string {
    return this.#returnType;
  }

  override get cssText(): string {
    const parameters = this.#parameters.map(({ text }) => text).join(", ");
    const returns =
      this.#returnType === "*" ? "" : ` returns ${this.#returnType}`;
    const body = [...this.cssRules].map((rule) => ` ${rule.cssText}`).join("");
    return `@function ${this.#name}(${parameters})${returns} {${body} }`;
  }

  getParameters(): Array<{
    defaultValue?: string;
    name: string;
    type: string;
  }> {
    return this.#parameters.map(({ name, type, defaultValue }) =>
      defaultValue == null ? { name, type } : { defaultValue, name, type },
    );
  }
}

const CREATORS: Record<
  string,
  (prelude: string, body: string, sheet: unknown) => cssom.CSSRule | null
> = {
  "font-feature-values": (prelude, body) =>
    CSSFontFeatureValuesRule.from(prelude, body),
  "font-palette-values": (prelude, body) =>
    CSSFontPaletteValuesRule.from(prelude, body),
  function: (prelude, body, sheet) =>
    CSSFunctionRule.from(prelude, body, sheet),
};

function failure(message: string): string {
  return `Failed to execute 'registerProperty' on 'CSS': ${message}`;
}

function required(definition: unknown, key: string): unknown {
  const value: unknown =
    typeof definition === "object" && definition != null
      ? Reflect.get(definition, key)
      : undefined;
  if (value === undefined)
    throw new TypeError(
      failure(
        `Failed to read the '${key}' property from 'PropertyDefinition': Required member is undefined.`,
      ),
    );
  return value;
}

function syntaxError(message: string): DOMException {
  return new DOMException(failure(message), "SyntaxError");
}

function registration(definition: unknown): string {
  const isInherits = Boolean(required(definition, "inherits"));
  const name = String(required(definition, "name"));
  if (!name.startsWith("--"))
    throw syntaxError("Custom property names must start with '--'.");
  const written: unknown = Reflect.get(new Object(definition), "syntax");
  const syntax = written === undefined ? "*" : String(written).trim();
  const type = /^type\(/i.test(syntax) ? null : syntaxOf(syntax);
  if (type == null)
    throw syntaxError(
      "The syntax provided is not a valid custom property syntax.",
    );
  const initial: unknown = Reflect.get(new Object(definition), "initialValue");
  if (type !== "*" && initial === undefined)
    throw syntaxError(
      "An initial value must be provided if the syntax is not '*'",
    );
  if (type !== "*" && RELATIVE.test(String(initial)))
    throw syntaxError(
      "The initial value provided is not computationally independent.",
    );
  const value =
    initial === undefined ? "" : ` initial-value: ${String(initial)};`;
  return `@property ${name} { syntax: ${JSON.stringify(type)}; inherits: ${isInherits};${value} }`;
}

export function registerProperty(definition: unknown): void {
  const rule = registration(definition);
  const name = String(Reflect.get(new Object(definition), "name"));
  if (registered.has(name))
    throw new DOMException(
      failure("The name provided has already been registered."),
      "InvalidModificationError",
    );
  registered.add(name);
  addStyle(rule);
}

export function upgradeRules(
  edited: (item: unknown) => void,
): Record<string, unknown> {
  hooks.edited = edited;
  installCounterStyle();
  tagged(CSSFontFeatureValuesMap, "CSSFontFeatureValuesMap");
  cssom.setOpaqueAtRule((text, context, sheet) => {
    const [item] = context === "style" ? [] : items(text);
    if (item?.kind !== "block") return null;
    return CREATORS[item.name]?.(item.prelude, item.body, sheet) ?? null;
  });
  return {
    CSSFontFeatureValuesRule: tagged(
      CSSFontFeatureValuesRule,
      "CSSFontFeatureValuesRule",
    ),
    CSSFontPaletteValuesRule: tagged(
      CSSFontPaletteValuesRule,
      "CSSFontPaletteValuesRule",
    ),
    CSSFunctionRule: tagged(CSSFunctionRule, "CSSFunctionRule"),
    CSSFunctionDeclarations: tagged(
      CSSFunctionDeclarations,
      "CSSFunctionDeclarations",
    ),
    CSSFunctionDescriptors: tagged(
      CSSFunctionDescriptors,
      "CSSFunctionDescriptors",
    ),
  };
}
