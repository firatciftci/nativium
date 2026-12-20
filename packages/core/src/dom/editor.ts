import type { EditorTraits } from "#web/editor.native";
import { profile } from "#profile";
import {
  caretPoint,
  computedOf,
  isTextControl,
  SNElement,
  textHooks,
} from "#renderer";
import {
  ClipboardEvent,
  DataTransfer,
  pastedData,
  pastedEntries,
  textEntries,
  writeClipboard,
} from "#web/clipboard";
import Editor from "#web/editor.native";
import {
  CompositionEvent,
  dispatch,
  InputEvent,
  KeyboardEvent,
  trust,
} from "#web/events";
import type { EditKind } from "./history.ts";
import type { Range as TreeRange } from "./selection.ts";
import { clipboardHtml, clipboardText } from "./clipboard-html.ts";
import { isContentEditable } from "./document-members.ts";
import {
  firstChildOf,
  page,
  parentElementOf,
  previousSiblingOf,
} from "./edit-tree.ts";
import {
  deleteRange,
  didDeleteBackward,
  didDeleteForward,
  insertLineBreak,
  insertParagraph,
  insertText,
} from "./editing.ts";
import { canRedo, canUndo, didRedo, didUndo, recordEdit } from "./history.ts";

type Segment = {
  kind: "text" | "break" | "object" | "block";
  start: number;
  node: Node;
  offsets: Array<number>;
  isAfter?: boolean;
};
type Model = { host: Element; text: string; segments: Array<Segment> };
type Point = [Node, number];
type KeyInit = { key: string; keyCode: number; charCode?: number };

const REPLACED = new Set([
  "img",
  "input",
  "textarea",
  "select",
  "button",
  "video",
  "audio",
  "canvas",
  "iframe",
  "embed",
  "object",
  "svg",
  "meter",
  "progress",
]);
const OBJECT = "\u{FFFC}";
const IME_KEY: KeyInit = { key: "Unidentified", keyCode: 229 };
const PUNCTUATION_CODES: Record<string, number> = {
  ";": 186,
  ":": 186,
  "=": 187,
  "+": 187,
  ",": 188,
  "<": 188,
  "-": 189,
  _: 189,
  ".": 190,
  ">": 190,
  "/": 191,
  "?": 191,
  "`": 192,
  "~": 192,
  "[": 219,
  "{": 219,
  "\\": 220,
  "|": 220,
  "]": 221,
  "}": 221,
  "'": 222,
  '"': 222,
  " ": 32,
  ")": 48,
  "!": 49,
  "@": 50,
  "#": 51,
  $: 52,
  "%": 53,
  "^": 54,
  "&": 55,
  "*": 56,
  "(": 57,
};

const session: {
  host: Element | null;
  composition: Range | null;
  sent: string;
  isEditing: boolean;
} = { host: null, composition: null, sent: "", isEditing: false };

function isText(node: Node | null | undefined): node is Text {
  return node?.nodeType === 3;
}

function isElement(node: Node | null | undefined): node is Element {
  return node?.nodeType === 1;
}

function asNative(node: Node): SNElement | null {
  const value: unknown = node;
  return value instanceof SNElement ? value : null;
}

function indexOf(node: Node): number {
  let index = 0;
  for (let at = previousSiblingOf(node); at != null; at = previousSiblingOf(at))
    index++;
  return index;
}

function computed(element: Element, property: string): string {
  const native = asNative(element);
  return native == null ? "" : computedOf(native, property);
}

function isBlock(element: Element): boolean {
  const display = computed(element, "display");
  return (
    display !== "" &&
    !display.startsWith("inline") &&
    display !== "contents" &&
    display !== "ruby-text"
  );
}

function build(host: Element): Model {
  const segments: Array<Segment> = [];
  let text = "";
  let isSpaceEnd = false;
  let pending: Element | null = null;
  let isLeaving = false;
  const last = (): Segment | undefined => segments.at(-1);
  const dropSpace = (): void => {
    if (!isSpaceEnd) return;
    isSpaceEnd = false;
    text = text.slice(0, -1);
    const segment = last();
    segment?.offsets.pop();
    if (segment?.offsets.length === 0) segments.pop();
  };
  const push = (kind: Segment["kind"], node: Node, value: string): void => {
    segments.push({ kind, start: text.length, node, offsets: [] });
    text += value;
  };
  const breakBefore = (fallback: Element): void => {
    if (pending == null) return;
    const block = pending;
    pending = null;
    if (text === "" || text.endsWith("\n")) return;
    dropSpace();
    push("block", block === host ? fallback : block, "\n");
    const segment = last();
    if (segment != null) segment.isAfter = isLeaving;
  };
  const appendCharacter = (node: Text, at: number, value: string): void => {
    const segment = last();
    if (segment?.kind !== "text" || segment.node !== node)
      segments.push({ kind: "text", start: text.length, node, offsets: [] });
    const current = last();
    for (let unit = 0; unit < value.length; unit++)
      current?.offsets.push(at + unit);
    text += value;
  };
  const appendText = (node: Text): void => {
    const parent = parentElementOf(node);
    const isCollapsed =
      parent == null ||
      computed(parent, "white-space-collapse").startsWith("collapse") ||
      computed(parent, "white-space-collapse") === "";
    const { data } = node;
    for (let at = 0; at < data.length;) {
      const character = String.fromCodePoint(data.codePointAt(at) ?? 0);
      const next = at + character.length;
      if (isCollapsed && /[\t\n\r ]/.test(character)) {
        if (isSpaceEnd || text === "" || text.endsWith("\n")) {
          at = next;
          continue;
        }
        breakBefore(parent ?? host);
        appendCharacter(node, at, " ");
        isSpaceEnd = true;
        at = next;
        continue;
      }
      breakBefore(parent ?? host);
      appendCharacter(node, at, character === "\u{A0}" ? " " : character);
      isSpaceEnd = false;
      at = next;
    }
  };
  const dropPlaceholder = (from: number): void => {
    const segment = last();
    if (segment?.kind !== "break" || segments.length <= from) return;
    segments.pop();
    text = text.slice(0, -1);
  };
  const visit = (parent: Element): void => {
    for (const child of parent.childNodes) {
      if (isText(child)) appendText(child);
      if (!isElement(child) || computed(child, "display") === "none") continue;
      const tag = child.localName;
      if (tag === "br") {
        breakBefore(parent);
        dropSpace();
        push("break", child, "\n");
      } else if (REPLACED.has(tag)) {
        breakBefore(parent);
        isSpaceEnd = false;
        push("object", child, OBJECT);
      } else if (isBlock(child)) {
        pending = child;
        isLeaving = false;
        const from = segments.length;
        visit(child);
        dropPlaceholder(from);
        pending = child;
        isLeaving = true;
      } else visit(child);
    }
  };
  visit(host);
  dropPlaceholder(0);
  dropSpace();
  return { host, text, segments };
}

function lengthOf(segment: Segment): number {
  return segment.kind === "text" ? segment.offsets.length : 1;
}

function startOf(segment: Segment): Point {
  if (segment.kind === "text") return [segment.node, segment.offsets[0] ?? 0];
  if (segment.kind === "block") return [segment.node, 0];
  return [segment.node.parentNode ?? segment.node, indexOf(segment.node)];
}

function endOf(segment: Segment): Point {
  if (segment.kind === "text")
    return [segment.node, (segment.offsets.at(-1) ?? -1) + 1];
  if (segment.kind === "block") return [segment.node, 0];
  return [segment.node.parentNode ?? segment.node, indexOf(segment.node) + 1];
}

function boundaryAt(segments: Array<Segment>, index: number): Point | null {
  for (const segment of segments)
    if (segment.start === index && segment.kind !== "block")
      return startOf(segment);
  for (const segment of segments)
    if (segment.start + lengthOf(segment) === index && segment.kind !== "block")
      return endOf(segment);
  for (const segment of segments)
    if (segment.start + lengthOf(segment) === index) return endOf(segment);
  return null;
}

function pointAt(model: Model, index: number): Point {
  const { segments } = model;
  for (const segment of segments)
    if (
      segment.kind === "text" &&
      index >= segment.start &&
      index < segment.start + lengthOf(segment)
    )
      return [segment.node, segment.offsets[index - segment.start] ?? 0];
  const boundary = boundaryAt(segments, index);
  if (boundary != null) return boundary;
  const final = segments.at(-1);
  if (final != null && index >= model.text.length) return endOf(final);
  return [model.host, 0];
}

function compare(first: Point, second: Point): number {
  const range = page().createRange();
  range.setStart(first[0], first[1]);
  return -range.comparePoint(second[0], second[1]);
}

function textIndex(model: Model, node: Node, offset: number): number | null {
  for (const segment of model.segments) {
    if (segment.kind !== "text" || segment.node !== node) continue;
    const found = segment.offsets.findIndex((at) => at >= offset);
    if (found !== -1 || offset <= (segment.offsets[0] ?? 0))
      return segment.start + Math.max(0, found);
    if ((segment.offsets.at(-1) ?? 0) + 1 >= offset)
      return segment.start + lengthOf(segment);
  }
  return null;
}

function anchorsOf(segment: Segment): Array<[Point, number]> {
  if (segment.kind === "block") return [[startOf(segment), segment.start + 1]];
  return [
    [startOf(segment), segment.start],
    [endOf(segment), segment.start + lengthOf(segment)],
  ];
}

function indexAt(model: Model, [node, offset]: Point): number {
  const inText = isText(node) ? textIndex(model, node, offset) : null;
  if (inText != null) return inText;
  let found = 0;
  for (const segment of model.segments) {
    if (segment.isAfter === true) continue;
    for (const [point, index] of anchorsOf(segment))
      if (compare(point, [node, offset]) <= 0) found = index;
  }
  return found;
}

function selection(): Selection | null {
  return page().getSelection();
}

function currentRange(): Range | null {
  const found = selection();
  return found == null || found.rangeCount === 0 ? null : found.getRangeAt(0);
}

function editingHost(): Element | null {
  const active = page().activeElement;
  const native = active == null ? null : asNative(active);
  if (
    active == null ||
    native == null ||
    isTextControl(native) ||
    !isContentEditable(native)
  )
    return null;
  const range = currentRange();
  if (range != null && !active.contains(range.commonAncestorContainer))
    return null;
  return active;
}

function hostTarget(): SNElement | null {
  return session.host == null ? null : asNative(session.host);
}

function didFireInput(
  type: "beforeinput" | "input",
  inputType: string,
  data: string | null,
  options: { isComposing?: boolean; cancelable?: boolean } = {},
): boolean {
  const target = hostTarget();
  if (target == null) return true;
  const event = new InputEvent(type, {
    bubbles: true,
    composed: true,
    cancelable: type === "beforeinput" && (options.cancelable ?? true),
    inputType,
    data,
    isComposing: options.isComposing ?? false,
  });
  trust(event);
  dispatch(target, event);
  return !event.defaultPrevented;
}

function fireComposition(type: string, data: string): void {
  const target = hostTarget();
  if (target == null) return;
  const event = new CompositionEvent(type, {
    bubbles: true,
    composed: true,
    cancelable: true,
    data,
  });
  trust(event);
  dispatch(target, event);
}

function didFireKey(type: string, init: KeyInit, isShift = false): boolean {
  const target = hostTarget();
  if (target == null) return true;
  const event = new KeyboardEvent(type, {
    bubbles: true,
    composed: true,
    cancelable: true,
    key: init.key,
    code: init.key === "Unidentified" || init.key.length === 1 ? "" : init.key,
    keyCode: init.keyCode,
    charCode: init.charCode ?? 0,
    shiftKey: isShift,
  });
  trust(event);
  dispatch(target, event);
  return !event.defaultPrevented;
}

function keyFor(text: string): KeyInit | null {
  if ([...text].length !== 1) return null;
  const upper = text.toUpperCase();
  const code = upper.codePointAt(0) ?? 0;
  const keyCode =
    /[A-Z0-9]/.test(upper) && upper.length === 1
      ? code
      : (PUNCTUATION_CODES[text] ?? 0);
  return { key: text, keyCode };
}

function withKey(
  init: KeyInit | null,
  body: () => void,
  options: { isPress?: boolean; isShift?: boolean } = {},
): void {
  if (init == null) {
    body();
    return;
  }
  if (!didFireKey("keydown", init, options.isShift)) {
    didFireKey("keyup", init, options.isShift);
    return;
  }
  if (options.isPress === true && init.keyCode !== 229) {
    const charCode = init.key === "Enter" ? 13 : (init.key.codePointAt(0) ?? 0);
    if (
      !didFireKey(
        "keypress",
        { ...init, keyCode: charCode, charCode },
        options.isShift,
      )
    ) {
      didFireKey("keyup", init, options.isShift);
      return;
    }
  }
  body();
  didFireKey("keyup", init, options.isShift);
}

function edited<T>(body: (range: Range, host: Element) => T): T | null {
  const host = session.host;
  const range = currentRange();
  if (host == null || range == null) return null;
  return body(range.cloneRange(), host);
}

function insertPlain(text: string): void {
  if (!didFireInput("beforeinput", "insertText", text)) return;
  edited((range, host) => {
    insertText(range, host, text);
  });
  didFireInput("input", "insertText", text);
}

function didCopySelection(type: "copy" | "cut"): boolean {
  const range = currentRange();
  const start = range?.startContainer;
  const element =
    start == null ? null : isElement(start) ? start : parentElementOf(start);
  const target = element == null ? null : asNative(element);
  if (range == null || target == null) return false;
  const data = new DataTransfer();
  const event = new ClipboardEvent(type, {
    bubbles: true,
    cancelable: true,
    composed: true,
    clipboardData: data,
  });
  trust(event);
  dispatch(target, event);
  const tree: unknown = range;
  const text = event.defaultPrevented
    ? data.getData("text/plain")
    : clipboardText(tree as TreeRange);
  const html = event.defaultPrevented
    ? data.getData("text/html")
    : clipboardHtml(tree as TreeRange);
  if (text !== "" || html !== "") writeClipboard(textEntries(text, html));
  return !event.defaultPrevented;
}

function cutSelection(): void {
  if (
    !didCopySelection("cut") ||
    currentRange()?.collapsed !== false ||
    !didFireInput("beforeinput", "deleteByCut", null)
  )
    return;
  edited((range, host) => {
    const point = deleteRange(range, host);
    selection()?.collapse(point.node, point.offset);
  });
  didFireInput("input", "deleteByCut", null);
}

function pasteText(value: string): void {
  const target = hostTarget();
  if (target == null) return;
  const entries = pastedEntries(value);
  const event = new ClipboardEvent("paste", {
    bubbles: true,
    cancelable: true,
    composed: true,
    clipboardData: pastedData(entries),
  });
  trust(event);
  dispatch(target, event);
  const plain = entries.find((entry) => entry.type === "text/plain");
  if (
    plain == null ||
    event.defaultPrevented ||
    !didFireInput("beforeinput", "insertFromPaste", null)
  )
    return;
  const text = new TextDecoder().decode(plain.data);
  edited((range, host) => {
    insertText(range, host, text);
  });
  didFireInput("input", "insertFromPaste", null);
}

function paragraph(isLineBreak: boolean): void {
  const inputType = isLineBreak ? "insertLineBreak" : "insertParagraph";
  if (!didFireInput("beforeinput", inputType, null)) return;
  edited((range, host) => {
    if (isLineBreak) insertLineBreak(range, host);
    else insertParagraph(range, host);
  });
  didFireInput("input", inputType, null);
}

function enter(isShift: boolean): void {
  withKey(
    { key: "Enter", keyCode: 13 },
    () => {
      paragraph(isShift);
    },
    { isPress: true, isShift },
  );
}

function deleteBackward(): void {
  if (!didFireInput("beforeinput", "deleteContentBackward", null)) return;
  if (edited(didDeleteBackward) === true)
    didFireInput("input", "deleteContentBackward", null);
}

function deleteForward(): void {
  if (!didFireInput("beforeinput", "deleteContentForward", null)) return;
  if (edited(didDeleteForward) === true)
    didFireInput("input", "deleteContentForward", null);
}

function backspace(): void {
  withKey({ key: "Backspace", keyCode: 8 }, deleteBackward);
}

function forwardDelete(): void {
  withKey({ key: "Delete", keyCode: 46 }, deleteForward);
}

function compositionText(): string {
  return session.composition?.toString() ?? "";
}

function selectIndices(model: Model, start: number, end: number): void {
  const found = selection();
  if (found == null) return;
  const length = model.text.length;
  const from = pointAt(model, Math.max(0, Math.min(start, length)));
  const to = pointAt(model, Math.max(0, Math.min(end, length)));
  found.setBaseAndExtent(from[0], from[1], to[0], to[1]);
}

function replaceComposed(text: string): Range | null {
  const host = session.host;
  const found = selection();
  if (host == null || found == null) return null;
  const range = session.composition ?? currentRange();
  if (range == null) return null;
  found.setBaseAndExtent(
    range.startContainer,
    range.startOffset,
    range.endContainer,
    range.endOffset,
  );
  const target = found.getRangeAt(0).cloneRange();
  if (text === "") {
    if (!target.collapsed) deleteRange(target, host);
    return null;
  }
  insertText(target, host, text);
  const caret = currentRange();
  if (caret == null || !isText(caret.endContainer)) return null;
  const composed = page().createRange();
  composed.setStart(caret.endContainer, caret.endOffset - text.length);
  composed.setEnd(caret.endContainer, caret.endOffset);
  return composed;
}

function selectInComposition(start: number, end: number): void {
  const composed = session.composition;
  const found = selection();
  if (composed == null || found == null || !isText(composed.startContainer))
    return;
  const node = composed.startContainer;
  const base = composed.startOffset;
  const limit = composed.endOffset;
  found.setBaseAndExtent(
    node,
    Math.min(limit, base + Math.max(0, start)),
    node,
    Math.min(limit, base + Math.max(0, end)),
  );
}

function cancelComposition(): void {
  didFireInput("beforeinput", "deleteCompositionText", null, {
    isComposing: true,
    cancelable: false,
  });
  replaceComposed("");
  session.composition = null;
  didFireInput("input", "deleteCompositionText", null, { isComposing: true });
  fireComposition("compositionend", "");
}

function mark(text: string, start: number, end: number): void {
  const isAndroid = profile() === "android";
  if (!isAndroid && text === "") {
    if (session.composition != null) cancelComposition();
    return;
  }
  withKey(isAndroid ? IME_KEY : null, () => {
    if (session.composition == null) {
      if (text === "") return;
      fireComposition("compositionstart", currentRange()?.toString() ?? "");
    }
    fireComposition("compositionupdate", text);
    didFireInput("beforeinput", "insertCompositionText", text, {
      isComposing: true,
      cancelable: false,
    });
    const composed = replaceComposed(text);
    if (text === "") {
      session.composition = null;
      didFireInput("input", "insertCompositionText", null, {
        isComposing: true,
      });
      fireComposition("compositionend", "");
      return;
    }
    session.composition = composed;
    selectInComposition(start, end);
    didFireInput("input", "insertCompositionText", text, { isComposing: true });
  });
}

function commitComposition(text: string): void {
  if (profile() === "android") {
    withKey(IME_KEY, () => {
      fireComposition("compositionupdate", text);
      didFireInput("beforeinput", "insertCompositionText", text, {
        isComposing: true,
        cancelable: false,
      });
      replaceComposed(text);
      session.composition = null;
      didFireInput("input", "insertCompositionText", text, {
        isComposing: true,
      });
      fireComposition("compositionend", text);
    });
    return;
  }
  const previous = compositionText();
  didFireInput("beforeinput", "deleteCompositionText", null, {
    isComposing: true,
    cancelable: false,
  });
  replaceComposed("");
  session.composition = null;
  if (previous !== "")
    didFireInput("input", "deleteCompositionText", null, { isComposing: true });
  if (
    text !== "" &&
    didFireInput("beforeinput", "insertFromComposition", text, {
      isComposing: false,
    })
  ) {
    edited((range, host) => {
      insertText(range, host, text);
    });
    didFireInput("input", "insertFromComposition", text);
  }
  fireComposition("compositionend", text);
}

function unmark(): void {
  if (session.composition == null) return;
  const text = compositionText();
  if (profile() === "ios") {
    commitComposition(text);
    return;
  }
  session.composition = null;
  fireComposition("compositionend", text);
}

function insert(text: string): void {
  if (session.composition != null) {
    commitComposition(text);
    return;
  }
  if (text === "\n") {
    enter(false);
    return;
  }
  const parts = text.split("\n");
  for (const [index, part] of parts.entries()) {
    if (index > 0) enter(false);
    if (part === "") continue;
    const key = profile() === "android" ? IME_KEY : keyFor(part);
    withKey(
      key,
      () => {
        insertPlain(part);
      },
      { isPress: true },
    );
  }
}

function deleteSurrounding(before: number, after: number): void {
  const model = currentModel();
  const range = currentRange();
  if (model == null || range == null) return;
  const start = indexAt(model, [range.startContainer, range.startOffset]);
  const end = indexAt(model, [range.endContainer, range.endOffset]);
  withKey(IME_KEY, () => {
    for (const [from, to, inputType] of [
      [end, end + after, "deleteContentForward"],
      [start - before, start, "deleteContentBackward"],
    ] as const) {
      const first = Math.max(0, from);
      const last = Math.min(model.text.length, to);
      if (last <= first || !didFireInput("beforeinput", inputType, null))
        continue;
      const fresh = currentModel();
      const host = session.host;
      if (fresh == null || host == null) continue;
      const target = page().createRange();
      const [startNode, startOffset] = pointAt(fresh, first);
      const [endNode, endOffset] = pointAt(fresh, last);
      target.setStart(startNode, startOffset);
      target.setEnd(endNode, endOffset);
      const kept = currentRange()?.cloneRange() ?? null;
      const point = deleteRange(target, host);
      if (inputType === "deleteContentBackward")
        selection()?.collapse(point.node, point.offset);
      else if (kept != null)
        selection()?.setBaseAndExtent(
          kept.startContainer,
          kept.startOffset,
          kept.endContainer,
          kept.endOffset,
        );
      didFireInput("input", inputType, null);
    }
  });
}

function setRegion(start: number, end: number): void {
  const model = currentModel();
  if (model == null) return;
  if (start === end) {
    unmark();
    return;
  }
  const [startNode, startOffset] = pointAt(model, Math.min(start, end));
  const [endNode, endOffset] = pointAt(model, Math.max(start, end));
  const range = page().createRange();
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  if (session.composition == null)
    fireComposition("compositionstart", range.toString());
  session.composition = range;
}

function replace(start: number, end: number, text: string): void {
  const model = currentModel();
  if (model == null) return;
  selectIndices(model, start, end);
  if (!didFireInput("beforeinput", "insertReplacementText", null)) return;
  edited((range, host) => {
    insertText(range, host, text);
  });
  didFireInput("input", "insertReplacementText", null);
}

function currentModel(): Model | null {
  return session.host == null ? null : build(session.host);
}

export type EditorState = {
  text: string;
  start: number;
  end: number;
  composition: [number, number] | null;
};

export function editorState(): EditorState | null {
  const model = currentModel();
  const range = currentRange();
  if (model == null || range == null) return null;
  const found = selection();
  const anchor = indexAt(model, [range.startContainer, range.startOffset]);
  const focus = indexAt(model, [range.endContainer, range.endOffset]);
  const isBackward =
    found?.anchorNode === range.endContainer &&
    found.anchorOffset === range.endOffset &&
    !range.collapsed;
  const composed = session.composition;
  return {
    text: model.text,
    start: isBackward ? focus : anchor,
    end: isBackward ? anchor : focus,
    composition:
      composed == null
        ? null
        : [
            indexAt(model, [composed.startContainer, composed.startOffset]),
            indexAt(model, [composed.endContainer, composed.endOffset]),
          ],
  };
}

function rectsOf(
  model: Model,
  start: number,
  end: number,
): Array<Array<number>> {
  const range = page().createRange();
  const [startNode, startOffset] = pointAt(model, start);
  const [endNode, endOffset] = pointAt(model, end);
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  const out: Array<Array<number>> = [];
  for (const rect of range.getClientRects())
    if (start === end || rect.width > 0)
      out.push([rect.x, rect.y, rect.width, rect.height]);
  return out;
}

export function caretRect(node: Node, offset: number): Array<number> | null {
  const range = page().createRange();
  range.setStart(node, offset);
  const [rect] = range.getClientRects();
  if (rect != null) return [rect.x, rect.y, 0, rect.height];
  const after = node.childNodes[offset] ?? null;
  const before = node.childNodes[offset - 1] ?? null;
  const box = (target: ChildNode | null): DOMRect | null => {
    if (target == null) return null;
    if (isElement(target)) return target.getBoundingClientRect();
    const around = page().createRange();
    around.selectNodeContents(target);
    return around.getClientRects()[0] ?? null;
  };
  const next = box(after);
  if (next != null && next.height > 0) return [next.x, next.y, 0, next.height];
  const previous = box(before);
  if (previous != null && previous.height > 0)
    return [previous.right, previous.y, 0, previous.height];
  if (!isElement(node)) return null;
  const own = node.getBoundingClientRect();
  const style = asNative(node);
  const pixels = (property: string): number =>
    style == null
      ? NaN
      : Number(computedOf(style, property).replace(/px$/, ""));
  const padding = (side: string): number => pixels(`padding-${side}`) || 0;
  const border = (side: string): number => pixels(`border-${side}-width`) || 0;
  const lineHeight = pixels("line-height");
  const fontSize = pixels("font-size") || 16;
  return [
    own.x + padding("left") + border("left"),
    own.y + padding("top") + border("top"),
    0,
    Number.isFinite(lineHeight) ? lineHeight : Math.round(fontSize * 1.15),
  ];
}

export function editorCaret(): { rect: Array<number>; color: string } | null {
  const host = session.host;
  const found = selection();
  if (host == null || !found?.isCollapsed) return null;
  const node = found.focusNode;
  if (node == null || !host.contains(node)) return null;
  const rect = caretRect(node, found.focusOffset);
  const native = asNative(host);
  if (rect == null || native == null) return null;
  return { rect, color: computedOf(native, "caret-color") };
}

function traits(host: Element): EditorTraits {
  const inherited = (name: string): string | null => {
    for (let at: Element | null = host; at != null; at = parentElementOf(at)) {
      const value = at.getAttribute(name);
      if (value != null) return value.toLowerCase();
    }
    return null;
  };
  return {
    inputmode: host.getAttribute("inputmode")?.toLowerCase() ?? null,
    enterkeyhint: host.getAttribute("enterkeyhint")?.toLowerCase() ?? null,
    autocapitalize: inherited("autocapitalize"),
    autocorrect: inherited("autocorrect"),
    spellcheck: inherited("spellcheck"),
  };
}

function sendState(): void {
  if (session.host == null) return;
  const state = editorState();
  const json = JSON.stringify(state);
  if (json === session.sent) return;
  session.sent = json;
  if (state != null && Editor.supported) Editor.update(state);
}

export function syncEditor(): void {
  const next = editingHost();
  if (next !== session.host) {
    const previous = session.host;
    if (previous != null && session.composition != null) {
      const text = compositionText();
      session.composition = null;
      session.host = previous;
      fireComposition("compositionend", text);
    }
    session.host = next;
    session.sent = "";
    if (next == null) {
      if (Editor.supported) Editor.blur();
      return;
    }
    const state = editorState();
    session.sent = JSON.stringify(state);
    if (Editor.supported) Editor.focus(traits(next), state);
    return;
  }
  if (!session.isEditing) sendState();
}

const KEY_DELETIONS = new Map<string, "backward" | "forward">([
  ["Backspace", "backward"],
  ["Delete", "forward"],
]);

function platformHistory(inputType: string, isDone: () => boolean): void {
  if (didFireInput("beforeinput", inputType, null)) isDone();
}

function platformUndo(): void {
  platformHistory("historyUndo", didUndo);
}

function platformRedo(): void {
  platformHistory("historyRedo", didRedo);
}

function run(
  body: () => void,
  kind?: EditKind,
  deleted?: "backward" | "forward",
): EditorState | null {
  session.isEditing = true;
  try {
    syncEditor();
    const { host } = session;
    if (host != null && kind == null) body();
    else if (host != null && kind != null)
      recordEdit(host, kind, body, deleted);
  } finally {
    session.isEditing = false;
  }
  const state = editorState();
  session.sent = JSON.stringify(state);
  return state;
}

function firstPosition(element: Element): Point {
  let at: Node = element;
  for (
    let child = firstChildOf(at);
    child != null &&
    (isText(child) ||
      (isElement(child) &&
        !REPLACED.has(child.localName) &&
        child.localName !== "br"));
    child = firstChildOf(at)
  )
    at = child;
  return [at, 0];
}

const SHORTCUT_FORMATS: Record<string, [string, string]> = {
  b: ["bold", "formatBold"],
  i: ["italic", "formatItalic"],
  u: ["underline", "formatUnderline"],
};

function selectAll(): void {
  const host = session.host;
  if (host != null) selection()?.selectAllChildren(host);
}

function didEditorShortcut(key: string, isShift: boolean): boolean {
  const lower = key.toLowerCase();
  const format = SHORTCUT_FORMATS[lower];
  if (format != null) {
    run(() => {
      if (profile() === "ios" || didFireInput("beforeinput", format[1], null))
        textHooks.command(format[0], "");
    });
    return true;
  }
  switch (lower) {
    case "a": {
      run(selectAll);
      return true;
    }
    case "z": {
      run(isShift ? platformRedo : platformUndo);
      return true;
    }
    case "y": {
      run(platformRedo);
      return true;
    }
    default: {
      return false;
    }
  }
}

export function didEditorKey(
  key: string,
  isShift: boolean,
  isCommand: boolean,
): boolean {
  if (isCommand) return didEditorShortcut(key, isShift);
  switch (key) {
    case "Enter": {
      run(() => {
        paragraph(isShift);
      }, "typing");
      return true;
    }
    case "Backspace": {
      run(deleteBackward, "typing", "backward");
      return true;
    }
    case "Delete": {
      run(deleteForward, "typing", "forward");
      return true;
    }
    default: {
      if ([...key].length !== 1) return false;
      run(() => {
        insertPlain(key);
      }, "typing");
      return true;
    }
  }
}

export function editorFocused(focused: SNElement | null): void {
  const value: unknown = focused;
  const element = value as Element | null;
  if (element != null) {
    const native = focused;
    const found = selection();
    const range = currentRange();
    if (
      native != null &&
      found != null &&
      !isTextControl(native) &&
      isContentEditable(native) &&
      (range == null || !element.contains(range.commonAncestorContainer))
    )
      found.collapse(...firstPosition(element));
  }
  syncEditor();
}

export function installEditor(): void {
  Editor.on("sync", () => run(() => {}));
  Editor.on("insert", (text) =>
    run(
      () => {
        insert(text);
      },
      profile() === "android" || session.composition != null ? "ime" : "typing",
    ),
  );
  Editor.on("mark", ({ text, start, end }) =>
    run(() => {
      mark(text, start, end);
    }, "compose"),
  );
  Editor.on("unmark", () => run(unmark, "ime"));
  Editor.on("history", () => ({ undo: canUndo(), redo: canRedo() }));
  Editor.on("undo", () => run(platformUndo));
  Editor.on("copy", () =>
    run(() => {
      didCopySelection("copy");
    }),
  );
  Editor.on("cut", () => run(cutSelection, "command"));
  Editor.on("paste", (value) =>
    run(() => {
      pasteText(value);
    }, "command"),
  );
  Editor.on("redo", () => run(platformRedo));
  Editor.on("region", ({ start, end }) =>
    run(() => {
      setRegion(start, end);
    }),
  );
  Editor.on("key", ({ key, shift }) =>
    run(
      () => {
        switch (key) {
          case "Enter": {
            enter(shift);
            break;
          }
          case "Backspace": {
            backspace();
            break;
          }
          case "Delete": {
            forwardDelete();
            break;
          }
        }
      },
      "typing",
      KEY_DELETIONS.get(key),
    ),
  );
  Editor.on("surrounding", ({ before, after }) =>
    run(
      () => {
        deleteSurrounding(before, after);
      },
      "ime",
      "backward",
    ),
  );
  Editor.on("select", ({ start, end }) =>
    run(() => {
      const model = currentModel();
      if (model != null) selectIndices(model, start, end);
    }),
  );
  Editor.on("replace", ({ start, end, text }) =>
    run(() => {
      replace(start, end, text);
    }, "command"),
  );
  Editor.on("rects", ({ start, end }) => {
    const model = currentModel();
    return model == null ? [] : rectsOf(model, start, end);
  });
  Editor.on("caret", (offset) => {
    const model = currentModel();
    if (model == null) return null;
    const [node, at] = pointAt(model, offset);
    return caretRect(node, at);
  });
  Editor.on("closest", ({ x, y }) => {
    const model = currentModel();
    const point = caretPoint(x, y);
    if (model == null || point == null) return null;
    const value: unknown = point[0];
    return indexAt(model, [value as Node, point[1]]);
  });
}
