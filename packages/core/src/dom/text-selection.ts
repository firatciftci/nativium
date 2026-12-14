import type { Profile } from "#profile";
import type { HandleDrag, SelectionView } from "#web/editor.native";
import { profile } from "#profile";
import {
  activeElement,
  caretPoint,
  computedOf,
  document,
  documentSelection,
  editControl,
  flush,
  highlightPieces,
  highlightStyle,
  isTextControl,
  letterPoint,
  nodesOf,
  nodeTree,
  onLayout,
  ownerOf,
  slots,
  SNDocument,
  SNElement,
  SNText,
  suppressClick,
  textHooks,
  wordBreaks,
} from "#renderer";
import {
  ClipboardEvent,
  DataTransfer,
  textEntries,
  writeClipboard,
} from "#web/clipboard";
import Editor from "#web/editor.native";
import { Event, MouseEvent } from "#web/events";
import type { Selection, TreeNode } from "./selection.ts";
import { clipboardHtml, clipboardText } from "./clipboard-html.ts";
import { isContentEditable } from "./document-members.ts";
import { editContent } from "./editing.ts";
import {
  didEditorKey,
  editorCaret,
  editorFocused,
  installEditor,
  syncEditor,
} from "./editor.ts";
import { didRedo, didUndo, recordEdit } from "./history.ts";
import { modifySelection } from "./modify.ts";
import {
  Range,
  selectByUser,
  selectedRange,
  selectionHooks,
} from "./selection.ts";

type Point = [TreeNode, number];
type Handle = "start" | "end";
type Strategy = {
  state: "cleared" | "expanding" | "shrinking";
  isWord: boolean;
  offset: number;
  diff: [number, number];
};
type Drag = { handle: Handle; dx: number; dy: number; strategy: Strategy };
type Block = {
  pieces: Array<[SNText | null, string]>;
  starts: Array<number>;
  text: string;
};
type Piece = {
  x: number;
  y: number;
  width: number;
  height: number;
  background: string | null;
  color: string;
  fragment: number;
  left: number;
  top: number;
  baseline: number;
  text: string;
};

const TYPING = new Set([
  "inserttext",
  "delete",
  "forwarddelete",
  "insertparagraph",
  "insertlinebreak",
]);
const UNRECORDED = new Set(["copy", "selectall", "unselect"]);
const DELETIONS = new Map<string, "backward" | "forward">([
  ["delete", "backward"],
  ["forwarddelete", "forward"],
]);

function editingHostOf(element: SNElement): Element | null {
  let host: unknown = null;
  for (
    let at: SNElement | null = element;
    at != null && isContentEditable(at);
    at = at.parentElement
  )
    host = at;
  return host as Element | null;
}

const MENUS: Record<Profile, Array<string>> = {
  ios: ["copy", "lookUp", "translate", "share"],
  android: ["copy", "share", "selectAll"],
};

const SELECTION_COLORS = {
  light: { color: "rgb(0, 0, 0)", background: "rgba(51, 181, 229, 0.4)" },
  dark: { color: "rgb(59, 59, 59)", background: "rgba(85, 163, 255, 0.6)" },
};
const INACTIVE_COLORS = {
  light: { color: "rgb(50, 50, 50)", background: "rgb(200, 200, 200)" },
  dark: { color: "rgb(50, 50, 50)", background: "rgb(105, 105, 105)" },
};

const state: {
  focused: SNDocument | null;
  isActive: boolean;
  isMenuShown: boolean;
  isApplying: boolean;
  isPressing: boolean;
  isQueued: boolean;
  drag: Drag | null;
  shown: string;
} = {
  focused: null,
  isActive: false,
  isMenuShown: false,
  isApplying: false,
  isPressing: false,
  isQueued: false,
  drag: null,
  shown: "null",
};

function asTree(node: object): TreeNode {
  return node as TreeNode;
}

function elementOf(node: TreeNode): SNElement | null {
  const value: unknown = node;
  if (value instanceof SNElement) return value;
  const parent: unknown = nodeTree.parent(node);
  return parent instanceof SNElement ? parent : null;
}

function userSelect(element: SNElement | null): string {
  return element == null ? "none" : computedOf(element, "user-select");
}

function isControl(element: SNElement | null): boolean {
  for (
    let current = element;
    current != null;
    current = nodeTree.element(current)
  )
    if (isTextControl(current) || slots(current).tag === "select") return true;
  return false;
}

function wholeOf(element: SNElement | null): SNElement | null {
  let found: SNElement | null = null;
  for (
    let current = element;
    current != null;
    current = nodeTree.element(current)
  )
    if (computedOf(current, "user-select") === "all") found = current;
  return found;
}

function* textsIn(node: SNElement): Generator<SNText> {
  for (const child of nodesOf(node)) {
    if (child instanceof SNText) yield child;
    else if (child instanceof SNElement) yield* textsIn(child);
  }
}

function contentsRange(element: SNElement): Range {
  const range = new Range();
  const texts = [...textsIn(element)];
  const first = texts[0];
  const last = texts.at(-1);
  if (first == null || last == null) range.selectNodeContents(asTree(element));
  else {
    range.setStart(asTree(first), 0);
    range.setEnd(asTree(last), last.data.length);
  }
  return range;
}

function isBlock(element: SNElement): boolean {
  const display = computedOf(element, "display");
  return !display.startsWith("inline") && display !== "contents";
}

function blockOf(node: SNText): SNElement | null {
  for (
    let current = nodeTree.element(node);
    current != null;
    current = nodeTree.element(current)
  )
    if (isBlock(current)) return current;
  return null;
}

function collectRun(
  element: SNElement,
  pieces: Array<[SNText | null, string]>,
): void {
  for (const child of nodesOf(element)) {
    if (child instanceof SNText) {
      const isSkipped = userSelect(nodeTree.element(child)) === "none";
      pieces.push(isSkipped ? [null, "\n"] : [child, child.data]);
    } else if (child instanceof SNElement) {
      if (isBlock(child) || slots(child).tag === "br")
        pieces.push([null, "\n"]);
      else collectRun(child, pieces);
    }
  }
}

function locate(
  pieces: Array<[SNText | null, string]>,
  starts: Array<number>,
  position: number,
  isEnd: boolean,
): Point | null {
  for (const [index, [piece, data]] of pieces.entries()) {
    const from = starts[index] ?? 0;
    const isInside = isEnd
      ? position > from && position <= from + data.length
      : position >= from && position < from + data.length;
    if (piece != null && isInside) return [asTree(piece), position - from];
  }
  return null;
}

function blockText(node: SNText): Block | null {
  const block = blockOf(node);
  if (block == null) return null;
  const pieces: Array<[SNText | null, string]> = [];
  collectRun(block, pieces);
  const starts: Array<number> = [];
  let text = "";
  for (const [, data] of pieces) {
    starts.push(text.length);
    text += data;
  }
  return { pieces, starts, text };
}

function offsetIn(block: Block, node: SNText, offset: number): number | null {
  for (const [index, [piece]] of block.pieces.entries())
    if (Object.is(piece, node)) return (block.starts[index] ?? 0) + offset;
  return null;
}

function wordAround(node: SNText, offset: number): Range | null {
  const block = blockText(node);
  const at = block == null ? null : offsetIn(block, node, offset);
  if (block == null || at == null) return null;
  const breaks = wordBreaks(block.text);
  for (let index = 0; index + 1 < breaks.length; index++) {
    const start = breaks[index] ?? 0;
    const end = breaks[index + 1] ?? 0;
    if (at < start || at >= end) continue;
    if (block.text.slice(start, end).trim() === "") return null;
    const first = locate(block.pieces, block.starts, start, false);
    const last = locate(block.pieces, block.starts, end, true);
    if (first == null || last == null) return null;
    const range = new Range();
    range.setStart(first[0], first[1]);
    range.setEnd(last[0], last[1]);
    return range;
  }
  return null;
}

function isLink(element: SNElement | null): boolean {
  for (
    let current = element;
    current != null;
    current = nodeTree.element(current)
  )
    if (
      (slots(current).tag === "a" || slots(current).tag === "area") &&
      current.hasAttribute("href")
    )
      return true;
  return false;
}

function canSelect(node: TreeNode): boolean {
  const target = node instanceof SNText ? node : elementOf(node);
  if (target == null) return false;
  return target.dispatchEvent(
    new Event("selectstart", { bubbles: true, cancelable: true }),
  );
}

function documents(): Array<SNDocument> {
  const found = selectionHooks.documents() as Array<SNDocument>;
  return found.length === 0 ? [document] : found;
}

function focusedDocument(): SNDocument {
  const { focused } = state;
  if (focused == null || !documents().includes(focused)) return document;
  return focused;
}

function shownSelection(): Selection {
  return documentSelection(focusedDocument());
}

function apply(
  range: Range | null,
  isActive: boolean,
  isBackward = false,
): void {
  state.isApplying = true;
  if (range == null) shownSelection().removeAllRanges();
  else {
    const node = range.startContainer;
    const owner = node instanceof SNDocument ? node : ownerOf(node);
    state.focused = owner;
    selectByUser(
      documentSelection(owner),
      range,
      profile() === "ios",
      isBackward,
    );
  }
  state.isApplying = false;
  state.isActive = isActive;
  state.isMenuShown = isActive;
  if (!state.isPressing) render();
}

function didSelectAt(x: number, y: number, hit: SNElement): boolean {
  const whole = wholeOf(hit);
  if (whole != null) {
    if (canSelect(asTree(whole))) apply(contentsRange(whole), true);
    return true;
  }
  const caret = caretPoint(x, y);
  if (caret == null || userSelect(elementOf(caret[0])) === "none") return false;
  if (!canSelect(caret[0])) return true;
  const value: unknown = caret[0];
  const word =
    letterPoint(x, y) == null || !(value instanceof SNText)
      ? null
      : wordAround(value, caret[1]);
  if (word != null) {
    apply(word, true);
    return true;
  }
  const range = new Range();
  range.setStart(caret[0], caret[1]);
  apply(range, false);
  return true;
}

function didLongPress(x: number, y: number, isClaimed: boolean): boolean {
  flush();
  if (isClaimed) {
    state.isMenuShown = false;
    render();
    return false;
  }
  const hit = document.elementFromPoint(x, y);
  if (hit == null || isControl(hit)) return false;
  state.isPressing = true;
  const isHandled = !isLink(hit) && didSelectAt(x, y, hit);
  suppressClick();
  const isShown = hit.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      button: 2,
    }),
  );
  state.isPressing = false;
  if (!isShown) state.isMenuShown = false;
  render();
  return isHandled;
}

function tapText(x: number, y: number): void {
  const hit = document.elementFromPoint(x, y);
  state.isActive = false;
  state.isMenuShown = false;
  if (hit == null || isControl(hit)) {
    render();
    return;
  }
  const whole = wholeOf(hit);
  if (whole != null) {
    if (canSelect(asTree(whole))) apply(contentsRange(whole), false);
    return;
  }
  const caret = caretPoint(x, y);
  if (caret == null || userSelect(elementOf(caret[0])) === "none") {
    render();
    return;
  }
  if (!canSelect(caret[0])) return;
  const range = new Range();
  range.setStart(caret[0], caret[1]);
  apply(range, false);
}

function current(shown = shownSelection()): Range | null {
  const range = selectedRange(shown);
  if (range == null) return null;
  const owner = elementOf(range.startContainer);
  if ((owner != null && isTextControl(owner)) || range.collapsed) return null;
  return range;
}

function highlightParts(
  range: Range,
): Array<{ part: Array<number>; element: SNElement }> {
  const root = elementOf(range.commonAncestorContainer);
  if (root == null) return [];
  const parts: Array<{ part: Array<number>; element: SNElement }> = [];
  for (const text of textsIn(root)) {
    const parent = nodeTree.element(text);
    if (
      parent == null ||
      !range.intersectsNode(asTree(text)) ||
      userSelect(parent) === "none"
    )
      continue;
    const start = Object.is(range.startContainer, text) ? range.startOffset : 0;
    const end = Object.is(range.endContainer, text)
      ? range.endOffset
      : text.data.length;
    if (end > start)
      parts.push({ part: [slots(text).nodeId, start, end], element: parent });
  }
  return parts;
}

function selectionColors(
  element: SNElement,
  isInactive: boolean,
): { color: string; background: string | null } {
  const style = highlightStyle(element);
  if (style?.isSet === true)
    return { color: style.color, background: style.background };
  if (isInactive)
    return style?.isDark === true
      ? INACTIVE_COLORS.dark
      : INACTIVE_COLORS.light;
  if (profile() === "ios")
    return { color: style?.color ?? "rgb(0, 0, 0)", background: null };
  const { color, background } =
    style?.isDark === true ? SELECTION_COLORS.dark : SELECTION_COLORS.light;
  return { color, background };
}

function platformMenu(): Array<string> {
  return MENUS[profile()];
}

function piecesOf(range: Range, isInactive: boolean): Array<Piece> {
  const parts = highlightParts(range);
  const found = highlightPieces(parts.map(({ part }) => part));
  const pieces: Array<Piece> = [];
  for (const [index, list] of found.entries()) {
    const element = parts[index]?.element;
    if (element == null) continue;
    const { color, background } = selectionColors(element, isInactive);
    for (const [
      x,
      y,
      width,
      height,
      fragment,
      left,
      top,
      baseline,
      text,
    ] of list)
      pieces.push({
        x,
        y,
        width,
        height,
        background,
        color,
        fragment,
        left,
        top,
        baseline,
        text,
      });
  }
  return pieces;
}

function inactivePieces(): Array<Piece> {
  const focused = focusedDocument();
  const pieces: Array<Piece> = [];
  for (const owner of documents()) {
    if (owner === focused) continue;
    const range = current(documentSelection(owner));
    if (range != null) pieces.push(...piecesOf(range, true));
  }
  return pieces;
}

function snapshot(): string {
  const range = current();
  const inactive = inactivePieces();
  if (range == null) {
    const caret = editorCaret();
    if (caret == null && inactive.length === 0) return "null";
    return JSON.stringify({
      pieces: inactive,
      handles: null,
      menu: null,
      text: "",
      ...(caret != null && { caret: [...caret.rect, caret.color] }),
    });
  }
  const pieces = piecesOf(range, false);
  const first = pieces[0];
  const last = pieces.at(-1);
  if (first == null || last == null)
    return inactive.length === 0
      ? "null"
      : JSON.stringify({
          pieces: inactive,
          handles: null,
          menu: null,
          text: "",
        });
  const isShown = state.isActive;
  return JSON.stringify({
    pieces: [...inactive, ...pieces],
    handles: isShown
      ? [
          [first.x, first.y, first.height],
          [last.x + last.width, last.y, last.height],
        ]
      : null,
    menu:
      isShown && state.isMenuShown && state.drag == null
        ? platformMenu()
        : null,
    text: isShown ? shownSelection().toString() : "",
  });
}

function viewOf(snapshot: string): SelectionView | null {
  if (snapshot === "null") return null;
  const { caret, ...view } = JSON.parse(snapshot) as Omit<
    SelectionView,
    "caret"
  > & { caret?: [number, number, number, number, string] };
  return {
    ...view,
    caret:
      caret == null
        ? null
        : { rect: caret.slice(0, 4) as Array<number>, color: caret[4] },
  };
}

function render(): void {
  state.isQueued = false;
  syncEditor();
  const next = snapshot();
  if (next === state.shown) return;
  state.shown = next;
  if (Editor.supported) Editor.showSelection(viewOf(next));
}

export function flushTextSelection(): void {
  if (state.isQueued) render();
}

function queueRender(): void {
  if (state.isQueued) return;
  state.isQueued = true;
  queueMicrotask(render);
}

function caretBox(point: Point): DOMRect | null {
  const range = new Range();
  range.setStart(point[0], point[1]);
  return range.getClientRects()[0] ?? null;
}

function location(point: Point): [number, number] | null {
  const box = caretBox(point);
  return box == null ? null : [box.left, box.bottom];
}

function order(first: Point, second: Point): number {
  const range = new Range();
  range.setStart(first[0], first[1]);
  return -range.comparePoint(second[0], second[1]);
}

function isSame(first: Point, second: Point): boolean {
  if (order(first, second) === 0) return true;
  const a: unknown = first[0];
  const b: unknown = second[0];
  if (!(a instanceof SNText) || !(b instanceof SNText)) return false;
  const block = blockText(a);
  if (block == null || !Object.is(blockOf(a), blockOf(b))) return false;
  return offsetIn(block, a, first[1]) === offsetIn(block, b, second[1]);
}

function isInOrder(first: Point, second: Point, expected: number): boolean {
  const found = order(first, second);
  if (expected === 0) return found === 0;
  return expected > 0 ? found > 0 : found < 0;
}

function wordBound(
  point: Point,
  isForward: boolean,
  isNextIfOnBound: boolean,
): Point {
  const value: unknown = point[0];
  if (!(value instanceof SNText)) return point;
  const block = blockText(value);
  const at = block == null ? null : offsetIn(block, value, point[1]);
  if (block == null || at == null) return point;
  const breaks = wordBreaks(block.text);
  const bound = isForward
    ? (breaks.find((found) => (isNextIfOnBound ? found > at : found >= at)) ??
      block.text.length)
    : (breaks.findLast((found) =>
        isNextIfOnBound ? found < at : found <= at,
      ) ?? 0);
  return (
    locate(block.pieces, block.starts, bound, isForward) ??
    locate(block.pieces, block.starts, bound, !isForward) ??
    point
  );
}

function positionAt(x: number, y: number): Point | null {
  const point = caretPoint(x, y);
  if (point == null || userSelect(elementOf(point[0])) === "none") return null;
  return point;
}

function isSameLine(first: Point, second: Point): boolean {
  const a = caretBox(first);
  const b = caretBox(second);
  return a != null && b != null && a.top < b.bottom && b.top < a.bottom;
}

function offsetExtent(
  strategy: Strategy,
  focusLocation: [number, number],
  extent: [number, number],
): [number, number] {
  if (strategy.offset === 0) return [extent[0], extent[1]];
  const dx =
    extent[0] - (focusLocation[0] + strategy.diff[0] - strategy.offset);
  if (strategy.offset > 0 && dx > 0)
    strategy.offset = Math.max(0, strategy.offset - dx);
  else if (strategy.offset < 0 && dx < 0)
    strategy.offset = Math.min(0, strategy.offset - dx);
  return [extent[0] + strategy.offset, extent[1]];
}

function changeGranularity(
  strategy: Strategy,
  anchor: Point,
  focus: Point,
  position: Point,
): { order: number; isShrunk: boolean } | null {
  const oldOrder = order(focus, anchor) > 0 ? 1 : -1;
  if (isSame(position, focus))
    return strategy.isWord ? { order: oldOrder, isShrunk: false } : null;
  const isExpanded = isInOrder(position, focus, oldOrder);
  const isSwitched = !isExpanded && !isInOrder(position, anchor, oldOrder);
  const newOrder = isSwitched ? -oldOrder : oldOrder;
  const bound = isSwitched
    ? wordBound(anchor, newOrder > 0, true)
    : wordBound(focus, oldOrder > 0, strategy.state === "shrinking");
  if (isSwitched) strategy.isWord = false;
  const isShrunk = !isSwitched && !isExpanded;
  if (!isShrunk && isInOrder(position, bound, newOrder)) strategy.isWord = true;
  else if (isShrunk) strategy.isWord = false;
  return { order: newOrder, isShrunk };
}

function wordExtent(
  strategy: Strategy,
  focus: Point,
  position: Point,
  points: { offset: [number, number]; extent: [number, number] },
  direction: number,
): Point | null {
  const before = wordBound(position, false, false);
  const after = wordBound(position, true, false);
  const left = location(before)?.[0];
  const right = location(after)?.[0];
  if (left == null || right == null) return null;
  const isBeforeMiddle = points.offset[0] < Math.trunc((left + right) / 2);
  const next = isBeforeMiddle ? before : after;
  const isAhead = direction > 0 ? !isBeforeMiddle : isBeforeMiddle;
  if (isAhead && !isSame(next, focus))
    strategy.offset = (isBeforeMiddle ? left : right) - points.extent[0];
  return next;
}

function directionExtent(
  strategy: Strategy,
  anchor: Point,
  focus: Point,
  extent: [number, number],
): Point | null {
  if (strategy.state === "cleared") strategy.state = "expanding";
  const focusLocation = location(focus);
  if (focusLocation == null) return null;
  let offset = offsetExtent(strategy, focusLocation, extent);
  let position = positionAt(offset[0], offset[1]);
  const isVertical =
    position != null && location(position)?.[1] !== focusLocation[1];
  if (isVertical) {
    strategy.offset = 0;
    strategy.isWord = false;
    offset = [extent[0], extent[1]];
    position = positionAt(extent[0], extent[1]);
  }
  if (position == null || isSame(position, anchor)) return null;
  if (isVertical && isSameLine(position, focus)) return position;
  const change = changeGranularity(strategy, anchor, focus, position);
  if (change == null) return null;
  const next = strategy.isWord
    ? wordExtent(strategy, focus, position, { offset, extent }, change.order)
    : position;
  if (next == null) return null;
  if (!isSame(next, focus))
    strategy.state = change.isShrunk ? "shrinking" : "expanding";
  const nextLocation = location(next) ?? extent;
  strategy.diff = [
    extent[0] + strategy.offset - nextLocation[0],
    extent[1] - nextLocation[1],
  ];
  return next;
}

function dragHandle(detail: HandleDrag): void {
  const range = current();
  if (range == null) return;
  const handle: Handle = detail.handle === "start" ? "start" : "end";
  const { x, y } = detail;
  if (detail.phase === "begin") {
    const moving: Point =
      handle === "start"
        ? [range.startContainer, range.startOffset]
        : [range.endContainer, range.endOffset];
    const box = caretBox(moving);
    state.drag = {
      handle,
      dx: box == null ? 0 : x - box.left,
      dy: box == null ? 0 : y - (box.top + box.height / 2),
      strategy: { state: "cleared", isWord: false, offset: 0, diff: [0, 0] },
    };
    render();
    return;
  }
  const drag = state.drag;
  if (drag == null) return;
  moveHandle(range, drag, x - drag.dx, y - drag.dy);
  if (detail.phase !== "end") return;
  state.drag = null;
  state.isMenuShown = true;
  render();
}

function moveHandle(range: Range, drag: Drag, x: number, y: number): void {
  const anchor: Point =
    drag.handle === "start"
      ? [range.endContainer, range.endOffset]
      : [range.startContainer, range.startOffset];
  const focus: Point =
    drag.handle === "start"
      ? [range.startContainer, range.startOffset]
      : [range.endContainer, range.endOffset];
  const point =
    profile() === "ios"
      ? positionAt(x, y)
      : directionExtent(drag.strategy, anchor, focus, [x, y]);
  if (point == null) return;
  const next = new Range();
  next.setStart(anchor[0], anchor[1]);
  if (next.comparePoint(point[0], point[1]) < 0) {
    next.setStart(point[0], point[1]);
    next.setEnd(anchor[0], anchor[1]);
    drag.handle = "start";
  } else {
    next.setEnd(point[0], point[1]);
    drag.handle = "end";
  }
  if (next.collapsed) return;
  apply(next, true, drag.handle === "start");
}

function didCopy(): boolean {
  const range = current();
  if (range == null) return false;
  const target = elementOf(range.startContainer);
  const data = new DataTransfer();
  const event = new ClipboardEvent("copy", {
    bubbles: true,
    cancelable: true,
    composed: true,
    clipboardData: data,
  });
  target?.dispatchEvent(event);
  const text = event.defaultPrevented
    ? data.getData("text/plain")
    : clipboardText(range);
  const html = event.defaultPrevented
    ? data.getData("text/html")
    : clipboardHtml(range);
  if (text !== "" || html !== "") writeClipboard(textEntries(text, html));
  return true;
}

function selectAllText(isActive: boolean): void {
  const range = new Range();
  range.selectNodeContents(asTree(document.body));
  apply(range, isActive);
}

function act(action: unknown): void {
  if (action === "copy") {
    didCopy();
    if (profile() === "ios") {
      state.isMenuShown = false;
      render();
    } else apply(null, false);
  } else if (action === "selectAll") selectAllText(true);
}

export function installTextSelection(): void {
  selectionHooks.modify = modifySelection;
  selectionHooks.changed = () => {
    if (!state.isApplying) {
      state.isActive = false;
      state.isMenuShown = false;
    }
    queueRender();
  };
  installEditor();
  textHooks.focused = (element) => {
    if (element != null) state.focused = ownerOf(element);
    editorFocused(element);
  };
  textHooks.key = didEditorKey;
  textHooks.tap = tapText;
  textHooks.command = (command, value) => {
    const active = activeElement();
    if (isTextControl(active))
      return editControl(active, command, value) ?? false;
    if (command === "undo") return didUndo();
    if (command === "redo") return didRedo();
    if (isContentEditable(active)) {
      const host = editingHostOf(active);
      const edit = (): boolean | null =>
        editContent(active, command, value, didCopy);
      const edited =
        host == null || UNRECORDED.has(command)
          ? edit()
          : recordEdit(
              host,
              TYPING.has(command) ? "typing" : "command",
              edit,
              DELETIONS.get(command),
            );
      if (edited != null) return edited;
    }
    if (command === "copy") return didCopy();
    if (command !== "selectall") return false;
    selectAllText(false);
    return true;
  };
  onLayout(queueRender);
  Editor.on("press", ({ x, y, claimed }) => didLongPress(x, y, claimed));
  Editor.on("drag", (detail) => {
    dragHandle(detail);
  });
  Editor.on("action", (action) => {
    act(action);
  });
  Editor.on("dismiss", () => {
    state.isMenuShown = false;
    render();
  });
}
