import type { SNChild } from "#renderer";
import {
  bodyOrRoot,
  computedOf,
  document,
  flush,
  nodesOf,
  nodeTree,
  readAttribute,
  slots,
  SNComment,
  SNElement,
  SNFragment,
  SNText,
  textQuery,
} from "#renderer";
import { invokeOn } from "#web/events";
import type { TreeNode } from "./selection.ts";
import { PropertySet } from "./clipboard-style.ts";
import { Range } from "./selection.ts";
import { parseDeclarations } from "./style.ts";

type Node = SNElement | SNText | SNComment;
type Position = { node: Node; offset: number };
type Run = [string, Array<number>];
type Declared = [boolean, string, string, boolean];

const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";

const INTERCHANGE_NEWLINE = '<br class="Apple-interchange-newline">';

const CONVERTED_SPACE = "<span>\u{A0}</span>";

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
  "basefont",
  "bgsound",
  "frame",
  "keygen",
  "param",
]);

const RETAINED_BLOCKS = new Set([
  "listing",
  "ol",
  "pre",
  "table",
  "ul",
  "xmp",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
]);

const PRESENTATIONAL = new Set(["u", "s", "strike", "i", "em", "b", "strong"]);

const TABLE_PARTS = new Set([
  "td",
  "th",
  "caption",
  "col",
  "colgroup",
  "thead",
  "tbody",
  "tfoot",
  "tr",
]);

const LISTS = new Set(["ul", "ol", "dl"]);

const LIST_ITEMS = new Set(["li", "dd", "dt"]);

const EDITING_PROPERTIES = [
  "background-color",
  "color",
  "font-family",
  "font-size",
  "font-style",
  "font-variant-ligatures",
  "font-variant-caps",
  "font-weight",
  "letter-spacing",
  "orphans",
  "text-align",
  "text-decoration-line",
  "text-indent",
  "text-transform",
  "widows",
  "word-spacing",
  "-webkit-text-decorations-in-effect",
  "-webkit-text-fill-color",
  "-webkit-text-stroke-color",
  "-webkit-text-stroke-width",
  "caret-color",
  "text-wrap-mode",
  "white-space-collapse",
];

const NOT_INHERITED = new Set(["background-color", "text-decoration-line"]);

const FONT_SIZE_KEYWORDS = new Set([
  "xx-small",
  "x-small",
  "small",
  "medium",
  "large",
  "x-large",
  "xx-large",
  "xxx-large",
]);

const URL_ATTRIBUTES: Record<string, Array<string>> = {
  a: ["href"],
  area: ["href"],
  link: ["href"],
  base: ["href"],
  img: ["src", "longdesc", "usemap"],
  script: ["src"],
  iframe: ["src", "longdesc"],
  frame: ["src", "longdesc"],
  embed: ["src"],
  source: ["src"],
  track: ["src"],
  audio: ["src"],
  video: ["src", "poster"],
  input: ["src", "formaction", "usemap"],
  button: ["formaction"],
  form: ["action"],
  blockquote: ["cite"],
  q: ["cite"],
  del: ["cite"],
  ins: ["cite"],
  object: ["data", "codebase", "usemap"],
  html: ["manifest"],
  body: ["background"],
  table: ["background"],
  td: ["background"],
  th: ["background"],
};

function asNode(value: unknown): Node | null {
  return value instanceof SNElement ||
    value instanceof SNText ||
    value instanceof SNComment
    ? value
    : null;
}

function parentOf(node: Node): SNElement | null {
  return nodeTree.element(node);
}

function childrenOf(node: Node): Array<SNChild> {
  return node instanceof SNElement ? [...nodesOf(node)] : [];
}

function nextSkippingChildren(node: Node): Node | null {
  for (
    let current: Node | null = node;
    current != null;
    current = parentOf(current)
  ) {
    const sibling = asNode(nodeTree.next(current));
    if (sibling != null) return sibling;
  }
  return null;
}

function next(node: Node): Node | null {
  return asNode(nodeTree.first(node)) ?? nextSkippingChildren(node);
}

function isDescendantOf(node: Node, ancestor: Node): boolean {
  for (
    let current = parentOf(node);
    current != null;
    current = parentOf(current)
  )
    if (current === ancestor) return true;
  return false;
}

function inclusiveAncestors(node: Node): Array<Node> {
  const out: Array<Node> = [];
  for (
    let current: Node | null = node;
    current != null;
    current = parentOf(current)
  )
    out.push(current);
  return out;
}

function commonAncestor(a: Node, b: Node): Node {
  const others = new Set(inclusiveAncestors(b));
  for (const ancestor of inclusiveAncestors(a))
    if (others.has(ancestor)) return ancestor;
  return document.documentElement;
}

function isHtml(element: SNElement): boolean {
  return slots(element).namespaceURI === HTML_NAMESPACE;
}

function escape(text: string, isAttribute: boolean): string {
  let out = "";
  for (const character of text) {
    switch (character) {
      case "&": {
        out += "&amp;";
        break;
      }
      case "<": {
        out += "&lt;";
        break;
      }
      case ">": {
        out += "&gt;";
        break;
      }
      default: {
        if (isAttribute && character === '"') out += "&quot;";
        else if (isAttribute && character === "\u{A0}") out += "&nbsp;";
        else out += character;
      }
    }
  }
  return out;
}

class Layout {
  private readonly computedCache = new Map<SNElement, Map<string, string>>();
  private readonly runsCache = new Map<SNText, Array<Run>>();
  private readonly declaredCache = new Map<SNElement, Array<Declared>>();
  private texts: Array<SNText> | null = null;
  private readonly textIndex = new Map<SNText, number>();
  private readonly root: SNElement | SNFragment;

  constructor(node: Node) {
    const root = invokeOn(node, "getRootNode");
    this.root = root instanceof SNFragment ? root : document.documentElement;
  }

  private runs(text: SNText): Array<Run> {
    const known = this.runsCache.get(text);
    if (known != null) return known;
    const found =
      textQuery<Array<Run>>({ op: "rendered", node: slots(text).nodeId }) ?? [];
    this.runsCache.set(text, found);
    return found;
  }

  private allTexts(): Array<SNText> {
    if (this.texts != null) return this.texts;
    const out: Array<SNText> = [];
    const walk = (parent: SNElement | SNFragment): void => {
      for (const child of nodesOf(parent)) {
        if (child instanceof SNText) {
          this.textIndex.set(child, out.length);
          out.push(child);
        } else if (child instanceof SNElement) walk(child);
      }
    };
    walk(this.root);
    this.texts = out;
    return out;
  }

  private isHanging(text: SNText, offset: number): boolean {
    const before = text.data[offset - 1];
    if (before == null || /\s/.test(before)) return false;
    if (this.hasRenderedFrom(text, offset + 1)) return true;
    const following = this.nextRendered(text);
    return following != null && this.isSameParagraph(text, following);
  }

  private renderedFrom(text: SNText, step: number): SNText | null {
    const texts = this.allTexts();
    const index = this.textIndex.get(text) ?? -1;
    for (let at = index + step; at >= 0 && at < texts.length; at += step) {
      const found = texts[at];
      if (
        found != null &&
        !this.isInDisplayNone(found) &&
        this.runs(found).length > 0
      )
        return found;
    }
    return null;
  }

  computed(element: SNElement, name: string): string {
    let cache = this.computedCache.get(element);
    if (cache == null) {
      cache = new Map();
      this.computedCache.set(element, cache);
    }
    const known = cache.get(name);
    if (known != null) return known;
    const value = computedOf(element, name);
    cache.set(name, value);
    return value;
  }

  declared(element: SNElement): Array<Declared> {
    const known = this.declaredCache.get(element);
    if (known != null) return known;
    const found =
      textQuery<Array<Declared>>({
        op: "declared",
        node: slots(element).nodeId,
      }) ?? [];
    this.declaredCache.set(element, found);
    return found;
  }

  isInDisplayNone(node: Node): boolean {
    for (const ancestor of inclusiveAncestors(node))
      if (
        ancestor instanceof SNElement &&
        this.computed(ancestor, "display") === "none"
      )
        return true;
    return false;
  }

  hasLayout(node: Node): boolean {
    if (node instanceof SNComment || this.isInDisplayNone(node)) return false;
    if (node instanceof SNElement)
      return this.computed(node, "display") !== "contents";
    return /[^\t\n\f\r ]/.test(node.data) || this.runs(node).length > 0;
  }

  isBlock(node: Node): boolean {
    return (
      node instanceof SNElement &&
      this.hasLayout(node) &&
      !this.computed(node, "display").startsWith("inline")
    );
  }

  enclosingBlock(node: Node): SNElement | null {
    for (const ancestor of inclusiveAncestors(node))
      if (ancestor instanceof SNElement && this.isBlock(ancestor))
        return ancestor;
    return null;
  }

  isSelectable(node: Node): boolean {
    const element = node instanceof SNElement ? node : parentOf(node);
    return element == null || this.computed(element, "user-select") !== "none";
  }

  chars(text: SNText): Array<[string, number, number]> {
    const out: Array<[string, number, number]> = [];
    for (const [content, source] of this.runs(text)) {
      let index = 0;
      for (const character of content) {
        const from = source[index] ?? 0;
        out.push([character, from, source[index + 1] ?? from]);
        index += 1;
      }
    }
    out.sort((a, b) => a[1] - b[1]);
    for (const [index, char] of out.entries()) {
      const following = out[index + 1];
      if (following != null && following[1] > char[1])
        char[2] = Math.min(char[2], following[1]);
    }
    return out;
  }

  plainText(text: SNText, from: number, to: number): string {
    let out = "";
    let at = from;
    const emitGap = (until: number): void => {
      for (; at < until; at += 1)
        if (/[\t\n\f\r ]/.test(text.data[at] ?? "") && this.isHanging(text, at))
          out += " ";
    };
    for (const [character, start, end] of this.chars(text)) {
      if (start < from || start >= to) continue;
      emitGap(start);
      out += /\s/.test(character) ? character : text.data.slice(start, end);
      at = Math.max(at, end);
    }
    if (this.hasRenderedBefore(text, to) || at > from) emitGap(to);
    return out;
  }

  firstRendered(text: SNText): number | null {
    return this.chars(text)[0]?.[1] ?? null;
  }

  lastRendered(text: SNText): number | null {
    return this.chars(text).at(-1)?.[2] ?? null;
  }

  hasRenderedFrom(text: SNText, offset: number): boolean {
    return this.chars(text).some(([, from]) => from >= offset);
  }

  hasRenderedBefore(text: SNText, offset: number): boolean {
    return this.chars(text).some(([, from]) => from < offset);
  }

  isSameParagraph(first: SNText, second: SNText): boolean {
    if (this.enclosingBlock(first) !== this.enclosingBlock(second))
      return false;
    for (
      let node = next(first);
      node != null && node !== second;
      node = next(node)
    )
      if (
        node instanceof SNElement &&
        (slots(node).tag === "br" || this.isBlock(node))
      )
        return false;
    return true;
  }

  nextRendered(text: SNText): SNText | null {
    return this.renderedFrom(text, 1);
  }

  previousRendered(text: SNText): SNText | null {
    return this.renderedFrom(text, -1);
  }
}

function deepStart(position: Position): Position {
  const { node, offset } = position;
  if (!(node instanceof SNElement)) return position;
  const child = asNode(childrenOf(node)[offset]);
  for (
    let current = child ?? nextSkippingChildren(node);
    current != null;
    current = next(current)
  )
    if (current instanceof SNText) return { node: current, offset: 0 };
  return position;
}

function lastText(node: Node): SNText | null {
  if (node instanceof SNText) return node;
  const children = childrenOf(node);
  for (let index = children.length - 1; index >= 0; index -= 1) {
    const child = asNode(children[index]);
    const found = child == null ? null : lastText(child);
    if (found != null) return found;
  }
  return null;
}

function previousText(node: Node): SNText | null {
  for (
    let current: Node | null = node;
    current != null;
    current = parentOf(current)
  ) {
    for (
      let sibling = asNode(nodeTree.previous(current));
      sibling != null;
      sibling = asNode(nodeTree.previous(sibling))
    ) {
      const found = lastText(sibling);
      if (found != null) return found;
    }
  }
  return null;
}

function deepEnd(position: Position): Position {
  const { node, offset } = position;
  if (!(node instanceof SNElement)) return position;
  const children = childrenOf(node);
  const before = asNode(children[offset - 1]);
  const found =
    (before == null ? null : lastText(before)) ?? previousText(before ?? node);
  return found == null ? position : { node: found, offset: found.data.length };
}

function normalizeStart(layout: Layout, position: Position): Position {
  const deep = deepStart(position);
  if (!(deep.node instanceof SNText)) return deep;
  const text = deep.node;
  const first = layout.firstRendered(text);
  if (first != null && layout.hasRenderedFrom(text, deep.offset))
    return { node: text, offset: Math.max(deep.offset, first) };
  const following = layout.nextRendered(text);
  if (following == null) return deep;
  if (first != null && !layout.isSameParagraph(text, following))
    return { node: text, offset: layout.lastRendered(text) ?? deep.offset };
  return { node: following, offset: layout.firstRendered(following) ?? 0 };
}

function normalizeEnd(layout: Layout, position: Position): Position {
  const deep = deepEnd(position);
  if (!(deep.node instanceof SNText)) return deep;
  const text = deep.node;
  const last = layout.lastRendered(text);
  if (last != null && layout.hasRenderedBefore(text, deep.offset))
    return { node: text, offset: Math.min(deep.offset, last) };
  const preceding = layout.previousRendered(text);
  if (preceding == null) return deep;
  if (last != null && !layout.isSameParagraph(preceding, text))
    return { node: text, offset: layout.firstRendered(text) ?? deep.offset };
  return { node: preceding, offset: layout.lastRendered(preceding) ?? 0 };
}

function isSamePosition(a: Position, b: Position): boolean {
  return a.node === b.node && a.offset === b.offset;
}

function firstNodeOf(position: Position): Node | null {
  const { node, offset } = position;
  if (!(node instanceof SNElement)) return node;
  return asNode(childrenOf(node)[offset]) ?? nextSkippingChildren(node);
}

function pastLastNodeOf(position: Position): Node | null {
  const { node, offset } = position;
  if (!(node instanceof SNElement)) return nextSkippingChildren(node);
  return asNode(childrenOf(node)[offset]) ?? nextSkippingChildren(node);
}

function isUrlAttribute(element: SNElement, name: string): boolean {
  return URL_ATTRIBUTES[slots(element).tag]?.includes(name) === true;
}

function resolved(element: SNElement, name: string, value: string): string {
  if (!isUrlAttribute(element, name) || document.URL.startsWith("file:"))
    return value;
  try {
    return new URL(value.trim(), document.baseURI).href;
  } catch {
    return value;
  }
}

class Accumulator {
  private readonly markup: Markup;
  private result = "";
  private readonly preceding: Array<string> = [];

  constructor(markup: Markup) {
    this.markup = markup;
  }

  private attributes(element: SNElement, isStyleSkipped: boolean): string {
    let out = "";
    for (const [name, value] of slots(element).attributes.entries()) {
      if (isStyleSkipped && name === "style") continue;
      out += ` ${name}="${escape(resolved(element, name, value), true)}"`;
    }
    return out;
  }

  startTag(element: SNElement, style: PropertySet | null): string {
    const attributes = this.attributes(element, style != null);
    const styled =
      style == null || style.isEmpty
        ? ""
        : ` style="${escape(style.asText(), true)}"`;
    return `<${slots(element).tag}${attributes}${styled}>`;
  }

  appendElement(element: SNElement, style: PropertySet | null): void {
    this.result += this.startTag(element, style);
  }

  appendEndTag(element: SNElement): void {
    if (isHtml(element) && VOID_TAGS.has(slots(element).tag)) return;
    this.result += `</${slots(element).tag}>`;
  }

  pushMarkup(markup: string): void {
    this.preceding.push(markup);
  }

  appendText(text: SNText, style: PropertySet | null): void {
    if (style != null)
      this.result += `<span style="${escape(style.asText(), true)}">`;
    this.result += this.markup.textMarkup(text);
    if (style != null) this.result += "</span>";
  }

  appendRawText(text: SNText): void {
    this.result += escape(this.markup.textSlice(text), false).replaceAll(
      "\u{A0}",
      "&nbsp;",
    );
  }

  wrapWithStyleNode(style: PropertySet): void {
    this.preceding.push(`<div style="${escape(style.asText(), true)}">`);
    this.result += "</div>";
  }

  appendInterchangeNewline(): void {
    this.result += INTERCHANGE_NEWLINE;
  }

  takeResults(): string {
    return this.preceding.toReversed().join("") + this.result;
  }
}

class Styles {
  private readonly layout: Layout;

  constructor(layout: Layout) {
    this.layout = layout;
  }

  private computed(element: SNElement, name: string): string {
    return this.layout.computed(element, name);
  }

  private editingProperties(element: SNElement, isAll: boolean): PropertySet {
    const set = new PropertySet();
    for (const name of EDITING_PROPERTIES) {
      if (!isAll && NOT_INHERITED.has(name)) continue;
      const value = this.computed(element, name);
      if (value !== "") set.set(name, value);
    }
    return set;
  }

  private differing(element: SNElement): PropertySet {
    const own = this.editingProperties(element, true);
    const parent = nodeTree.element(element);
    if (parent == null) return own;
    const inherited = this.editingProperties(parent, true);
    const properties = [...own.list];
    for (const property of properties)
      if (inherited.value(property.name) === property.value)
        own.remove(property.name);
    return own;
  }

  private backgroundInEffect(element: SNElement): string | null {
    for (const ancestor of inclusiveAncestors(element)) {
      if (!(ancestor instanceof SNElement)) continue;
      const value = this.computed(ancestor, "background-color");
      if (value !== "" && !isTransparent(value)) return value;
    }
    return null;
  }

  private declaredFontSize(element: SNElement): string | null {
    let found: string | null = null;
    for (const [, name, value] of this.layout.declared(element))
      if (name === "font-size") found = value.trim().toLowerCase();
      else if (name === "font") found = "font";
    const inline = parseDeclarations(readAttribute(element, "style") ?? "");
    for (const { name, value } of inline)
      if (name === "font-size") found = value.trim().toLowerCase();
      else if (name === "font") found = "font";
    return found;
  }

  private keywordFontSize(element: SNElement): string | null {
    for (const ancestor of inclusiveAncestors(element)) {
      if (!(ancestor instanceof SNElement)) continue;
      const declared = this.declaredFontSize(ancestor);
      if (declared == null) continue;
      return FONT_SIZE_KEYWORDS.has(declared) ? declared : null;
    }
    return "medium";
  }

  inEffect(element: SNElement): PropertySet {
    const style = this.editingProperties(element, false);
    const background = this.backgroundInEffect(element);
    if (background != null) style.set("background-color", background);
    const decorations = this.computed(
      element,
      "-webkit-text-decorations-in-effect",
    );
    if (decorations !== "") style.parseAndSet("text-decoration", decorations);
    const color = style.value("color");
    for (const name of [
      "-webkit-text-fill-color",
      "-webkit-text-stroke-color",
      "caret-color",
    ])
      if (style.value(name) === color || style.value(name) === "auto")
        style.remove(name);
    const keyword = this.keywordFontSize(element);
    if (keyword != null) style.set("font-size", keyword);
    return style;
  }

  wrapping(context: SNElement): PropertySet {
    const style = this.inEffect(context);
    const decorations = style.value("-webkit-text-decorations-in-effect");
    if (decorations != null) {
      if (decorations === "none") style.remove("text-decoration-line");
      else style.set("text-decoration-line", decorations);
      style.remove("-webkit-text-decorations-in-effect");
    }
    return style;
  }

  rules(element: SNElement, isAgent: boolean): PropertySet {
    const set = new PropertySet();
    for (const [agent, name, value, isImportant] of this.layout.declared(
      element,
    ))
      if (agent === isAgent) set.parseAndSet(name, value, isImportant);
    return set;
  }

  inline(element: SNElement): PropertySet {
    return PropertySet.parse(
      parseDeclarations(readAttribute(element, "style") ?? ""),
    );
  }

  removeDefaults(style: PropertySet, element: SNElement): void {
    if (style.isEmpty) return;
    style.removeAll(this.rules(element, true).list.map(({ name }) => name));
  }

  removeConflicting(style: PropertySet, element: SNElement): void {
    if (nodeTree.element(element) == null || style.isEmpty) return;
    style.removeAll(this.differing(element).list.map(({ name }) => name));
  }

  fromRules(element: SNElement, style: PropertySet): PropertySet {
    const merged = this.rules(element, false);
    merged.mergeAndOverride(style);
    return merged;
  }

  forSerialization(element: SNElement, style: PropertySet): PropertySet {
    const merged = this.fromRules(element, style);
    for (const property of merged.list) {
      const isPercentage = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)%$/.test(
        property.value,
      );
      if (!isPercentage && !property.value.includes("var(")) continue;
      const value = this.computed(element, property.name);
      if (value !== "") property.value = value;
    }
    return merged;
  }
}

function isTransparent(value: string): boolean {
  if (value === "transparent") return true;
  const match = /^rgba\(.*,\s*([\d.]+)\)$/.exec(value);
  return match != null && Number(match[1]) === 0;
}

class Traverser {
  private readonly markup: Markup;
  private readonly accumulator: Accumulator | null;
  private readonly lastClosed: Node | null;
  private readonly wrappingStyle: PropertySet | null;
  private readonly opened: Array<Node> = [];
  private closed: Node | null = null;

  constructor(
    markup: Markup,
    accumulator: Accumulator | null,
    lastClosed: Node | null,
  ) {
    this.markup = markup;
    this.accumulator = accumulator;
    this.lastClosed = lastClosed;
    const parent = lastClosed == null ? null : parentOf(lastClosed);
    this.wrappingStyle =
      accumulator == null || parent == null
        ? null
        : markup.styles.wrapping(parent);
    if (this.wrappingStyle?.value("font-family") === markup.defaultFont)
      this.wrappingStyle.remove("font-family");
  }

  private shouldApplyWrappingStyle(node: Node): boolean {
    return (
      this.lastClosed != null &&
      parentOf(this.lastClosed) === parentOf(node) &&
      this.wrappingStyle != null
    );
  }

  private isSelectableOrHasSelectableDescendants(
    node: Node,
    known: Map<Node, boolean>,
  ): boolean {
    if (
      !this.markup.layout.hasLayout(node) ||
      this.markup.layout.isSelectable(node)
    )
      return true;
    const cached = known.get(node);
    if (cached != null) return cached;
    for (const child of childrenOf(node)) {
      const found = asNode(child);
      if (
        found != null &&
        this.isSelectableOrHasSelectableDescendants(found, known)
      ) {
        known.set(node, true);
        return true;
      }
    }
    known.set(node, false);
    return false;
  }

  private shouldSerializeUnrendered(node: Node): boolean {
    if (node instanceof SNComment) return false;
    if (
      node instanceof SNElement &&
      !this.markup.layout.isInDisplayNone(node) &&
      this.markup.layout.computed(node, "display") === "contents"
    )
      return true;
    return inclusiveAncestors(node).some(
      (ancestor) =>
        ancestor instanceof SNElement && slots(ancestor).tag === "select",
    );
  }

  private isEmptyBlock(node: Node, isLast: boolean): boolean {
    return (
      isLast &&
      node instanceof SNElement &&
      !TABLE_PARTS.has(slots(node).tag) &&
      !(isHtml(node) && VOID_TAGS.has(slots(node).tag)) &&
      !this.containsOnlyBr(node) &&
      this.markup.layout.isBlock(node)
    );
  }

  private isSerialized(node: Node, selectable: Map<Node, boolean>): boolean {
    return this.markup.layout.hasLayout(node)
      ? this.isSelectableOrHasSelectableDescendants(node, selectable)
      : this.shouldSerializeUnrendered(node);
  }

  private open(
    node: Node,
    following: Node | null,
    pastEnd: Node | null,
  ): boolean {
    this.appendStartMarkup(node);
    if (nodeTree.first(node) == null) {
      this.appendEndMarkup(node);
      this.closed = node;
      return false;
    }
    if (
      following != null &&
      following === pastEnd &&
      this.containsOnlyBr(node)
    ) {
      this.appendStartMarkup(following);
      this.appendEndMarkup(following);
      this.closed = following;
    } else this.opened.push(node);
    return true;
  }

  private closeAncestors(following: Node | null): void {
    for (
      let ancestor = this.opened.at(-1);
      ancestor != null;
      ancestor = this.opened.at(-1)
    ) {
      if (following != null && isDescendantOf(following, ancestor)) return;
      this.appendEndMarkup(ancestor);
      this.closed = ancestor;
      this.opened.pop();
    }
  }

  private wrapUnopened(node: Node, following: Node | null): void {
    const nextParent = following == null ? null : parentOf(following);
    if (node === nextParent) return;
    const closedOrSelf =
      this.closed != null && isDescendantOf(node, this.closed)
        ? this.closed
        : node;
    for (
      let parent = parentOf(closedOrSelf);
      parent != null && parent !== nextParent;
      parent = parentOf(parent)
    ) {
      if (!this.markup.layout.hasLayout(parent)) continue;
      this.wrapWithNode(parent, this.createInlineStyleIfNeeded(parent));
      this.closed = parent;
    }
  }

  private advance(
    node: Node,
    pastEnd: Node | null,
    selectable: Map<Node, boolean>,
  ): Node | null {
    let following = next(node);
    if (this.isEmptyBlock(node, following === pastEnd)) return following;
    if (!this.hasSelectedContent(node, pastEnd)) return pastEnd;
    if (!this.isSerialized(node, selectable))
      following =
        pastEnd != null && isDescendantOf(pastEnd, node)
          ? pastEnd
          : nextSkippingChildren(node);
    else if (this.open(node, following, pastEnd)) return following;
    if (following === pastEnd) {
      this.closeAncestors(null);
      return following;
    }
    if (nodeTree.next(node) != null) return following;
    this.closeAncestors(following);
    this.wrapUnopened(node, following);
    return following;
  }

  private hasSelectedContent(node: Node, pastEnd: Node | null): boolean {
    if (
      pastEnd == null ||
      !(node instanceof SNElement) ||
      !TABLE_PARTS.has(slots(node).tag) ||
      !isDescendantOf(pastEnd, node)
    )
      return true;
    for (
      let current = next(node);
      current != null && current !== pastEnd;
      current = next(current)
    )
      if (
        this.markup.layout.hasLayout(current) &&
        !isDescendantOf(pastEnd, current)
      )
        return true;
    return false;
  }

  private appendStartMarkup(node: Node): void {
    if (this.accumulator == null) return;
    if (node instanceof SNText) {
      const parent = parentOf(node);
      if (slots(parent)?.tag === "textarea") {
        this.accumulator.appendRawText(node);
        return;
      }
      let style: PropertySet | null = null;
      if (this.shouldApplyWrappingStyle(node) && this.wrappingStyle != null) {
        style = this.wrappingStyle.copy();
        style.set("display", "inline", true);
        style.set("float", "none");
      }
      this.accumulator.appendText(node, style);
      return;
    }
    if (!(node instanceof SNElement)) return;
    const isStyled = isHtml(node) || this.shouldApplyWrappingStyle(node);
    this.accumulator.appendElement(
      node,
      isStyled ? this.createInlineStyle(node) : null,
    );
  }

  private appendEndMarkup(node: Node): void {
    if (this.accumulator != null && node instanceof SNElement)
      this.accumulator.appendEndTag(node);
  }

  private containsOnlyBr(element: Node): boolean {
    const children = childrenOf(element);
    return (
      children.length === 1 &&
      children[0] instanceof SNElement &&
      slots(children[0]).tag === "br"
    );
  }

  createInlineStyle(element: SNElement): PropertySet {
    const styles = this.markup.styles;
    let style = new PropertySet();
    if (this.shouldApplyWrappingStyle(element) && this.wrappingStyle != null) {
      style = this.wrappingStyle.copy();
      styles.removeDefaults(style, element);
      styles.removeConflicting(style, element);
    }
    style.mergeAndOverride(styles.inline(element));
    return isHtml(element) ? styles.forSerialization(element, style) : style;
  }

  wrapWithNode(element: SNElement, style: PropertySet | null): void {
    if (this.accumulator == null) return;
    const isStyled = this.shouldApplyWrappingStyle(element) || isHtml(element);
    this.accumulator.pushMarkup(
      this.accumulator.startTag(element, isStyled ? style : null),
    );
    this.accumulator.appendEndTag(element);
  }

  createInlineStyleIfNeeded(node: Node): PropertySet | null {
    if (this.accumulator == null || !(node instanceof SNElement)) return null;
    return this.createInlineStyle(node);
  }

  traverse(startNode: Node | null, pastEnd: Node | null): Node | null {
    const selectable = new Map<Node, boolean>();
    for (
      let node = startNode;
      node != null && node !== pastEnd;
      node = this.advance(node, pastEnd, selectable)
    );
    for (
      let ancestor = this.opened.pop();
      ancestor != null;
      ancestor = this.opened.pop()
    ) {
      this.appendEndMarkup(ancestor);
      this.closed = ancestor;
    }
    return this.closed;
  }
}

function isCollapsible(character: string | undefined): boolean {
  return character === " " || character === "\n";
}

function convertedSpaces(
  added: number,
  at: number,
  length: number,
  isEdge: boolean,
): string {
  if (added === 3) return `${CONVERTED_SPACE} ${CONVERTED_SPACE}`;
  if (added === 1) return isEdge ? CONVERTED_SPACE : " ";
  if (at === 0) return `${CONVERTED_SPACE} `;
  return at + 2 === length
    ? `${CONVERTED_SPACE}${CONVERTED_SPACE}`
    : `${CONVERTED_SPACE} `;
}

function interchange(text: string, isStart: boolean, isEnd: boolean): string {
  let out = "";
  let index = 0;
  while (index < text.length) {
    if (!isCollapsible(text[index])) {
      out += text[index] ?? "";
      index += 1;
      continue;
    }
    let end = index + 1;
    while (end < text.length && isCollapsible(text[end])) end += 1;
    const isEdge =
      (isStart && index === 0) || (isEnd && index + 1 === text.length);
    for (let count = end - index; count > 0;) {
      const added = count % 3 === 0 ? 3 : count % 3;
      out += convertedSpaces(added, index, text.length, isEdge);
      count -= added;
    }
    index = end;
  }
  return out;
}

class Markup {
  private readonly start: Position;
  private readonly end: Position;
  readonly layout: Layout;
  readonly styles: Styles;
  readonly defaultFont: string | null;

  constructor(
    layout: Layout,
    start: Position,
    end: Position,
    defaultFont: string | null = null,
  ) {
    this.layout = layout;
    this.styles = new Styles(layout);
    this.start = start;
    this.end = end;
    this.defaultFont = defaultFont;
  }

  private isSameRange(node: Node): boolean {
    const start = normalizeStart(this.layout, { node, offset: 0 });
    const end = normalizeEnd(this.layout, {
      node,
      offset: childrenOf(node).length,
    });
    return isSamePosition(start, this.start) && isSamePosition(end, this.end);
  }

  private retainedAncestor(common: Node): SNElement | null {
    const block = this.layout.enclosingBlock(common);
    if (block == null || !isHtml(block)) return null;
    if (slots(block).tag === "tbody" || slots(block).tag === "tr")
      return (
        inclusiveAncestors(block)
          .slice(1)
          .find(
            (ancestor): ancestor is SNElement =>
              ancestor instanceof SNElement && slots(ancestor).tag === "table",
          ) ?? null
      );
    return RETAINED_BLOCKS.has(slots(block).tag) ? block : null;
  }

  private highestAncestor(firstNode: Node | null): SNElement | null {
    const common = commonAncestor(this.start.node, this.end.node);
    let special = this.retainedAncestor(common);
    const item =
      firstNode == null
        ? null
        : inclusiveAncestors(firstNode).find(
            (ancestor): ancestor is SNElement =>
              ancestor instanceof SNElement &&
              this.layout.hasLayout(ancestor) &&
              this.layout.computed(ancestor, "display") === "list-item",
          );
    if (item != null && this.isSameRange(item))
      special =
        inclusiveAncestors(item)
          .slice(1)
          .find(
            (ancestor): ancestor is SNElement =>
              ancestor instanceof SNElement && LISTS.has(slots(ancestor).tag),
          ) ?? null;
    const check = special ?? common;
    if (this.layout.hasLayout(check)) {
      const constraining = this.layout.enclosingBlock(check);
      let highest: SNElement | null = null;
      for (const ancestor of inclusiveAncestors(check)) {
        if (ancestor === constraining) break;
        if (
          ancestor instanceof SNElement &&
          isHtml(ancestor) &&
          PRESENTATIONAL.has(slots(ancestor).tag)
        )
          highest = ancestor;
      }
      if (highest != null) special = highest;
    }
    const anchor = inclusiveAncestors(special ?? common).find(
      (ancestor): ancestor is SNElement =>
        ancestor instanceof SNElement &&
        isHtml(ancestor) &&
        slots(ancestor).tag === "a",
    );
    return anchor ?? special;
  }

  private parentTag(lastClosed: Node | null): Node | null {
    if (lastClosed instanceof SNText) {
      const parent = parentOf(lastClosed);
      return parent != null &&
        isHtml(parent) &&
        PRESENTATIONAL.has(slots(parent).tag)
        ? parent
        : null;
    }
    if (!(lastClosed instanceof SNElement)) return null;
    const wanted = TABLE_PARTS.has(slots(lastClosed).tag)
      ? new Set(["table"])
      : LIST_ITEMS.has(slots(lastClosed).tag)
        ? LISTS
        : null;
    if (wanted == null) return null;
    return (
      inclusiveAncestors(lastClosed)
        .slice(1)
        .find(
          (ancestor) =>
            ancestor instanceof SNElement && wanted.has(slots(ancestor).tag),
        ) ?? null
    );
  }

  private bodyStyle(body: SNElement): PropertySet {
    return this.styles.fromRules(body, this.styles.inline(body));
  }

  private startsAfterParagraph(): SNText | null {
    const text = this.start.node;
    if (
      !(text instanceof SNText) ||
      this.layout.hasRenderedFrom(text, this.start.offset)
    )
      return null;
    const following = this.layout.nextRendered(text);
    return following != null && !this.layout.isSameParagraph(text, following)
      ? following
      : null;
  }

  private endsBeforeParagraph(lastClosed: Node | null): boolean {
    const text = this.end.node;
    if (
      (lastClosed instanceof SNElement && slots(lastClosed).tag === "br") ||
      !(text instanceof SNText) ||
      this.layout.hasRenderedBefore(text, this.end.offset)
    )
      return false;
    const preceding = this.layout.previousRendered(text);
    return preceding != null && !this.layout.isSameParagraph(preceding, text);
  }

  private fullySelectedBody(): SNElement | null {
    const common = commonAncestor(this.start.node, this.end.node);
    const body = inclusiveAncestors(common).find(
      (ancestor): ancestor is SNElement =>
        ancestor instanceof SNElement && slots(ancestor).tag === "body",
    );
    return body != null && this.isSameRange(body) ? body : null;
  }

  private wrapAncestors(
    traverser: Traverser,
    accumulator: Accumulator,
    lastClosed: Node,
    highest: SNElement,
  ): void {
    if (!isDescendantOf(lastClosed, highest)) return;
    const root = this.fullySelectedBody();
    for (
      let ancestor = parentOf(lastClosed);
      ancestor != null;
      ancestor = parentOf(ancestor)
    ) {
      if (ancestor === root)
        accumulator.wrapWithStyleNode(this.bodyStyle(ancestor));
      else {
        const style = traverser.createInlineStyleIfNeeded(ancestor);
        style?.remove("float");
        traverser.wrapWithNode(ancestor, style);
      }
      if (ancestor === highest) return;
    }
  }

  private closedBefore(
    firstNode: Node | null,
    pastEnd: Node | null,
  ): { node: Node | null; isParentTag: boolean } {
    const found = new Traverser(this, null, null).traverse(firstNode, pastEnd);
    const parent = this.parentTag(found);
    return { node: parent ?? found, isParentTag: parent != null };
  }

  textSlice(text: SNText): string {
    const from = this.start.node === text ? this.start.offset : 0;
    const to = this.end.node === text ? this.end.offset : text.data.length;
    return text.data.slice(from, to);
  }

  textMarkup(text: SNText): string {
    const from = this.start.node === text ? this.start.offset : 0;
    const to = this.end.node === text ? this.end.offset : text.data.length;
    const isInSelect = inclusiveAncestors(text).some(
      (ancestor) =>
        ancestor instanceof SNElement && slots(ancestor).tag === "select",
    );
    const content = isInSelect
      ? this.textSlice(text)
      : this.layout.plainText(text, from, to);
    const escaped = escape(content, false);
    const parent = parentOf(text);
    if (
      parent != null &&
      this.layout.hasLayout(text) &&
      this.layout.computed(parent, "white-space-collapse") !== "collapse"
    )
      return escaped;
    return interchange(
      escaped,
      this.start.node === text,
      this.end.node === text,
    );
  }

  create(): string {
    const accumulator = new Accumulator(this);
    const pastEnd = pastLastNodeOf(this.end);
    let firstNode = firstNodeOf(this.start);
    const highest = this.highestAncestor(firstNode);
    const following = this.startsAfterParagraph();
    if (following != null) {
      accumulator.appendInterchangeNewline();
      if (
        following === pastEnd ||
        (this.end.node === following &&
          !this.layout.hasRenderedBefore(following, this.end.offset))
      )
        return accumulator.takeResults();
      firstNode = following;
    }
    const before =
      highest == null
        ? this.closedBefore(firstNode, pastEnd)
        : { node: highest, isParentTag: false };
    const traverser = new Traverser(this, accumulator, before.node);
    const lastClosed = traverser.traverse(firstNode, pastEnd);
    if (highest != null && lastClosed != null)
      this.wrapAncestors(traverser, accumulator, lastClosed, highest);
    else if (before.isParentTag && before.node instanceof SNElement)
      traverser.wrapWithNode(
        before.node,
        traverser.createInlineStyleIfNeeded(before.node),
      );
    if (this.endsBeforeParagraph(lastClosed))
      accumulator.appendInterchangeNewline();
    return accumulator.takeResults();
  }
}

function asTree(node: Node): TreeNode {
  const value: unknown = node;
  return value as TreeNode;
}

class PlainText {
  private readonly layout: Layout;
  private readonly start: Position;
  private readonly end: Position;
  private out = "";
  private lastText: SNText | null = null;

  constructor(layout: Layout, start: Position, end: Position) {
    this.layout = layout;
    this.start = start;
    this.end = end;
  }

  private emit(text: string): void {
    this.out += text;
  }

  private hasNewlines(node: Node): boolean {
    if (!(node instanceof SNElement) || !this.layout.hasLayout(node))
      return false;
    const display = this.layout.computed(node, "display");
    if (display === "table-cell") return false;
    if (display === "table-row") return true;
    if (
      display.startsWith("inline") ||
      display.startsWith("table-") ||
      slots(node).tag === "body"
    )
      return false;
    return (
      this.layout.computed(node, "float") === "none" &&
      !["absolute", "fixed"].includes(this.layout.computed(node, "position"))
    );
  }

  private isLaterCell(node: Node): boolean {
    if (
      !(node instanceof SNElement) ||
      !this.layout.hasLayout(node) ||
      this.layout.computed(node, "display") !== "table-cell"
    )
      return false;
    const table = inclusiveAncestors(node).find(
      (ancestor) =>
        ancestor instanceof SNElement &&
        this.layout.computed(ancestor, "display") === "table",
    );
    if (table == null) return false;
    for (let current = next(table); current != null; current = next(current))
      if (
        current instanceof SNElement &&
        this.layout.hasLayout(current) &&
        this.layout.computed(current, "display") === "table-cell"
      )
        return current !== node;
    return false;
  }

  private shouldRepresentOffsetZero(node: Node): boolean {
    if (this.out.endsWith("\n")) return false;
    if (this.out !== "") return true;
    if (node === this.start.node) return false;
    return !isDescendantOf(node, this.start.node);
  }

  private representOffsetZero(node: Node): void {
    if (this.isLaterCell(node)) {
      if (this.shouldRepresentOffsetZero(node)) this.emit("\t");
    } else if (this.hasNewlines(node) && this.shouldRepresentOffsetZero(node))
      this.emit("\n");
  }

  private handle(node: Node): void {
    if (node instanceof SNText) {
      this.lastText = node;
      const from = node === this.start.node ? this.start.offset : 0;
      const to = node === this.end.node ? this.end.offset : node.data.length;
      this.emit(this.layout.plainText(node, from, to));
    } else if (node instanceof SNElement && slots(node).tag === "br")
      this.emit("\n");
    else this.representOffsetZero(node);
  }

  private hasLaterLayout(node: Node): boolean {
    for (
      let following = nextSkippingChildren(node);
      following != null;
      following = nextSkippingChildren(following)
    )
      if (this.layout.hasLayout(following)) return true;
    return false;
  }

  private exit(node: Node): void {
    if (
      this.out === "" ||
      this.lastText == null ||
      !this.hasNewlines(node) ||
      !this.hasLaterLayout(node)
    )
      return;
    if (!this.out.endsWith("\n")) this.emit("\n");
    if (node instanceof SNElement && slots(node).tag === "p") this.emit("\n");
  }

  private visit(node: Node): Node | null {
    const hasLayout = this.layout.hasLayout(node);
    if (hasLayout && this.layout.isSelectable(node)) this.handle(node);
    const isContents =
      node instanceof SNElement &&
      !this.layout.isInDisplayNone(node) &&
      this.layout.computed(node, "display") === "contents";
    return hasLayout || isContents ? asNode(nodeTree.first(node)) : null;
  }

  private climb(node: Node): Node | null | undefined {
    let following = asNode(nodeTree.next(node));
    let current = node;
    let parent = parentOf(current);
    while (following == null && parent != null) {
      if (current === this.end.node || isDescendantOf(this.end.node, parent))
        return undefined;
      const isHadLayout = this.layout.hasLayout(current);
      current = parent;
      parent = parentOf(current);
      if (
        isHadLayout ||
        (parent != null &&
          this.layout.isBlock(current) &&
          this.layout.isBlock(parent))
      )
        this.exit(current);
      following = asNode(nodeTree.next(current));
    }
    return following;
  }

  create(): string {
    const pastEnd = pastLastNodeOf(this.end);
    let node = firstNodeOf(this.start);
    while (node != null && node !== pastEnd) {
      if (node === this.end.node && this.end.offset === 0) {
        this.representOffsetZero(node);
        break;
      }
      const child = this.visit(node);
      if (child != null) {
        node = child;
        continue;
      }
      if (pastEnd != null && isDescendantOf(pastEnd, node)) break;
      const following = this.climb(node);
      if (following === undefined) break;
      node = following;
    }
    return this.out;
  }
}

function serializationRange(
  range: Range,
): { layout: Layout; start: Position; end: Position } | null {
  flush();
  const startNode = asNode(range.startContainer);
  const endNode = asNode(range.endContainer);
  if (startNode == null || endNode == null || range.collapsed) return null;
  const layout = new Layout(startNode);
  const start = normalizeStart(layout, {
    node: startNode,
    offset: range.startOffset,
  });
  const end = normalizeEnd(layout, { node: endNode, offset: range.endOffset });
  const ordered = new Range();
  ordered.setStart(asTree(start.node), start.offset);
  if (ordered.comparePoint(asTree(end.node), end.offset) <= 0) return null;
  return { layout, start, end };
}

export function clipboardHtml(range: Range): string {
  const found = serializationRange(range);
  return found == null
    ? ""
    : new Markup(found.layout, found.start, found.end).create();
}

export function clipboardText(range: Range): string {
  const found = serializationRange(range);
  return found == null
    ? ""
    : new PlainText(found.layout, found.start, found.end)
        .create()
        .replaceAll("\u{A0}", " ");
}

export function stagedHtml(markup: string): string {
  const host = document.createElement("div");
  host.setAttribute(
    "style",
    "all: initial; display: block; position: absolute; left: -100000px; top: 0",
  );
  const root = host.attachShadow({ mode: "closed" });
  const body = document.createElement("body");
  body.innerHTML = markup;
  root.append(body);
  bodyOrRoot().append(host);
  try {
    flush();
    return new Markup(
      new Layout(body),
      { node: body, offset: 0 },
      { node: body, offset: childrenOf(body).length },
      computedOf(host, "font-family"),
    ).create();
  } finally {
    host.remove();
  }
}
