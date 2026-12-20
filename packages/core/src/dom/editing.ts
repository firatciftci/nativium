import type { SNElement } from "#renderer";
import { profile } from "#profile";
import { dispatch, InputEvent, trust } from "#web/events";
import type { Point } from "./edit-tree.ts";
import type { Command } from "./formatting.ts";
import {
  blockOf,
  BLOCKS,
  collapse,
  collapseTo,
  editing,
  endOf,
  fillEmpty,
  fireInput,
  firstChildOf,
  hasContent,
  indexOf,
  insertAt,
  isText,
  lastChildOf,
  LEAVES,
  lift,
  nextSiblingOf,
  page,
  parentNodeOf,
  previousSiblingOf,
  selected,
  selectedTexts,
  selectTexts,
  styledBy,
  tagOf,
} from "./edit-tree.ts";
import {
  cssColor,
  FORMATTING,
  hasTyping,
  isValidValue,
  moveTyping,
  typingPoint,
} from "./formatting.ts";

function leavesOf(host: Element): Array<ChildNode> {
  const found: Array<ChildNode> = [];
  const visit = (node: Node): void => {
    for (const child of node.childNodes) {
      if (isText(child)) {
        if (child.data !== "") found.push(child);
      } else if (LEAVES.has(tagOf(child))) found.push(child);
      else visit(child);
    }
  };
  visit(host);
  return found;
}

function leafBefore(host: Element, caret: Range): ChildNode | null {
  let found: ChildNode | null = null;
  for (const leaf of leavesOf(host)) {
    const parent = parentNodeOf(leaf);
    if (parent == null) continue;
    if (caret.comparePoint(parent, indexOf(leaf) + 1) <= 0) found = leaf;
  }
  return found;
}

function leafAfter(host: Element, caret: Range): ChildNode | null {
  for (const leaf of leavesOf(host)) {
    const parent = parentNodeOf(leaf);
    if (parent != null && caret.comparePoint(parent, indexOf(leaf)) >= 0)
      return leaf;
  }
  return null;
}

function runFrom(start: ChildNode | null): Array<ChildNode> {
  const run: Array<ChildNode> = [];
  for (
    let at = start;
    at != null && !BLOCKS.has(tagOf(at));
    at = nextSiblingOf(at)
  )
    run.push(at);
  return run;
}

function hostChildOf(node: Node, host: Element): ChildNode {
  let at: Node = node;
  for (
    let parent = parentNodeOf(at);
    parent != null && parent !== host;
    parent = parentNodeOf(at)
  )
    at = parent;
  return at as ChildNode;
}

function mergeBlocks(
  first: Element,
  second: Element,
  join: Node,
  host: Element,
): void {
  const moved =
    second === host ? runFrom(hostChildOf(join, host)) : [...second.childNodes];
  if (first === host) {
    second.replaceWith(...moved);
    return;
  }
  const last = lastChildOf(first);
  if (tagOf(last) === "br" && moved.some((node) => hasContent(node)))
    last?.remove();
  first.append(...moved);
  if (second !== host) second.remove();
}

export function deleteRange(range: Range, host: Element): Point {
  const startBlock = blockOf(range.startContainer, host);
  const endBlock = blockOf(range.endContainer, host);
  const point = { node: range.startContainer, offset: range.startOffset };
  range.deleteContents();
  if (startBlock !== endBlock && endBlock.isConnected) {
    const join = firstChildOf(endBlock) ?? endBlock;
    mergeBlocks(startBlock, endBlock, join, host);
  }
  return point;
}

function caretAfterDelete(range: Range, host: Element): Point {
  return range.collapsed
    ? { node: range.startContainer, offset: range.startOffset }
    : deleteRange(range, host);
}

export function didDeleteBackward(range: Range, host: Element): boolean {
  if (!range.collapsed) {
    collapseTo(deleteRange(range, host));
    return true;
  }
  const { startContainer: container, startOffset: offset } = range;
  if (isText(container) && offset > 0) {
    const size =
      (container.data.codePointAt(offset - 2) ?? 0) > 0xff_ff ? 2 : 1;
    container.deleteData(offset - size, size);
    collapse(container, offset - size);
    return true;
  }
  const leaf = leafBefore(host, range);
  if (leaf == null) return false;
  const here = blockOf(container, host);
  const there = blockOf(leaf, host);
  if (here !== there) {
    const join = isText(container)
      ? container
      : (container.childNodes[offset] ?? container);
    mergeBlocks(there, here, join, host);
    collapse(...endOf(leaf));
    return true;
  }
  if (isText(leaf)) {
    const size =
      (leaf.data.codePointAt(leaf.data.length - 2) ?? 0) > 0xff_ff ? 2 : 1;
    leaf.deleteData(leaf.data.length - size, size);
    collapse(leaf, leaf.data.length);
    return true;
  }
  const parent = parentNodeOf(leaf);
  const at = indexOf(leaf);
  leaf.remove();
  if (parent != null) collapse(parent, at);
  return true;
}

export function didDeleteForward(range: Range, host: Element): boolean {
  if (!range.collapsed) {
    collapseTo(deleteRange(range, host));
    return true;
  }
  const { startContainer: container, startOffset: offset } = range;
  if (isText(container) && offset < container.data.length) {
    const code = container.data.codePointAt(offset) ?? 0;
    container.deleteData(offset, code > 0xff_ff ? 2 : 1);
    collapse(container, offset);
    return true;
  }
  const leaf = leafAfter(host, range);
  if (leaf == null) return false;
  const here = blockOf(container, host);
  const there = blockOf(leaf, host);
  if (here !== there) {
    mergeBlocks(here, there, leaf, host);
    collapse(container, offset);
    return true;
  }
  if (isText(leaf)) {
    const code = leaf.data.codePointAt(0) ?? 0;
    leaf.deleteData(0, code > 0xff_ff ? 2 : 1);
    collapse(container, offset);
    return true;
  }
  leaf.remove();
  collapse(container, offset);
  return true;
}

function placeholderOf(node: Node, host: Element): ChildNode | null {
  const block = blockOf(node, host);
  const leaves = leavesOf(block === host ? host : block);
  const [only] = leaves;
  return leaves.length === 1 && tagOf(only) === "br" ? (only ?? null) : null;
}

function isEdge(text: Text, host: Element, isForward: boolean): boolean {
  for (let at: Node = text; at !== host;) {
    const sibling = isForward ? nextSiblingOf(at) : previousSiblingOf(at);
    if (sibling != null)
      return tagOf(sibling) === "br" || BLOCKS.has(tagOf(sibling));
    const parent = parentNodeOf(at);
    if (parent == null || BLOCKS.has(tagOf(parent))) return true;
    at = parent;
  }
  return true;
}

function isSpace(character: string | undefined): boolean {
  return character === " " || character === "\u{A0}";
}

function balanceRun(
  characters: Array<string>,
  start: number,
  end: number,
  isLast: boolean,
): void {
  for (let index = end - 1; index >= start; index--)
    characters[index] =
      ((end - 1 - index) % 2 === 0) === isLast ? "\u{A0}" : " ";
}

function rebalance(text: Text, from: number, to: number, host: Element): void {
  const characters = text.data.split("");
  let start = from;
  while (start > 0 && isSpace(characters[start - 1])) start--;
  let end = to;
  while (end < characters.length && isSpace(characters[end])) end++;
  for (let at = start; at < end; at++) {
    if (!isSpace(characters[at])) continue;
    let last = at;
    while (last < end && isSpace(characters[last])) last++;
    const isLast = last === characters.length && isEdge(text, host, true);
    balanceRun(characters, at, last, isLast);
    at = last;
  }
  if (start === 0 && characters[0] === " " && isEdge(text, host, false))
    characters[0] = "\u{A0}";
  const next = characters.join("");
  if (next !== text.data) text.replaceData(0, text.length, next);
}

export function insertText(range: Range, host: Element, value: string): void {
  const point = typingPoint(caretAfterDelete(range, host), host);
  placeholderOf(point.node, host)?.remove();
  const { node, offset } = point;
  let target: Text;
  let at: number;
  if (isText(node)) {
    target = node;
    at = offset;
  } else {
    const before = node.childNodes[offset - 1] ?? null;
    if (isText(before)) {
      target = before;
      at = before.data.length;
    } else {
      target = page().createTextNode("");
      insertAt(point, target);
      at = 0;
    }
  }
  target.insertData(at, value);
  rebalance(target, at, at + value.length, host);
  collapse(target, at + value.length);
}

function breakLine(range: Range, host: Element): void {
  const point = caretAfterDelete(range, host);
  const br = page().createElement("br");
  insertAt(point, br);
  const block = blockOf(br, host);
  const next = leafAfterNode(br, host);
  if (next == null || blockOf(next, host) !== block) {
    const extra = page().createElement("br");
    br.after(extra);
    const parent = parentNodeOf(extra);
    if (parent != null) collapse(parent, indexOf(extra));
    return;
  }
  if (isText(next)) collapse(next, 0);
  else {
    const parent = parentNodeOf(next);
    if (parent != null) collapse(parent, indexOf(next));
  }
}

function leafAfterNode(node: Node, host: Element): Node | null {
  const leaves = leavesOf(host);
  for (const leaf of leaves)
    if ((node.compareDocumentPosition(leaf) & 4) !== 0) return leaf;
  return null;
}

function startOf(block: Node): Point {
  let at = block;
  for (
    let child = firstChildOf(at);
    child != null && !LEAVES.has(tagOf(child));
    child = firstChildOf(at)
  )
    at = child;
  return { node: at, offset: 0 };
}

function splitParagraph(range: Range, host: Element): void {
  const point = caretAfterDelete(range, host);
  const block = blockOf(point.node, host);
  if (block !== host) {
    const after = page().createRange();
    after.setStart(point.node, point.offset);
    after.setEnd(block, block.childNodes.length);
    const moved = after.extractContents();
    const next = block.cloneNode(false) as Element;
    next.append(hasContent(moved) ? moved : page().createElement("br"));
    block.after(next);
    fillEmpty(block, host);
    collapseTo(startOf(next));
    return;
  }
  const child =
    point.node === host
      ? (host.childNodes[point.offset] ?? host.childNodes[point.offset - 1])
      : hostChildOf(point.node, host);
  const div = page().createElement("div");
  if (child == null) {
    div.append(page().createElement("br"));
    host.append(div);
    collapseTo(startOf(div));
    return;
  }
  const run = runFrom(firstOfRun(child));
  const first = run[0];
  const last = run.at(-1);
  if (first == null || last == null) return;
  const before = page().createRange();
  before.setStartBefore(first);
  before.setEnd(point.node, point.offset);
  if (!hasContent(before.cloneContents())) {
    div.append(page().createElement("br"));
    first.before(div);
    collapseTo(point);
    return;
  }
  const after = page().createRange();
  after.setStart(point.node, point.offset);
  after.setEndAfter(last);
  const moved = after.extractContents();
  div.append(hasContent(moved) ? moved : page().createElement("br"));
  const kept = run.findLast((node) => node.isConnected);
  if (kept == null) host.append(div);
  else kept.after(div);
  collapseTo(startOf(div));
}

function firstOfRun(node: ChildNode): ChildNode {
  let at = node;
  for (
    let previous = previousSiblingOf(at);
    previous != null && !BLOCKS.has(tagOf(previous));
    previous = previousSiblingOf(at)
  )
    at = previous;
  return at;
}

function carryingTyping(
  edit: (range: Range, host: Element) => void,
): (range: Range, host: Element) => void {
  return (range, host) => {
    const isCarried = hasTyping({
      node: range.startContainer,
      offset: range.startOffset,
    });
    edit(range, host);
    if (isCarried) moveTyping();
  };
}

export const insertLineBreak = carryingTyping(breakLine);
export const insertParagraph = carryingTyping(splitParagraph);

function caretAtEnd(node: Node, host: Element): Point {
  if (isText(node)) return { node, offset: node.data.length };
  let inner: Node = node;
  for (
    let child = lastChildOf(inner);
    child != null;
    child = lastChildOf(inner)
  )
    inner = child;
  if (isText(inner)) return { node: inner, offset: inner.data.length };
  return { node: parentNodeOf(node) ?? host, offset: indexOf(node) + 1 };
}

const MERGEABLE = new Set(["p", "div"]);

function flattened(nodes: Array<ChildNode>): Array<ChildNode> {
  const result: Array<ChildNode> = [];
  for (const [index, node] of nodes.entries()) {
    const isEdge = index === 0 || index === nodes.length - 1;
    if (!isEdge || !MERGEABLE.has(tagOf(node))) {
      result.push(node);
      continue;
    }
    result.push(...node.childNodes);
    if (index < nodes.length - 1) result.push(page().createElement("br"));
  }
  return result;
}

function splitWith(
  point: Point,
  block: Element,
  nodes: Array<ChildNode>,
): void {
  const after = page().createRange();
  after.setStart(point.node, point.offset);
  after.setEnd(block, block.childNodes.length);
  const moved = after.extractContents();
  const first = nodes[0];
  const last = nodes.at(-1);
  if (first == null || last == null) return;
  block.append(...first.childNodes);
  const next = block.cloneNode(false) as Element;
  const inserted = [...last.childNodes];
  next.append(...inserted, moved);
  block.after(...nodes.slice(1, -1), next);
  const end = inserted.at(-1);
  collapseTo(end == null ? startOf(next) : caretAtEnd(end, block));
}

function closeRun(end: Point): void {
  const { node, offset } = end;
  const start = isText(node) ? node : node.childNodes[offset - 1];
  if (start == null) return;
  let hasRest = isText(node) && offset < node.data.length;
  for (let at = nextSiblingOf(start); at != null; at = nextSiblingOf(at)) {
    if (tagOf(at) === "br" || BLOCKS.has(tagOf(at))) return;
    hasRest ||= hasContent(at);
  }
  if (hasRest) parentNodeOf(start)?.append(page().createElement("br"));
}

function insertFragment(
  point: Point,
  host: Element,
  nodes: Array<ChildNode>,
): Point | null {
  const first = nodes[0];
  const last = nodes.at(-1);
  if (first == null || last == null) return null;
  const marker = page().createTextNode("");
  insertAt(point, marker);
  marker.replaceWith(...nodes);
  let end = caretAtEnd(last, host);
  const next = nextSiblingOf(last);
  if (isText(last) && isText(next)) {
    last.appendData(next.data);
    next.remove();
  }
  const previous = previousSiblingOf(first);
  if (isText(first) && isText(previous)) {
    const shift = previous.data.length;
    previous.appendData(first.data);
    first.remove();
    if (end.node === first)
      end = { node: previous, offset: shift + end.offset };
  }
  return end;
}

function insertHTML(range: Range, host: Element, value: string): void {
  const point = caretAfterDelete(range, host);
  const template = page().createElement("template");
  template.innerHTML = value;
  const nodes = [...template.content.childNodes];
  const block = blockOf(point.node, host);
  const isSplit =
    block !== host &&
    nodes.length > 1 &&
    MERGEABLE.has(tagOf(nodes[0])) &&
    MERGEABLE.has(tagOf(nodes.at(-1)));
  if (isSplit) {
    splitWith(point, block, nodes);
    return;
  }
  const isSingle = nodes.length === 1 && MERGEABLE.has(tagOf(nodes[0]));
  const end = insertFragment(point, host, flattened(nodes));
  if (end == null) return;
  if (isSingle && block === host) closeRun(end);
  collapseTo(end);
}

function insertElement(range: Range, host: Element, element: Element): void {
  const point = caretAfterDelete(range, host);
  insertAt(point, element);
  const parent = parentNodeOf(element);
  if (parent != null) collapse(parent, indexOf(element) + 1);
}

function canTranspose(range: Range): boolean {
  const { startContainer: node, startOffset: offset } = range;
  return offset > 0 && range.collapsed && isText(node) && node.data.length >= 2;
}

function didTranspose(range: Range, host: Element): boolean {
  const { startContainer: node, startOffset: offset } = range;
  if (!canTranspose(range) || !isText(node)) return false;
  const at = Math.min(offset, node.data.length - 1);
  const pair = `${node.data[at] ?? ""}${node.data[at - 1] ?? ""}`;
  if (profile() !== "ios") {
    const before = new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      composed: true,
      inputType: "insertTranspose",
      data: pair,
    });
    trust(before);
    if (editing.target != null) dispatch(editing.target, before);
    if (before.defaultPrevented) return true;
  }
  node.replaceData(at - 1, 2, pair);
  collapse(node, at + 1);
  fireInput(host, "insertTranspose");
  return true;
}

function link(href: string): Element {
  const element = page().createElement("a");
  element.setAttribute("href", href);
  return element;
}

function didCreateLink(range: Range, host: Element, value: string): boolean {
  if (value === "") return false;
  if (range.collapsed) {
    const element = link(value);
    element.textContent = value;
    insertElement(range, host, element);
    const text = firstChildOf(element);
    if (text != null) selected().setBaseAndExtent(text, 0, text, value.length);
  } else {
    const texts = selectedTexts(range, host);
    for (const text of texts) {
      if (styledBy(text, ["a"], host) != null) continue;
      const element = link(value);
      text.replaceWith(element);
      element.append(text);
    }
    selectTexts(texts);
  }
  fireInput(host, "insertLink", value);
  return true;
}

function didUnlink(range: Range, host: Element): boolean {
  if (range.collapsed) return false;
  const texts = selectedTexts(range, host);
  for (const text of texts) {
    const element = styledBy(text, ["a"], host);
    if (element != null) lift(text, element);
  }
  selectTexts(texts);
  fireInput(host, "");
  return true;
}

function edited(
  edit: (range: Range, host: Element, value: string) => void,
  inputType: string,
  data: (value: string) => string | null = () => null,
): (range: Range, host: Element, value: string) => boolean {
  return (range, host, value) => {
    edit(range, host, value);
    fireInput(host, inputType, data(value));
    return true;
  };
}

function deleted(
  didDelete: (range: Range, host: Element) => boolean,
  inputType: string,
): (range: Range, host: Element) => boolean {
  return (range, host) => {
    if (didDelete(range, host)) fireInput(host, inputType);
    return true;
  };
}

const COMMANDS = new Map<string, Command>([
  ["inserttext", edited(insertText, "insertText", (value) => value)],
  ["delete", deleted(didDeleteBackward, "deleteContentBackward")],
  ["forwarddelete", deleted(didDeleteForward, "deleteContentForward")],
  ["insertlinebreak", edited(insertLineBreak, "insertLineBreak")],
  ["insertparagraph", edited(insertParagraph, "insertParagraph")],
  ["inserthtml", edited(insertHTML, "")],
  [
    "inserthorizontalrule",
    edited((range, host) => {
      insertElement(range, host, page().createElement("hr"));
    }, ""),
  ],
  [
    "insertimage",
    (range, host, value) => {
      if (value === "") return false;
      const image = page().createElement("img");
      image.setAttribute("src", value);
      insertElement(range, host, image);
      fireInput(host, "");
      return true;
    },
  ],
  ["createlink", didCreateLink],
  ["unlink", didUnlink],
  ["transpose", didTranspose],
  [
    "selectall",
    (_range, host) => {
      selected().selectAllChildren(host);
      return true;
    },
  ],
  [
    "unselect",
    () => {
      selected().removeAllRanges();
      return true;
    },
  ],
]);

for (const [command, run] of FORMATTING) COMMANDS.set(command, run);

const SAFARI_INPUT = new Map<string, string>([
  ["inserttext", "insertText"],
  ["inserthtml", "insertText"],
  ["delete", "deleteContentBackward"],
  ["forwarddelete", "deleteContentForward"],
  ["insertparagraph", "insertParagraph"],
  ["insertlinebreak", "insertLineBreak"],
  ["bold", "formatBold"],
  ["italic", "formatItalic"],
  ["underline", "formatUnderline"],
  ["strikethrough", "formatStrikeThrough"],
  ["subscript", "formatSubscript"],
  ["superscript", "formatSuperscript"],
  ["forecolor", "formatFontColor"],
  ["insertorderedlist", "insertOrderedList"],
  ["insertunorderedlist", "insertUnorderedList"],
  ["indent", "formatIndent"],
  ["outdent", "formatOutdent"],
  ["createlink", "insertLink"],
  ["transpose", "insertText"],
  ["insertimage", "insertText"],
  ["inserthorizontalrule", "insertText"],
]);
const SAFARI_DATA = new Set(["inserttext", "createlink"]);

function safariInput(
  command: string,
  value: string,
): { inputType: string; data: string | null } {
  const data = SAFARI_DATA.has(command) ? value : null;
  return {
    inputType: SAFARI_INPUT.get(command) ?? "",
    data: command === "forecolor" ? cssColor(value) : data,
  };
}

function hasContentToward(
  range: Range,
  host: Element,
  isBackward: boolean,
): boolean {
  const span = page().createRange();
  span.selectNodeContents(host);
  if (isBackward) span.setEnd(range.startContainer, range.startOffset);
  else span.setStart(range.endContainer, range.endOffset);
  return hasContent(span.cloneContents());
}

function isEffective(
  command: string,
  range: Range,
  host: Element,
  value: string,
): boolean {
  switch (command) {
    case "unselect": {
      return false;
    }
    case "transpose": {
      return canTranspose(range);
    }
    case "removeformat":
    case "unlink": {
      return !range.collapsed;
    }
    case "delete":
    case "forwarddelete": {
      return (
        !range.collapsed || hasContentToward(range, host, command === "delete")
      );
    }
    default: {
      return command !== "fontsize" || isValidValue(command, value);
    }
  }
}

export function editContent(
  target: SNElement,
  command: string,
  value: string,
  didCopy: () => boolean,
): boolean | null {
  const host = page().activeElement;
  const selection = page().getSelection();
  if (host == null || selection == null || selection.rangeCount === 0)
    return null;
  const range = selection.getRangeAt(0).cloneRange();
  if (!host.contains(range.commonAncestorContainer)) return null;
  editing.target = target;
  if (command === "cut") {
    if (range.collapsed) return true;
    didCopy();
    collapseTo(deleteRange(range, host));
    fireInput(host, "deleteByCut");
    return true;
  }
  const run = COMMANDS.get(command);
  if (run == null) return null;
  if (profile() !== "ios" || !isEffective(command, range, host, value))
    return run(range, host, value);
  const input = safariInput(command, value);
  const before = new InputEvent("beforeinput", {
    bubbles: true,
    cancelable: true,
    composed: true,
    ...input,
  });
  trust(before);
  dispatch(target, before);
  if (before.defaultPrevented) return true;
  editing.input = input;
  try {
    return run(range, host, value);
  } finally {
    editing.input = null;
  }
}
