import type { SNElement } from "#renderer";
import {
  appliedStyle,
  documentMode,
  nativeHost,
  ownerOf,
  writeStyleFromCSSOM,
} from "#renderer";
import { DOMException } from "#web/events";
import { idl } from "#web/idl";
import {
  dashed,
  isPropertyName,
  propertyNames,
  resolve,
} from "./css-properties.ts";

type Declaration = { name: string; value: string; isImportant: boolean };
type Owner = SNElement;

const COMPUTED_PROPERTIES: ReadonlyArray<string> = `
  accent-color align-content align-items align-self alignment-baseline
  anchor-name anchor-scope animation-composition animation-delay
  animation-direction animation-duration animation-fill-mode
  animation-iteration-count animation-name animation-play-state
  animation-range-end animation-range-start animation-timeline
  animation-timing-function animation-trigger app-region appearance
  aspect-ratio backdrop-filter backface-visibility background-attachment
  background-blend-mode background-clip background-color background-image
  background-origin background-position background-repeat background-size
  baseline-shift baseline-source block-size border-block-end-color
  border-block-end-style border-block-end-width border-block-start-color
  border-block-start-style border-block-start-width border-bottom-color
  border-bottom-left-radius border-bottom-right-radius border-bottom-style
  border-bottom-width border-collapse border-end-end-radius
  border-end-start-radius border-image-outset border-image-repeat
  border-image-slice border-image-source border-image-width
  border-inline-end-color border-inline-end-style border-inline-end-width
  border-inline-start-color border-inline-start-style
  border-inline-start-width border-left-color border-left-style
  border-left-width border-right-color border-right-style border-right-width
  border-shape border-start-end-radius border-start-start-radius
  border-top-color border-top-left-radius border-top-right-radius
  border-top-style border-top-width bottom box-decoration-break box-shadow
  box-sizing break-after break-before break-inside buffered-rendering
  caption-side caret-animation caret-color caret-shape clear clip clip-path
  clip-rule color color-interpolation color-interpolation-filters
  color-rendering color-scheme column-count column-fill column-gap
  column-height column-rule-break column-rule-color column-rule-inset-cap-end
  column-rule-inset-cap-start column-rule-inset-junction-end
  column-rule-inset-junction-start column-rule-style
  column-rule-visibility-items column-rule-width column-span column-width
  column-wrap contain contain-intrinsic-block-size contain-intrinsic-height
  contain-intrinsic-inline-size contain-intrinsic-size contain-intrinsic-width
  container-name container-type content content-visibility
  corner-bottom-left-shape corner-bottom-right-shape corner-end-end-shape
  corner-end-start-shape corner-start-end-shape corner-start-start-shape
  corner-top-left-shape corner-top-right-shape counter-increment counter-reset
  counter-set cursor cx cy d direction display dominant-baseline
  dynamic-range-limit empty-cells field-sizing fill fill-opacity fill-rule
  filter flex-basis flex-direction flex-grow flex-line-count flex-shrink
  flex-wrap float flood-color flood-opacity font-family font-feature-settings
  font-kerning font-language-override font-optical-sizing font-palette
  font-size font-size-adjust font-stretch font-style font-synthesis-small-caps
  font-synthesis-style font-synthesis-weight font-variant
  font-variant-alternates font-variant-caps font-variant-east-asian
  font-variant-emoji font-variant-ligatures font-variant-numeric
  font-variant-position font-variation-settings font-weight
  forced-color-adjust frame-sizing grid-auto-columns grid-auto-flow
  grid-auto-rows grid-column-end grid-column-start grid-row-end grid-row-start
  grid-template-areas grid-template-columns grid-template-rows height
  hyphenate-character hyphenate-limit-chars hyphens image-orientation
  image-rendering initial-letter inline-size inset-block-end inset-block-start
  inset-inline-end inset-inline-start interactivity interest-delay-end
  interest-delay-start interpolate-size isolation justify-content
  justify-items justify-self left letter-spacing lighting-color line-break
  line-height list-style-image list-style-position list-style-type
  margin-block-end margin-block-start margin-bottom margin-inline-end
  margin-inline-start margin-left margin-right margin-top margin-trim
  marker-end marker-mid marker-start mask-clip mask-composite mask-image
  mask-mode mask-origin mask-position mask-repeat mask-size mask-type
  math-depth math-shift math-style max-block-size max-height max-inline-size
  max-width min-block-size min-height min-inline-size min-width mix-blend-mode
  object-fit object-position object-view-box offset-anchor offset-distance
  offset-path offset-position offset-rotate opacity order orphans
  outline-color outline-offset outline-style outline-width overflow-anchor
  overflow-block overflow-clip-margin overflow-inline overflow-wrap overflow-x
  overflow-y overlay overscroll-behavior-block overscroll-behavior-inline
  overscroll-behavior-x overscroll-behavior-y padding-block-end
  padding-block-start padding-bottom padding-inline-end padding-inline-start
  padding-left padding-right padding-top paint-order perspective
  perspective-origin pointer-events position position-anchor position-area
  position-try-fallbacks position-try-order position-visibility
  print-color-adjust quotes r reading-flow reading-order resize right rotate
  row-gap row-rule-break row-rule-color row-rule-inset-cap-end
  row-rule-inset-cap-start row-rule-inset-junction-end
  row-rule-inset-junction-start row-rule-style row-rule-visibility-items
  row-rule-width ruby-align ruby-overhang ruby-position rule-overlap rx ry
  scale scroll-axis-lock scroll-behavior scroll-initial-target
  scroll-margin-block-end scroll-margin-block-start scroll-margin-bottom
  scroll-margin-inline-end scroll-margin-inline-start scroll-margin-left
  scroll-margin-right scroll-margin-top scroll-marker-group
  scroll-padding-block-end scroll-padding-block-start scroll-padding-bottom
  scroll-padding-inline-end scroll-padding-inline-start scroll-padding-left
  scroll-padding-right scroll-padding-top scroll-snap-align scroll-snap-stop
  scroll-snap-type scroll-target-group scroll-timeline-axis
  scroll-timeline-name scrollbar-color scrollbar-gutter scrollbar-width
  shape-image-threshold shape-margin shape-outside shape-rendering speak
  stop-color stop-opacity stroke stroke-dasharray stroke-dashoffset
  stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width
  tab-size table-layout text-align text-align-last text-anchor text-autospace
  text-box-edge text-box-trim text-combine-upright text-decoration
  text-decoration-color text-decoration-inset text-decoration-line
  text-decoration-skip-ink text-decoration-style text-decoration-thickness
  text-emphasis-color text-emphasis-position text-emphasis-style text-fit
  text-indent text-justify text-orientation text-overflow text-rendering
  text-shadow text-size-adjust text-spacing-trim text-transform
  text-underline-offset text-underline-position text-wrap-mode text-wrap-style
  timeline-scope timeline-trigger-activation-range-end
  timeline-trigger-activation-range-start timeline-trigger-active-range-end
  timeline-trigger-active-range-start timeline-trigger-name
  timeline-trigger-source top touch-action transform transform-box
  transform-origin transform-style transition-behavior transition-delay
  transition-duration transition-property transition-timing-function translate
  trigger-scope unicode-bidi user-select vector-effect vertical-align
  view-timeline-axis view-timeline-inset view-timeline-name
  view-transition-class view-transition-group view-transition-name
  view-transition-scope visibility white-space-collapse widows width
  will-change window-drag word-break word-spacing writing-mode x y z-index
  zoom -webkit-border-horizontal-spacing -webkit-border-image
  -webkit-border-vertical-spacing -webkit-box-align
  -webkit-box-decoration-break -webkit-box-direction -webkit-box-flex
  -webkit-box-ordinal-group -webkit-box-orient -webkit-box-pack
  -webkit-box-reflect -webkit-font-smoothing -webkit-line-break
  -webkit-line-clamp -webkit-locale -webkit-mask-box-image
  -webkit-mask-box-image-outset -webkit-mask-box-image-repeat
  -webkit-mask-box-image-slice -webkit-mask-box-image-source
  -webkit-mask-box-image-width -webkit-mask-position-x -webkit-mask-position-y
  -webkit-rtl-ordering -webkit-ruby-position -webkit-tap-highlight-color
  -webkit-text-combine -webkit-text-decorations-in-effect
  -webkit-text-fill-color -webkit-text-orientation -webkit-text-security
  -webkit-text-stroke-color -webkit-text-stroke-width -webkit-user-drag
  -webkit-user-modify -webkit-writing-mode
`
  .trim()
  .split(/\s+/);

function normalizeName(given: unknown): string {
  const name = String(given);
  return name.startsWith("--") ? name : name.toLowerCase();
}

function split(text: string, separator: string): Array<string> {
  const parts: Array<string> = [];
  let depth = 0;
  let quote = "";
  let current = "";
  for (const character of text) {
    if (quote !== "") {
      if (character === quote) quote = "";
      current += character;
      continue;
    }
    switch (character) {
      case '"':
      case "'": {
        quote = character;
        break;
      }
      case "(": {
        depth += 1;
        break;
      }
      case ")": {
        depth = Math.max(0, depth - 1);
        break;
      }
      default: {
        if (character === separator && depth === 0) {
          parts.push(current);
          current = "";
          continue;
        }
      }
    }
    current += character;
  }
  parts.push(current);
  return parts;
}

export function parseDeclarations(text: string): Array<Declaration> {
  const declarations: Array<Declaration> = [];
  for (const part of split(text, ";")) {
    const colon = part.indexOf(":");
    if (colon === -1) continue;
    const name = normalizeName(part.slice(0, colon).trim());
    let value = part.slice(colon + 1).trim();
    const important = /\s*!\s*important\s*$/i.exec(value);
    const isImportant = important != null;
    if (important != null) value = value.slice(0, important.index).trim();
    if (name === "" || value === "") continue;
    const existing = declarations.findIndex((item) => item.name === name);
    if (existing !== -1) declarations.splice(existing, 1);
    declarations.push({ name, value, isImportant });
  }
  return declarations;
}

type Entry = [
  name: string,
  value: string,
  isImportant: boolean,
  source?: string,
];
type Block = { text: string; items: Array<Entry> };

const blocks = new Map<string, Block>();

const DESCRIPTOR_RULES = new Set([
  "CSSFontFaceRule",
  "CSSPropertyRule",
  "CSSCounterStyleRule",
  "CSSFontPaletteValuesRule",
  "CSSFontFeatureValuesRule",
]);

function serialize(items: Array<Entry>): string {
  return items
    .map(
      ([name, value, isImportant]) =>
        `${name}: ${value}${isImportant ? " !important" : ""};`,
    )
    .join(" ");
}

export const POSITION_TRY_PROPERTIES = new Set(
  "align-self block-size bottom height inline-size inset inset-block inset-block-end inset-block-start inset-inline inset-inline-end inset-inline-start justify-self left margin margin-block margin-block-end margin-block-start margin-bottom margin-inline margin-inline-end margin-inline-start margin-left margin-right margin-top max-block-size max-height max-inline-size max-width min-block-size min-height min-inline-size min-width place-self position-anchor position-area right top width".split(
    " ",
  ),
);

function isPositionTry(style: CSSStyleDeclaration): boolean {
  return stateOf(style).parentRule?.constructor.name === "CSSPositionTryRule";
}

function isAllowed(style: CSSStyleDeclaration, name: string): boolean {
  return (
    resolve(name) != null &&
    (!isPositionTry(style) || POSITION_TRY_PROPERTIES.has(name))
  );
}

function isRaw(style: CSSStyleDeclaration): boolean {
  const rule = stateOf(style).parentRule;
  return (
    nativeHost()?.animations == null ||
    (rule != null && DESCRIPTOR_RULES.has(rule.constructor.name))
  );
}

function nameOf(style: CSSStyleDeclaration, name: string): string | null {
  const key = normalizeName(name);
  if (isRaw(style)) return key;
  const resolved = resolve(key)?.name;
  return resolved != null && isAllowed(style, resolved) ? resolved : null;
}

const parsing = { isQuirks: false };

function isQuirksNode(owner: unknown): boolean {
  return (
    owner != null &&
    typeof owner === "object" &&
    documentMode(ownerOf(owner)) === "quirks"
  );
}

export function parseInMode<T>(owner: unknown, run: () => T): T {
  const isPrevious = parsing.isQuirks;
  parsing.isQuirks = isQuirksNode(owner);
  try {
    return run();
  } finally {
    parsing.isQuirks = isPrevious;
  }
}

function isQuirky(style: CSSStyleDeclaration): boolean {
  if (parsing.isQuirks) return true;
  const { node, parentRule } = stateOf(style);
  const sheet: unknown =
    parentRule == null ? null : Reflect.get(parentRule, "parentStyleSheet");
  return isQuirksNode(
    node ??
      (sheet != null && typeof sheet === "object"
        ? Reflect.get(sheet, "ownerNode")
        : null),
  );
}

function ask(
  style: CSSStyleDeclaration,
  request: Record<string, unknown>,
): Record<string, unknown> {
  const host = nativeHost();
  if (host?.animations == null) return fallback(request);
  if (
    request.action === "set" &&
    stateOf(style).parentRule?.constructor.name === "CSSFontFaceRule"
  ) {
    const answer = JSON.parse(
      host.animations(
        JSON.stringify({ ...request, op: "cssom", action: "descriptor" }),
      ),
    ) as { name: string | null; value: string | null };
    return fallback(
      answer.name == null || answer.value == null
        ? { ...request, action: "keep" }
        : { ...request, name: answer.name, value: answer.value },
    );
  }
  if (isRaw(style)) return fallback(request);
  return JSON.parse(
    host.animations(
      JSON.stringify({ op: "cssom", quirks: isQuirky(style), ...request }),
    ),
  ) as Record<string, unknown>;
}

function fallback(request: Record<string, unknown>): Record<string, unknown> {
  const items =
    (request.items as Array<Entry> | undefined)?.slice() ??
    parseDeclarations(String(request.text ?? "")).map(
      ({ name, value, isImportant }): Entry => [name, value, isImportant],
    );
  const name = String(request.name ?? "");
  const index = items.findIndex(([key]) => key === name);
  const found = items[index];
  if (request.action === "value")
    return { value: found?.[1] ?? "", important: found?.[2] === true };
  if (found != null && request.action === "remove") items.splice(index, 1);
  if (request.action === "set") {
    const entry: Entry = [
      name,
      String(request.value).trim(),
      request.important === true,
    ];
    if (found == null) items.push(entry);
    else items[index] = entry;
  }
  return { text: serialize(items), items, value: found?.[1] ?? "" };
}

function blockOf(
  style: CSSStyleDeclaration,
  answer: Record<string, unknown>,
): Block {
  const all = answer.items as Array<Entry>;
  const items = isRaw(style)
    ? all
    : all.filter(([name]) => isAllowed(style, name));
  return {
    text: items.length === all.length ? String(answer.text) : serialize(items),
    items,
  };
}

function blockKey(style: CSSStyleDeclaration, source: string): string {
  const mode = isQuirky(style) ? "quirks" : "";
  return `${mode}\0${isPositionTry(style) ? "try" : ""}\0${source}`;
}

function parsed(style: CSSStyleDeclaration, source: string): Block {
  if (isRaw(style))
    return blockOf(style, ask(style, { action: "parse", text: source }));
  const key = blockKey(style, source);
  const found = blocks.get(key);
  if (found != null) return found;
  if (blocks.size > 1024) blocks.clear();
  const block = blockOf(style, ask(style, { action: "parse", text: source }));
  blocks.set(key, block);
  return block;
}

export function sourceValue(style: CSSStyleDeclaration, name: string): string {
  const found = blockFor(style).items.find(([key]) => key === name);
  return found?.[3] ?? style.getPropertyValue(name);
}

export function setTyped(
  style: CSSStyleDeclaration,
  name: string,
  value: string,
): void {
  change(style, {
    action: "set",
    name: nameOf(style, name),
    value,
    important: false,
    verbatim: true,
  });
}

const computedStyles = new WeakSet<object>();

function readOnly(context: string, property: string | null): DOMException {
  const what =
    property == null ? "read-only" : `the '${property}' property is read-only`;
  return new DOMException(
    `${context}These styles are computed, and therefore ${what}.`,
    "NoModificationAllowedError",
  );
}

function executing(method: string): string {
  return `Failed to execute '${method}' on 'CSSStyleDeclaration': `;
}

type Source = { read: () => string; write: (text: string) => void };

type StyleState = {
  source: Source | null;
  computed: ((name: string) => string | null) | null;
  parentRule: object | null;
  node: object | null;
};

const states = new WeakMap<object, StyleState>();

const INDEX = /^(?:0|[1-9]\d*)$/;

function namedValue(
  object: CSSStyleDeclaration,
  key: string,
): string | undefined {
  if (INDEX.test(key)) {
    const index = Number(key);
    return index < object.length ? object.item(index) : undefined;
  }
  return isPropertyName(key) ? object.getPropertyValue(dashed(key)) : undefined;
}

export function withProperties<T extends CSSStyleDeclaration>(style: T): T {
  const proxy = new Proxy(style, {
    get(object, key, receiver) {
      if (typeof key !== "string" || Reflect.has(object, key))
        return Reflect.get(object, key, receiver) as unknown;
      return namedValue(object, key);
    },
    has(object, key) {
      return (
        Reflect.has(object, key) ||
        (typeof key === "string" && namedValue(object, key) != null)
      );
    },
    set(object, key, value: unknown, receiver) {
      if (typeof key !== "string" || Reflect.has(object, key))
        return Reflect.set(object, key, value, receiver);
      if (INDEX.test(key))
        throw new TypeError(
          `Failed to set an indexed property [${key}] on 'CSSStyleDeclaration': Indexed property setter is not supported.`,
        );
      if (!isPropertyName(key))
        return Reflect.set(object, key, value, receiver);
      if (computedStyles.has(object))
        throw readOnly(
          `Failed to set a named property '${key}' on 'CSSStyleDeclaration': `,
          dashed(key),
        );
      object.setProperty(dashed(key), value === null ? "" : String(value));
      return true;
    },
    ownKeys(object) {
      const indices: Array<string> = [];
      for (let index = 0; index < object.length; index += 1)
        indices.push(String(index));
      return [...indices, ...Reflect.ownKeys(object), ...propertyNames()];
    },
    getOwnPropertyDescriptor(object, key) {
      const own = Reflect.getOwnPropertyDescriptor(object, key);
      if (own != null || typeof key !== "string") return own;
      const value = namedValue(object, key);
      if (value == null) return;
      return {
        value,
        writable: !INDEX.test(key),
        enumerable: true,
        configurable: true,
      };
    },
  });
  states.set(proxy, stateOf(style));
  return proxy;
}

function stateOf(style: CSSStyleDeclaration): StyleState {
  const state = states.get(style);
  if (state == null) throw new TypeError("Illegal invocation");
  return state;
}

function blockFor(style: CSSStyleDeclaration): Block {
  return parsed(style, stateOf(style).source?.read() ?? "");
}

function lookup(
  style: CSSStyleDeclaration,
  key: string,
): Record<string, unknown> {
  const { items } = blockFor(style);
  const found = items.find(([name]) => name === key);
  if (found != null) return { value: found[1], important: found[2] };
  if (isRaw(style) || resolve(key)?.shorthand !== true) return { value: "" };
  return ask(style, { action: "value", items, name: key });
}

function change(
  style: CSSStyleDeclaration,
  request: Record<string, unknown>,
): Record<string, unknown> {
  const current = blockFor(style);
  const answer = ask(style, { ...request, items: current.items });
  const block = blockOf(style, answer);
  if (block.text !== current.text) {
    if (!isRaw(style)) blocks.set(blockKey(style, block.text), block);
    stateOf(style).source?.write(block.text);
  }
  return answer;
}

export function setParentRule(
  style: CSSStyleDeclaration,
  rule: object | null,
): void {
  stateOf(style).parentRule = rule;
}

function attributeSource(owner: Owner | null): Source | null {
  return owner == null
    ? null
    : {
        read: () => appliedStyle(owner),
        write: (text) => {
          writeStyleFromCSSOM(owner, text);
        },
      };
}

export class CSSStyleDeclaration {
  constructor(
    owner: Owner | Source | null,
    computed: ((name: string) => string | null) | null = null,
  ) {
    states.set(this, {
      source: owner != null && "read" in owner ? owner : attributeSource(owner),
      computed,
      parentRule: null,
      node: owner != null && "read" in owner ? null : owner,
    });
  }

  get parentRule(): object | null {
    return stateOf(this).parentRule;
  }

  get cssText(): string {
    return stateOf(this).computed == null ? blockFor(this).text : "";
  }

  set cssText(text: string) {
    if (stateOf(this).computed != null)
      throw readOnly(
        "Failed to set the 'cssText' property on 'CSSStyleDeclaration': ",
        null,
      );
    stateOf(this).source?.write(parsed(this, text).text);
  }

  get length(): number {
    return stateOf(this).computed == null
      ? blockFor(this).items.length
      : COMPUTED_PROPERTIES.length;
  }

  get cssFloat(): string {
    return this.getPropertyValue("float");
  }

  set cssFloat(value: string) {
    if (stateOf(this).computed != null)
      throw readOnly(
        "Failed to set the 'cssFloat' property on 'CSSStyleDeclaration': ",
        "float",
      );
    this.setProperty("float", value);
  }

  item(index: number): string {
    if (stateOf(this).computed != null) return COMPUTED_PROPERTIES[index] ?? "";
    return blockFor(this).items[index]?.[0] ?? "";
  }

  *[Symbol.iterator](): Iterator<string> {
    const { length } = this;
    for (let index = 0; index < length; index += 1) yield this.item(index);
  }

  getPropertyValue(name: string): string {
    const key = normalizeName(name);
    const { computed } = stateOf(this);
    if (computed != null) return computed(key) ?? "";
    return String(lookup(this, key).value);
  }

  getPropertyPriority(name: string): string {
    return lookup(this, normalizeName(name)).important === true
      ? "important"
      : "";
  }

  setProperty(
    name: string,
    value: unknown,
    priority = "",
    parseError?: unknown,
  ): void {
    if (stateOf(this).computed != null)
      throw readOnly(executing("setProperty"), name);
    const key = nameOf(this, name);
    if (key == null) return;
    const text = value === null ? "" : String(value);
    if (text.trim() === "") {
      this.removeProperty(key);
      return;
    }
    if (priority !== "" && priority.toLowerCase() !== "important") return;
    change(this, {
      action: "set",
      name: key,
      value: text,
      important: priority !== "",
      parsing: parseError !== undefined,
    });
  }

  removeProperty(name: string): string {
    if (stateOf(this).computed != null)
      throw readOnly(executing("removeProperty"), name);
    const key = nameOf(this, name);
    if (key == null) return "";
    return String(change(this, { action: "remove", name: key }).value);
  }

  toString(): string {
    return "[object CSSStyleDeclaration]";
  }
}

idl(CSSStyleDeclaration);

export function inlineStyle(owner: Owner): CSSStyleDeclaration {
  return withProperties(new CSSStyleDeclaration(owner));
}

export function computedStyle(
  read: (name: string) => string | null,
): CSSStyleDeclaration {
  const style = new CSSStyleDeclaration(null, read);
  computedStyles.add(style);
  return withProperties(style);
}
