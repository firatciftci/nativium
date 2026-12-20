import { profile } from "#profile";
import { parseColor } from "#web/canvas-sources";
import type { Point } from "./edit-tree.ts";
import {
  BLOCKS,
  didWrapTexts,
  fireInput,
  firstChildOf,
  indexOf,
  insertAt,
  isElement,
  isText,
  lastChildOf,
  lengthOf,
  lift,
  nextSiblingOf,
  page,
  parentElementOf,
  parentNodeOf,
  previousSiblingOf,
  selected,
  selectedTexts,
  selectTexts,
  tagOf,
} from "./edit-tree.ts";

export type Command = (range: Range, host: Element, value: string) => boolean;

type Unit = { block: Element | null; nodes: Array<ChildNode> };
type Wrapper = {
  inputType: string;
  parse: (value: string) => string | null;
  create: (value: string) => Element;
  isMatch: (element: Element) => boolean;
};

const INLINE_STYLES = new Map<
  string,
  { tag: string; tags: Array<string>; inputType: string }
>([
  ["bold", { tag: "b", tags: ["b", "strong"], inputType: "formatBold" }],
  ["italic", { tag: "i", tags: ["i", "em"], inputType: "formatItalic" }],
  ["underline", { tag: "u", tags: ["u"], inputType: "formatUnderline" }],
  [
    "strikethrough",
    { tag: "strike", tags: ["strike", "s"], inputType: "formatStrikeThrough" },
  ],
  ["subscript", { tag: "sub", tags: ["sub"], inputType: "formatSubscript" }],
  [
    "superscript",
    { tag: "sup", tags: ["sup"], inputType: "formatSuperscript" },
  ],
]);
const FORMAT_BLOCKS = new Set(
  "address article aside blockquote dd div dl dt footer h1 h2 h3 h4 h5 h6 header hgroup main nav p pre section".split(
    " ",
  ),
);
const REMOVABLE = new Set(
  "abbr acronym b bdi bdo big blink cite code dfn em font i ins kbd nobr q s samp small span strike strong sub sup tt u var".split(
    " ",
  ),
);
const LISTS = new Set(["ol", "ul"]);
const INDENT = "margin: 0 0 0 40px; border: none; padding: 0px;";

const typing: {
  node: Node | null;
  offset: number;
  styles: Map<string, string | boolean>;
} = { node: null, offset: 0, styles: new Map() };

function element(
  tag: string,
  attributes: Record<string, string> = {},
): Element {
  const created = page().createElement(tag);
  for (const [name, value] of Object.entries(attributes))
    created.setAttribute(name, value);
  return created;
}

function breakElement(): Element {
  return page().createElement("br");
}

function compare(first: Point, second: Point): number {
  const range = page().createRange();
  range.setStart(first.node, first.offset);
  return -range.comparePoint(second.node, second.offset);
}

function hasBlockChild(container: Element): boolean {
  for (const child of container.children)
    if (BLOCKS.has(tagOf(child))) return true;
  return false;
}

function unitsIn(container: Element, found: Array<Unit>): void {
  let run: Array<ChildNode> = [];
  const flush = (): void => {
    if (run.length > 0) found.push({ block: null, nodes: run });
    run = [];
  };
  for (const child of container.childNodes) {
    if (!BLOCKS.has(tagOf(child))) {
      run.push(child);
      if (tagOf(child) === "br") flush();
      continue;
    }
    flush();
    if (!isElement(child) || tagOf(child) === "hr") continue;
    if (hasBlockChild(child)) unitsIn(child, found);
    else found.push({ block: child, nodes: [child] });
  }
  flush();
}

function boundsOf(unit: Unit): [Point, Point] {
  const first = unit.nodes[0];
  const last = unit.nodes.at(-1);
  const parent = first?.parentNode;
  if (first == null || last == null || parent == null)
    throw new TypeError("empty paragraph");
  const end =
    indexOf(last) + (unit.block == null && tagOf(last) === "br" ? 0 : 1);
  return [
    { node: parent, offset: indexOf(first) },
    { node: parent, offset: end },
  ];
}

function paragraphsOf(range: Range, host: Element): Array<Unit> {
  const units: Array<Unit> = [];
  unitsIn(host, units);
  const start = { node: range.startContainer, offset: range.startOffset };
  const end = { node: range.endContainer, offset: range.endOffset };
  const found: Array<Unit> = [];
  for (const unit of units) {
    const [from, to] = boundsOf(unit);
    const isHit = range.collapsed
      ? compare(from, start) <= 0 && compare(start, to) <= 0
      : compare(from, end) < 0 && compare(to, start) > 0;
    if (!isHit) continue;
    found.push(unit);
    if (range.collapsed) break;
  }
  return found;
}

function contentOf(unit: Unit): Array<ChildNode> {
  if (unit.block != null) return [...unit.block.childNodes];
  const last = unit.nodes.at(-1);
  if (tagOf(last) !== "br") return unit.nodes;
  last?.remove();
  return unit.nodes.slice(0, -1);
}

function keepSelection<T>(body: () => T): T {
  const selection = selected();
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
  const result = body();
  if (anchorNode?.isConnected === true && focusNode?.isConnected === true)
    selection.setBaseAndExtent(
      anchorNode,
      Math.min(anchorOffset, lengthOf(anchorNode)),
      focusNode,
      Math.min(focusOffset, lengthOf(focusNode)),
    );
  return result;
}

function caretToStart(node: Node): void {
  let at: Node = node;
  for (let child = firstChildOf(at); child != null; child = firstChildOf(at))
    at = child;
  if (isText(at)) selected().collapse(at, 0);
  else selected().collapse(parentNodeOf(at) ?? node, indexOf(at));
}

function placeFirst(unit: Unit, created: Element): void {
  const anchor = unit.block ?? unit.nodes[0];
  anchor?.before(created);
}

function formatBlock(units: Array<Unit>, tag: string): void {
  const created = element(tag);
  for (const [index, unit] of units.entries()) {
    const list = unit.block?.closest("ol, ul, dl");
    if (
      list != null &&
      unit.block != null &&
      !FORMAT_BLOCKS.has(tagOf(unit.block))
    ) {
      if (index === 0) list.before(created);
      created.append(list);
      continue;
    }
    if (index === 0) placeFirst(unit, created);
    else if (created.hasChildNodes() && tagOf(lastChildOf(created)) !== "br")
      created.append(breakElement());
    created.append(...contentOf(unit));
    unit.block?.remove();
  }
}

function didFormatBlock(range: Range, host: Element, value: string): boolean {
  const tag = value.replace(/^<(.*)>$/, "$1").toLowerCase();
  const isValid = FORMAT_BLOCKS.has(tag);
  if (isValid)
    keepSelection(() => {
      formatBlock(paragraphsOf(range, host), tag);
    });
  fireInput(host, "");
  return isValid;
}

function liftedNodes(
  item: Element,
  container: Element,
  isFollowed: boolean,
): Array<Node> {
  const nodes: Array<Node> = [...item.childNodes];
  const isSafari = profile() === "ios";
  const isEnded = isFollowed || isSafari;
  if (isEnded && tagOf(nodes.at(-1)) !== "br") nodes.push(breakElement());
  if (!isSafari || LISTS.has(tagOf(container))) return nodes;
  const wrapper = element("div");
  wrapper.append(...nodes);
  return [wrapper];
}

function liftOut(item: Element, container: Element, isKept: boolean): void {
  if (item === container) {
    container.replaceWith(...container.childNodes);
    return;
  }
  const after = container.cloneNode(false) as Element;
  for (let next = nextSiblingOf(item); next != null; next = nextSiblingOf(item))
    after.append(next);
  const isFollowed = after.hasChildNodes() || nextSiblingOf(container) != null;
  if (isKept && profile() === "ios" && tagOf(lastChildOf(item)) !== "br")
    item.append(breakElement());
  const nodes = isKept ? [item] : liftedNodes(item, container, isFollowed);
  item.remove();
  if (after.hasChildNodes()) nodes.push(after);
  container.after(...nodes);
  if (!container.hasChildNodes()) container.remove();
}

function listOf(unit: Unit): Element | null {
  const parent = unit.block?.parentElement;
  return parent != null &&
    tagOf(unit.block) === "li" &&
    LISTS.has(tagOf(parent))
    ? parent
    : null;
}

function createList(units: Array<Unit>, tag: string): Element {
  const list = element(tag);
  for (const [index, unit] of units.entries()) {
    const item = element("li");
    const isNested =
      index === 0 && unit.block != null && tagOf(unit.block) !== "div";
    if (index === 0 && !isNested) placeFirst(unit, list);
    item.append(...contentOf(unit));
    if (profile() === "ios" && tagOf(lastChildOf(item)) !== "br")
      item.append(breakElement());
    list.append(item);
    if (isNested) unit.block?.append(list);
    else unit.block?.remove();
  }
  return list;
}

function didToggleList(range: Range, host: Element, tag: string): boolean {
  const units = paragraphsOf(range, host);
  const lists = units.map((unit) => listOf(unit));
  const list = lists[0];
  const isListed = list != null && lists.every((each) => each === list);
  if (isListed && tagOf(list) === tag)
    keepSelection(() => {
      for (const unit of units)
        if (unit.block?.parentElement != null)
          liftOut(unit.block, unit.block.parentElement, false);
    });
  else if (isListed)
    keepSelection(() => {
      const retagged = element(tag);
      retagged.append(...list.childNodes);
      if (profile() === "ios")
        for (const item of retagged.children)
          if (tagOf(lastChildOf(item)) !== "br") item.append(breakElement());
      list.replaceWith(retagged);
    });
  else if (units.length > 0) {
    const created = keepSelection(() => createList(units, tag));
    if (range.collapsed) caretToStart(created);
  }
  fireInput(host, tag === "ol" ? "insertOrderedList" : "insertUnorderedList");
  return true;
}

function indentWrapper(unit: Unit): Element {
  const list = listOf(unit);
  return list == null
    ? element("blockquote", { style: INDENT })
    : element(tagOf(list));
}

function didIndent(range: Range, host: Element): boolean {
  keepSelection(() => {
    let wrapper: Element | null = null;
    for (const unit of paragraphsOf(range, host)) {
      const nodes = unit.block == null ? contentOf(unit) : [unit.block];
      const first = nodes[0];
      if (first == null) continue;
      if (wrapper?.nextSibling !== first) {
        wrapper = indentWrapper(unit);
        first.before(wrapper);
      }
      wrapper.append(...nodes);
    }
  });
  fireInput(host, "formatIndent");
  return true;
}

function outdentFrom(unit: Unit, host: Element): void {
  const { block } = unit;
  if (block == null) return;
  const list = listOf(unit);
  if (list != null) {
    liftOut(block, list, LISTS.has(tagOf(parentElementOf(list))));
    return;
  }
  const quote = block.closest("blockquote");
  if (quote == null || quote === host || !host.contains(quote)) return;
  const isWhole =
    quote === block ||
    [...quote.childNodes].every(
      (child) => child === block || (isText(child) && child.data.trim() === ""),
    );
  if (isWhole) liftOut(quote, quote, false);
  else if (parentElementOf(block) === quote) liftOut(block, quote, false);
}

function didOutdent(range: Range, host: Element): boolean {
  keepSelection(() => {
    for (const unit of paragraphsOf(range, host)) outdentFrom(unit, host);
  });
  fireInput(host, "formatOutdent");
  return true;
}

function justify(alignment: string, inputType: string): Command {
  return (range, host) => {
    keepSelection(() => {
      for (const unit of paragraphsOf(range, host)) {
        if (unit.block != null) {
          (unit.block as HTMLElement).style.setProperty(
            "text-align",
            alignment,
          );
          continue;
        }
        const nodes = contentOf(unit);
        const wrapper = element("div", { style: `text-align: ${alignment};` });
        nodes[0]?.before(wrapper);
        wrapper.append(...nodes);
      }
    });
    fireInput(host, inputType);
    return true;
  };
}

function hexColor(value: string): string | null {
  const parsed = parseColor(value);
  if (parsed == null || parsed === "current") return null;
  const [red, green, blue, alpha] = parsed;
  const bytes = [red, green, blue].map((channel) => Math.round(channel * 255));
  if (alpha < 1) return `rgba(${bytes.join(", ")}, ${String(alpha)})`;
  return `#${bytes.map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function fontSize(value: string): string | null {
  const match = /^\s*([+-]?)(\d+)\s*$/.exec(value);
  if (match == null) return null;
  const [, sign, digits] = match;
  const amount = Number(digits);
  const size = sign === "+" ? 3 + amount : sign === "-" ? 3 - amount : amount;
  return String(Math.min(7, Math.max(1, size)));
}

function fontWith(name: string): (element: Element) => boolean {
  return (candidate) =>
    tagOf(candidate) === "font" && candidate.hasAttribute(name);
}

function background(value: string): Element {
  const span = element("span");
  (span as HTMLElement).style.setProperty("background-color", value);
  return span;
}

function isColored(candidate: Element): boolean {
  return (
    fontWith("color")(candidate) ||
    (profile() === "ios" &&
      tagOf(candidate) === "span" &&
      (candidate as HTMLElement).style.getPropertyValue("color") !== "")
  );
}

function fontColor(value: string): string | null {
  const hex = hexColor(value);
  if (hex == null || profile() !== "ios" || hex.startsWith("#")) return hex;
  return cssColor(value) ?? hex;
}

function colored(value: string): Element {
  if (profile() !== "ios" || value.startsWith("#"))
    return element("font", { color: value });
  const span = element("span");
  (span as HTMLElement).style.setProperty("color", value);
  return span;
}

function isBackground(candidate: Element): boolean {
  return (
    tagOf(candidate) === "span" &&
    (candidate as HTMLElement).style.getPropertyValue("background-color") !== ""
  );
}

const WRAPPERS = new Map<string, Wrapper>([
  [
    "forecolor",
    { inputType: "", parse: fontColor, create: colored, isMatch: isColored },
  ],
  [
    "backcolor",
    {
      inputType: "",
      parse: (value) => (parseColor(value) == null ? null : value),
      create: background,
      isMatch: isBackground,
    },
  ],
  [
    "hilitecolor",
    {
      inputType: "",
      parse: (value) => (parseColor(value) == null ? null : value),
      create: background,
      isMatch: isBackground,
    },
  ],
  [
    "fontname",
    {
      inputType: "",
      parse: (value) => (value === "" ? null : value),
      create: (value) => element("font", { face: value }),
      isMatch: fontWith("face"),
    },
  ],
  [
    "fontsize",
    {
      inputType: "",
      parse: fontSize,
      create: (value) => element("font", { size: value }),
      isMatch: fontWith("size"),
    },
  ],
]);

function ancestorWhere(
  node: Node,
  host: Element,
  isMatch: (element: Element) => boolean,
): Element | null {
  for (
    let at: Node | null = parentNodeOf(node);
    at != null && at !== host;
    at = parentNodeOf(at)
  )
    if (isElement(at) && isMatch(at)) return at;
  return null;
}

function wrapEach(
  range: Range,
  host: Element,
  wrapper: Wrapper,
  value: string,
): void {
  const texts = selectedTexts(range, host);
  let last: Element | null = null;
  for (const text of texts) {
    for (
      let found = ancestorWhere(text, host, wrapper.isMatch);
      found != null;
      found = ancestorWhere(text, host, wrapper.isMatch)
    )
      lift(text, found);
    if (last != null && previousSiblingOf(text) === last) {
      last.append(text);
      continue;
    }
    last = wrapper.create(value);
    text.replaceWith(last);
    last.append(text);
  }
  selectTexts(texts);
}

function setTyping(
  range: Range,
  command: string,
  state: string | boolean,
): void {
  if (
    typing.node !== range.startContainer ||
    typing.offset !== range.startOffset
  )
    typing.styles = new Map();
  typing.node = range.startContainer;
  typing.offset = range.startOffset;
  typing.styles.delete(command);
  typing.styles.set(command, state);
}

function isStyledAt(node: Node, tags: Array<string>, host: Element): boolean {
  for (
    let at: Node | null = node;
    at != null && at !== host;
    at = parentNodeOf(at)
  )
    if (tags.includes(tagOf(at))) return true;
  return false;
}

function toggleTyping(
  range: Range,
  host: Element,
  command: string,
  tags: Array<string>,
): void {
  const isOn = isStyledAt(range.startContainer, tags, host);
  const pending =
    typing.node === range.startContainer && typing.offset === range.startOffset
      ? typing.styles.get(command)
      : undefined;
  const isNext = !(typeof pending === "boolean" ? pending : isOn);
  setTyping(range, command, isNext);
  if (isNext === isOn) typing.styles.delete(command);
}

function wrapped(command: string, wrapper: Wrapper): Command {
  return (range, host, value) => {
    const parsed = wrapper.parse(value);
    if (command === "fontsize" && parsed == null) return false;
    if (range.collapsed) {
      if (parsed != null) setTyping(range, command, value);
      if (profile() === "ios") fireInput(host, wrapper.inputType);
      return true;
    }
    if (parsed != null) wrapEach(range, host, wrapper, parsed);
    fireInput(host, wrapper.inputType);
    return true;
  };
}

function didRemoveFormat(range: Range, host: Element): boolean {
  if (range.collapsed) return false;
  const texts = selectedTexts(range, host);
  const isRemovable = (candidate: Element): boolean =>
    REMOVABLE.has(tagOf(candidate));
  for (const text of texts)
    for (
      let found = ancestorWhere(text, host, isRemovable);
      found != null;
      found = ancestorWhere(text, host, isRemovable)
    )
      lift(text, found);
  selectTexts(texts);
  fireInput(host, "formatRemove");
  return true;
}

function escapeStyles(
  marker: Text,
  styles: Map<string, string | boolean>,
  host: Element,
): void {
  for (const [command, state] of styles) {
    const style = INLINE_STYLES.get(command);
    if (style == null || state !== false) continue;
    const isStyle = (candidate: Element): boolean =>
      style.tags.includes(tagOf(candidate));
    for (
      let found = ancestorWhere(marker, host, isStyle);
      found != null;
      found = ancestorWhere(marker, host, isStyle)
    )
      lift(marker, found);
  }
}

function styleElement(
  command: string,
  state: string | boolean,
): Element | null {
  const style = INLINE_STYLES.get(command);
  if (style != null) return state === true ? element(style.tag) : null;
  const wrapper = WRAPPERS.get(command);
  const parsed = typeof state === "string" ? wrapper?.parse(state) : null;
  return wrapper != null && parsed != null ? wrapper.create(parsed) : null;
}

export function typingPoint(point: Point, host: Element): Point {
  const isPending = hasTyping(point);
  const { styles } = typing;
  typing.node = null;
  typing.styles = new Map();
  if (!isPending) return point;
  const marker = page().createTextNode("");
  insertAt(point, marker);
  escapeStyles(marker, styles, host);
  for (const [command, state] of styles) {
    const created = styleElement(command, state);
    if (created == null) continue;
    marker.replaceWith(created);
    created.append(marker);
  }
  return { node: marker, offset: 0 };
}

export function hasTyping(point: Point): boolean {
  return (
    typing.node === point.node &&
    typing.offset === point.offset &&
    typing.styles.size > 0
  );
}

export function moveTyping(): void {
  const selection = selected();
  if (selection.focusNode == null) return;
  typing.node = selection.focusNode;
  typing.offset = selection.focusOffset;
}

export const FORMATTING = new Map<string, Command>([
  ["formatblock", didFormatBlock],
  ["insertorderedlist", (range, host) => didToggleList(range, host, "ol")],
  ["insertunorderedlist", (range, host) => didToggleList(range, host, "ul")],
  ["indent", didIndent],
  ["outdent", didOutdent],
  ["justifyleft", justify("left", "formatJustifyLeft")],
  ["justifycenter", justify("center", "formatJustifyCenter")],
  ["justifyright", justify("right", "formatJustifyRight")],
  ["justifyfull", justify("justify", "formatJustifyFull")],
  ["removeformat", didRemoveFormat],
]);

for (const [command, wrapper] of WRAPPERS)
  FORMATTING.set(command, wrapped(command, wrapper));

for (const [command, style] of INLINE_STYLES)
  FORMATTING.set(command, (range, host) => {
    if (range.collapsed) {
      toggleTyping(range, host, command, style.tags);
      if (profile() === "ios") fireInput(host, style.inputType);
    } else if (didWrapTexts(range, host, style.tags, () => element(style.tag)))
      fireInput(host, style.inputType);
    return true;
  });

const STATE_TAGS = new Map<string, Array<string>>([
  ["underline", ["u"]],
  ["strikethrough", ["strike", "s"]],
  ["subscript", ["sub"]],
  ["superscript", ["sup"]],
  ["insertorderedlist", ["ol"]],
  ["insertunorderedlist", ["ul"]],
]);

function selectionStart(host: Element): Element | null {
  const selection = selected();
  if (selection.rangeCount === 0) return null;
  const { startContainer } = selection.getRangeAt(0);
  const element = isElement(startContainer)
    ? startContainer
    : parentElementOf(startContainer);
  return element != null && host.contains(element) ? element : null;
}

export function isCommandOn(command: string, host: Element): boolean {
  const pending = hasTyping({
    node: selected().focusNode ?? host,
    offset: selected().focusOffset,
  })
    ? typing.styles.get(command)
    : undefined;
  if (typeof pending === "boolean") return pending;
  const element = selectionStart(host);
  if (element == null) return false;
  const compute: unknown = Reflect.get(globalThis, "getComputedStyle");
  if (typeof compute !== "function") return false;
  const style = Reflect.apply(compute, globalThis, [
    element,
  ]) as CSSStyleDeclaration;
  switch (command) {
    case "bold": {
      return Number(style.fontWeight) >= 600;
    }
    case "italic": {
      return style.fontStyle === "italic";
    }
    default: {
      const tags = STATE_TAGS.get(command);
      return tags != null && isStyledAt(element, tags, host);
    }
  }
}

const LEGACY_SIZES = [10, 13, 16, 18, 24, 32, 48];
const VALUE_PROPERTIES = new Map([
  ["forecolor", "color"],
  ["backcolor", "background-color"],
  ["fontname", "font-family"],
]);

function legacySize(pixels: number): string {
  for (const [index, size] of LEGACY_SIZES.entries()) {
    const next = LEGACY_SIZES[index + 1];
    if (next != null && pixels * 2 < size + next) return String(index + 1);
  }
  return String(LEGACY_SIZES.length);
}

function computed(element: Element): CSSStyleDeclaration {
  const compute: unknown = Reflect.get(globalThis, "getComputedStyle");
  if (typeof compute !== "function") throw new TypeError("no window");
  return Reflect.apply(compute, globalThis, [element]) as CSSStyleDeclaration;
}

function backgroundAt(start: Element): string {
  for (let at: Element | null = start; at != null; at = parentElementOf(at)) {
    const color = computed(at).backgroundColor;
    const parsed = parseColor(color);
    if (parsed != null && parsed !== "current" && parsed[3] > 0) return color;
  }
  return "rgba(0, 0, 0, 0)";
}

function pendingValue(command: string, host: Element): string | null {
  const point = {
    node: selected().focusNode ?? host,
    offset: selected().focusOffset,
  };
  const pending = hasTyping(point) ? typing.styles.get(command) : undefined;
  if (typeof pending !== "string") return null;
  if (command === "fontsize") return fontSize(pending);
  const property = VALUE_PROPERTIES.get(command);
  if (property == null) return null;
  const probe = element("span") as HTMLElement;
  probe.style.setProperty(property, pending);
  return probe.style.getPropertyValue(property);
}

export function isValidValue(command: string, value: string): boolean {
  const wrapper = WRAPPERS.get(command);
  return wrapper == null || wrapper.parse(value) != null;
}

export function cssColor(value: string): string | null {
  const probe = element("span") as HTMLElement;
  probe.style.setProperty("color", value);
  return probe.style.getPropertyValue("color") || null;
}

export function styleValue(command: string, host: Element): string {
  const pending = pendingValue(command, host);
  if (pending != null) return pending;
  const start = selectionStart(host) ?? host;
  const style = computed(start);
  switch (command) {
    case "backcolor": {
      return backgroundAt(start);
    }
    case "forecolor": {
      return style.color;
    }
    case "fontname": {
      return style.fontFamily;
    }
    case "fontsize": {
      return legacySize(Number(style.fontSize.replace("px", "")));
    }
    default: {
      return "";
    }
  }
}

export function formatBlockValue(host: Element): string {
  for (
    let at = selectionStart(host);
    at != null && at !== host;
    at = parentElementOf(at)
  )
    if (FORMAT_BLOCKS.has(tagOf(at))) return tagOf(at);
  return "";
}
