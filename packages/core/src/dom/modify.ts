import { profile } from "#profile";
import {
  activeElement,
  computedOf,
  flush,
  isTextControl,
  nodesOf,
  nodeTree,
  slots,
  SNElement,
  SNText,
  textQuery,
  wordBreaks,
} from "#renderer";
import type { Selection, TreeNode } from "./selection.ts";
import { isContentEditable } from "./document-members.ts";
import {
  controlSelection,
  isControlSelected,
  selectControl,
} from "./selection.ts";

type Point = [TreeNode, number];
type Kind = "text" | "atom" | "line" | "block";
type Line = { from: number; to: number; top: number; bottom: number };
type Flow = {
  text: string;
  kinds: Array<Kind>;
  before: Array<Point | null>;
  after: Array<Point | null>;
  sources: Array<[SNText | SNElement, number] | null>;
  isRtl: Array<boolean>;
  starts: Map<object, number>;
  ends: Map<object, number>;
  offsets: Map<SNText, Array<number>>;
  spaced: Set<number>;
  edges: Map<number, number>;
  root: SNElement;
};

type Granularity =
  | "character"
  | "word"
  | "sentence"
  | "line"
  | "paragraph"
  | "lineboundary"
  | "sentenceboundary"
  | "paragraphboundary"
  | "documentboundary";

const ATOMS = new Set([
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
const SPACE = /^[\t\n\f\r ]$/u;
const WORD_LIKE = /[\p{L}\p{N}]/u;
const SPACED = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6"]);

function asTree(node: object): TreeNode {
  return node as TreeNode;
}

function isBlock(element: SNElement): boolean {
  const display = computedOf(element, "display");
  return !display.startsWith("inline") && display !== "contents";
}

function isSpaced(element: SNElement, tag: string): boolean {
  if (!SPACED.has(tag)) return false;
  const margin = Number(computedOf(element, "margin-bottom").replace("px", ""));
  const size = Number(computedOf(element, "font-size").replace("px", ""));
  return margin * 2 >= size;
}

function editingHost(node: object): SNElement | null {
  let host: SNElement | null = null;
  for (
    let at: SNElement | null =
      node instanceof SNElement ? node : nodeTree.element(node);
    at != null && isContentEditable(at);
    at = nodeTree.element(at)
  )
    host = at;
  return host;
}

class FlowBuilder {
  private pending: [SNText, number] | null = null;
  private collapsed: Array<[Array<number>, number]> = [];
  private isLineStart = true;
  private isRtl = false;
  flow: Flow;

  constructor(root: SNElement) {
    this.flow = {
      text: "",
      kinds: [],
      before: [],
      after: [],
      sources: [],
      isRtl: [],
      starts: new Map(),
      ends: new Map(),
      offsets: new Map(),
      spaced: new Set(),
      edges: new Map(),
      root,
    };
  }

  private push(
    text: string,
    kind: Kind,
    before: Point | null,
    after: Point | null,
    source: [SNText | SNElement, number] | null,
  ): void {
    const { flow } = this;
    flow.text += text;
    flow.kinds.push(kind);
    flow.before.push(before);
    flow.after.push(after);
    flow.sources.push(source);
    flow.isRtl.push(this.isRtl);
  }

  private flushSpace(): void {
    const space = this.pending;
    this.pending = null;
    if (space == null) return;
    const [node, offset] = space;
    this.push(
      " ",
      "text",
      [asTree(node), offset],
      [asTree(node), offset + 1],
      [node, offset],
    );
    for (const [offsets, at] of this.collapsed)
      offsets[at] = this.flow.text.length;
    this.collapsed = [];
  }

  private mark(offsets: Array<number>): void {
    offsets.push(this.flow.text.length);
    if (this.pending != null)
      this.collapsed.push([offsets, offsets.length - 1]);
  }

  private separate(kind: "block"): void {
    this.pending = null;
    this.collapsed = [];
    this.isLineStart = true;
    const { edges, kinds, text } = this.flow;
    const last = kinds.at(-1);
    if (last == null) return;
    if (last === "block") {
      edges.set(text.length - 1, (edges.get(text.length - 1) ?? 1) + 1);
      return;
    }
    this.push("\n", kind, null, null, null);
  }

  private childPoints(node: SNText | SNElement): [Point, Point] {
    const parent = nodeTree.parent(node) as object;
    const index = nodeTree.children(parent).indexOf(node);
    return [
      [asTree(parent), index],
      [asTree(parent), index + 1],
    ];
  }

  private text(node: SNText, parent: SNElement): void {
    const data = node.data;
    const offsets: Array<number> = [];
    this.flow.offsets.set(node, offsets);
    if (computedOf(parent, "visibility") !== "visible") {
      for (let index = 0; index <= data.length; index++)
        offsets.push(this.flow.text.length);
      return;
    }
    const whitespace = computedOf(parent, "white-space");
    const isPreserved =
      whitespace === "break-spaces" || whitespace.startsWith("pre");
    const isLineKept = whitespace === "pre-line" || isPreserved;
    for (const [index, unit] of data.split("").entries()) {
      const at: Point = [asTree(node), index];
      const next: Point = [asTree(node), index + 1];
      if (unit === "\n" && isLineKept) {
        this.pending = null;
        this.collapsed = [];
        offsets.push(this.flow.text.length);
        this.push("\n", "line", at, next, [node, index]);
        this.isLineStart = true;
        continue;
      }
      if (!isPreserved && SPACE.test(unit)) {
        const isFirst = this.pending == null && !this.isLineStart;
        this.mark(offsets);
        if (isFirst) this.pending = [node, index];
        continue;
      }
      this.flushSpace();
      offsets.push(this.flow.text.length);
      this.push(unit, "text", at, next, [node, index]);
      this.isLineStart = false;
    }
    this.mark(offsets);
  }

  private element(
    node: SNElement,
    isSkipped: (host: SNElement) => boolean,
  ): void {
    const display = computedOf(node, "display");
    if (display === "none" || isSkipped(node)) return;
    const { tag } = slots(node);
    if (tag === "br") {
      this.pending = null;
      this.collapsed = [];
      const [before, after] = this.childPoints(node);
      this.push("\n", "line", before, after, [node, 0]);
      this.isLineStart = true;
      return;
    }
    if (ATOMS.has(tag)) {
      this.flushSpace();
      const [before, after] = this.childPoints(node);
      this.push("\u{FFFC}", "atom", before, after, [node, 0]);
      this.isLineStart = false;
      return;
    }
    const isRtl = this.isRtl;
    this.isRtl = computedOf(node, "direction") === "rtl";
    const isBlockLevel = isBlock(node);
    if (isBlockLevel) this.separate("block");
    for (const child of nodesOf(node)) this.walk(child, node, isSkipped);
    if (isBlockLevel) this.separate("block");
    if (isBlockLevel && isSpaced(node, tag))
      this.flow.spaced.add(this.flow.text.length - 1);
    this.isRtl = isRtl;
  }

  walk(
    node: object,
    parent: SNElement,
    isSkipped: (host: SNElement) => boolean,
  ): void {
    const { starts, ends } = this.flow;
    starts.set(node, this.flow.text.length);
    if (node instanceof SNText) this.text(node, parent);
    else if (node instanceof SNElement) this.element(node, isSkipped);
    ends.set(node, this.flow.text.length);
  }

  finish(): Flow {
    const { flow } = this;
    while (flow.kinds.at(-1) === "block") {
      flow.text = flow.text.slice(0, -1);
      flow.kinds.pop();
      flow.before.pop();
      flow.after.pop();
      flow.sources.pop();
      flow.isRtl.pop();
    }
    for (const [index, kind] of flow.kinds.entries()) {
      if (kind !== "block") continue;
      flow.before[index] = flow.after[index - 1] ?? null;
    }
    for (let index = flow.kinds.length - 1; index >= 0; index--) {
      if (flow.kinds[index] !== "block") continue;
      flow.after[index] = flow.before[index + 1] ?? null;
    }
    return flow;
  }
}

function buildFlow(root: SNElement, isEditable: boolean): Flow {
  const builder = new FlowBuilder(root);
  const isSkipped = (element: SNElement): boolean =>
    !isEditable &&
    element !== root &&
    isContentEditable(element) &&
    !isContentEditable(nodeTree.element(element) ?? root);
  for (const child of nodesOf(root)) builder.walk(child, root, isSkipped);
  return builder.finish();
}

function pointAt(flow: Flow, index: number): Point {
  const { kinds, before, after } = flow;
  const previous = kinds[index - 1];
  if (index > 0 && (previous === "text" || previous === "atom")) {
    const point = after[index - 1];
    if (point != null) return point;
  }
  const next = before[index];
  if (next != null) return next;
  const last = after[index - 1];
  if (last != null) return last;
  const root = asTree(flow.root);
  return [root, index === 0 ? 0 : nodeTree.children(flow.root).length];
}

function startOf(flow: Flow, node: object): number | null {
  for (let at: object | null = node; at != null; at = nodeTree.parent(at)) {
    const found = flow.starts.get(at);
    if (found != null) return found;
  }
  return null;
}

function indexOf(flow: Flow, [node, offset]: Point): number {
  if (node instanceof SNText) {
    const offsets = flow.offsets.get(node);
    if (offsets != null) return offsets[offset] ?? flow.text.length;
  }
  const children = nodeTree.children(node);
  const child = children[offset];
  if (child != null) {
    const found = startOf(flow, child);
    if (found != null) return found;
  }
  const end = flow.ends.get(node);
  if (end != null) return end;
  const found = startOf(flow, node);
  if (found != null) return found;
  const position = flow.root.compareDocumentPosition(node as never);
  return (position & 2) === 0 ? flow.text.length : 0;
}

function breaksOf(text: string, op: "graphemes" | "sentences"): Array<number> {
  return textQuery<Array<number>>({ op, text }) ?? [];
}

function nextGrapheme(flow: Flow, index: number): number {
  const breaks = breaksOf(flow.text, "graphemes");
  return breaks.find((at) => at > index) ?? flow.text.length;
}

function previousGrapheme(flow: Flow, index: number): number {
  const breaks = breaksOf(flow.text, "graphemes");
  return breaks.findLast((at) => at < index) ?? 0;
}

function isWordSegment(flow: Flow, start: number, end: number): boolean {
  return flow.text.slice(start, end).trim() !== "";
}

function isWordLike(flow: Flow, start: number, end: number): boolean {
  return WORD_LIKE.test(flow.text.slice(start, end));
}

function nextWord(flow: Flow, index: number, isWebKit: boolean): number {
  const breaks = wordBreaks(flow.text);
  for (let at = 1; at < breaks.length; at++) {
    const start = breaks[at - 1] ?? 0;
    const end = breaks[at] ?? 0;
    if (end <= index) continue;
    const isStop = isWebKit
      ? isWordLike(flow, start, end)
      : isBreak(flow.kinds[start]) || isWordSegment(flow, start, end);
    if (isStop) return end;
  }
  return flow.text.length;
}

function previousWord(flow: Flow, index: number, isWebKit: boolean): number {
  const breaks = wordBreaks(flow.text);
  for (let at = breaks.length - 2; at >= 0; at--) {
    const start = breaks[at] ?? 0;
    if (start >= index) continue;
    const end = breaks[at + 1] ?? 0;
    const isStop = isWebKit
      ? isWordLike(flow, start, end)
      : isBreak(flow.kinds[start]) || isWordSegment(flow, start, end);
    if (isStop) return start;
  }
  return 0;
}

function sentenceAround(flow: Flow, index: number): [number, number] {
  const from = paragraphStart(flow, index);
  const to = paragraphEnd(flow, index);
  const breaks = breaksOf(flow.text.slice(from, to), "sentences").map(
    (at) => at + from,
  );
  const start = breaks.findLast((at) => at <= index) ?? from;
  const end = breaks.find((at) => at > index) ?? to;
  return [start, end];
}

function nextSentence(flow: Flow, index: number): number {
  const end = sentenceAround(flow, index)[1];
  if (end === index && isBreak(flow.kinds[index])) return index + 1;
  return end;
}

function previousSentence(flow: Flow, index: number): number {
  const isParagraphStart = index > 0 && isBreak(flow.kinds[index - 1]);
  return sentenceAround(
    flow,
    Math.max(0, index - (isParagraphStart ? 2 : 1)),
  )[0];
}

function sentenceStart(flow: Flow, index: number): number {
  if (index === paragraphStart(flow, index)) return index;
  return sentenceAround(flow, index - 1)[0];
}

function sentenceBoundary(
  flow: Flow,
  index: number,
  isForward: boolean,
): number {
  if (profile() === "ios")
    return isForward
      ? webkitSentence(flow, index, true)
      : Math.max(
          paragraphStart(flow, index),
          webkitSentence(flow, index, false),
        );
  return isForward
    ? sentenceAround(flow, index)[1]
    : sentenceStart(flow, index);
}

function webkitSentence(flow: Flow, index: number, isForward: boolean): number {
  const positions: Array<number> = [];
  let text = "";
  for (const [at, unit] of flow.text.split("").entries()) {
    const isBlock = flow.kinds[at] === "block";
    const isDoubled =
      isBlock &&
      (isForward ? flow.spaced.has(at) : (flow.edges.get(at) ?? 1) > 2);
    positions.push(text.length + (isDoubled && isForward ? 1 : 0));
    text += isDoubled ? `${unit}\n` : unit;
  }
  positions.push(text.length);
  const from = positions[index] ?? text.length;
  const breaks = breaksOf(text, "sentences");
  const found = isForward
    ? (breaks.find((at) => at > from) ?? text.length)
    : (breaks.findLast((at) => at < from) ?? 0);
  const mapped = positions.findIndex((at) => at >= found);
  return mapped === -1 ? flow.text.length : mapped;
}

function isBreak(kind: Kind | undefined): boolean {
  return kind === "line" || kind === "block";
}

function paragraphEnd(flow: Flow, index: number): number {
  for (let at = index; at < flow.kinds.length; at++)
    if (isBreak(flow.kinds[at])) return at;
  return flow.text.length;
}

function paragraphStart(flow: Flow, index: number): number {
  for (let at = index - 1; at >= 0; at--)
    if (isBreak(flow.kinds[at])) return at + 1;
  return 0;
}

type Box = { x: number; y: number; width: number; height: number };

function boxesOf(flow: Flow): Array<Box | null> {
  const parts: Array<Array<number>> = [];
  const owners: Array<number> = [];
  for (const [index, source] of flow.sources.entries()) {
    if (source == null) continue;
    const [node, offset] = source;
    const id = slots(node).nodeId;
    parts.push(node instanceof SNText ? [id, offset, offset + 1] : [id]);
    owners.push(index);
  }
  const found = textQuery<Array<Array<number>>>({ op: "rects", parts }) ?? [];
  const boxes: Array<Box | null> = flow.kinds.map(() => null);
  for (const [at, index] of owners.entries()) {
    const [x, y, width, height] = found[at] ?? [];
    if (x == null || y == null || width == null || height == null) continue;
    boxes[index] = { x, y, width, height };
  }
  return boxes;
}

function linesOf(flow: Flow, boxes: Array<Box | null>): Array<Line> {
  const lines: Array<Line> = [];
  let current: Line | null = null;
  for (const [index, kind] of flow.kinds.entries()) {
    const box = boxes[index];
    const isNew =
      current == null ||
      (box != null &&
        box.height > 0 &&
        box.y >= current.bottom - 1 &&
        current.bottom > current.top);
    if (isNew) {
      current = {
        from: index,
        to: index,
        top: box?.y ?? 0,
        bottom: (box?.y ?? 0) + (box?.height ?? 0),
      };
      lines.push(current);
    }
    if (current == null) continue;
    current.to = index + 1;
    if (box != null && box.height > 0 && current.bottom <= current.top) {
      current.top = box.y;
      current.bottom = box.y + box.height;
    }
    if (isBreak(kind)) current = null;
  }
  return lines;
}

function lineEnd(flow: Flow, line: Line): number {
  let end = line.to;
  if (isBreak(flow.kinds[end - 1])) end--;
  while (end > line.from && end === line.to && flow.text[end - 1] === " ")
    end--;
  return end;
}

function lineAt(lines: Array<Line>, index: number): number {
  let found = 0;
  for (const [at, line] of lines.entries()) if (line.from <= index) found = at;
  return found;
}

const RTL = /[\u{590}-\u{8FF}\u{FB1D}-\u{FDFF}\u{FE70}-\u{FEFC}]/u;
const LTR = /[\p{L}\p{N}]/u;

function strongAt(
  flow: Flow,
  index: number,
  step: number,
  line: Line,
): boolean | null {
  for (let at = index; at >= line.from && at < line.to; at += step) {
    const unit = flow.text[at] ?? "";
    if (RTL.test(unit)) return true;
    if (LTR.test(unit)) return false;
  }
  return null;
}

function isRtlUnit(flow: Flow, line: Line, index: number): boolean {
  const unit = flow.text[index] ?? "";
  if (RTL.test(unit)) return true;
  if (LTR.test(unit)) return false;
  const before = strongAt(flow, index - 1, -1, line);
  const after = strongAt(flow, index + 1, 1, line);
  if (before != null && before === after) return before;
  return flow.isRtl[index] === true;
}

function trailingX(flow: Flow, line: Line, box: Box, index: number): number {
  return isRtlUnit(flow, line, index) ? box.x : box.x + box.width;
}

function caretX(
  flow: Flow,
  boxes: Array<Box | null>,
  line: Line,
  index: number,
): number {
  const box = boxes[index];
  const previous = index > line.from ? boxes[index - 1] : null;
  if (
    previous != null &&
    !isBreak(flow.kinds[index - 1]) &&
    isRtlUnit(flow, line, index - 1) === (flow.isRtl[index - 1] === true)
  )
    return trailingX(flow, line, previous, index - 1);
  if (box != null && index < line.to && !isBreak(flow.kinds[index]))
    return isRtlUnit(flow, line, index) ? box.x + box.width : box.x;
  if (previous != null) return trailingX(flow, line, previous, index - 1);
  for (let at = line.from; at < line.to; at++) {
    const first = boxes[at];
    if (first != null) return first.x;
  }
  return 0;
}

function atX(
  flow: Flow,
  boxes: Array<Box | null>,
  line: Line,
  x: number,
): number {
  let best = line.from;
  let distance = Infinity;
  for (let index = line.from; index <= lineEnd(flow, line); index++) {
    const gap = Math.abs(caretX(flow, boxes, line, index) - x);
    if (gap >= distance) continue;
    best = index;
    distance = gap;
  }
  return best;
}

type Geometry = { boxes: Array<Box | null>; lines: Array<Line> };

function isParagraphEnd(flow: Flow, line: Line | undefined): boolean {
  return line != null && isBreak(flow.kinds[line.to - 1]);
}

function paragraphLine(
  flow: Flow,
  lines: Array<Line>,
  at: number,
  isForward: boolean,
): number {
  let line = at;
  if (isForward) {
    while (line < lines.length && !isParagraphEnd(flow, lines[line])) line++;
    return line + 1;
  }
  while (line > 0 && !isParagraphEnd(flow, lines[line - 1])) line--;
  return line - 1;
}

function vertical(
  flow: Flow,
  geometry: Geometry,
  index: number,
  x: number,
  isForward: boolean,
  isParagraph: boolean,
): number {
  const { lines, boxes } = geometry;
  const at = lineAt(lines, index);
  const step = isForward ? 1 : -1;
  const line =
    lines[isParagraph ? paragraphLine(flow, lines, at, isForward) : at + step];
  if (line == null) return isForward ? flow.text.length : 0;
  return atX(flow, boxes, line, x);
}

const DIRECTIONS = new Set(["forward", "backward", "left", "right"]);
const GRANULARITIES = new Set<Granularity>([
  "character",
  "word",
  "sentence",
  "line",
  "paragraph",
  "lineboundary",
  "sentenceboundary",
  "paragraphboundary",
  "documentboundary",
]);
const remembered = new WeakMap<
  Selection,
  { stamp: Array<unknown>; x: number }
>();

function stampOf(
  selection: Selection,
  control: SNElement | null,
): Array<unknown> {
  const stamp: Array<unknown> = [
    selection.anchorNode,
    selection.anchorOffset,
    selection.focusNode,
    selection.focusOffset,
  ];
  if (control == null) return stamp;
  const { start, end, direction } = controlSelection(control);
  return [...stamp, control, start, end, direction];
}

function isSameStamp(first: Array<unknown>, second: Array<unknown>): boolean {
  return (
    first.length === second.length &&
    first.every((value, index) => value === second[index])
  );
}

function isGranularity(value: string): value is Granularity {
  return GRANULARITIES.has(value as Granularity);
}

type Move = {
  isExtend: boolean;
  isForward: boolean;
  granularity: Granularity;
  memory: number | null;
  isVisual: boolean;
};

function stepTarget(
  flow: Flow,
  focus: number,
  isForward: boolean,
  granularity: Granularity,
  isVisual: boolean,
): number | null {
  switch (granularity) {
    case "character": {
      return isForward
        ? nextGrapheme(flow, focus)
        : previousGrapheme(flow, focus);
    }
    case "word": {
      const isWebKit = profile() === "ios" && !isVisual;
      return isForward
        ? nextWord(flow, focus, isWebKit)
        : previousWord(flow, focus, isWebKit);
    }
    case "sentence": {
      if (profile() === "ios") return webkitSentence(flow, focus, isForward);
      return isForward
        ? nextSentence(flow, focus)
        : previousSentence(flow, focus);
    }
    default: {
      return null;
    }
  }
}

function boundaryTarget(
  flow: Flow,
  geometry: () => Geometry,
  from: number,
  isForward: boolean,
  granularity: Granularity,
): number {
  switch (granularity) {
    case "sentenceboundary": {
      return sentenceBoundary(flow, from, isForward);
    }
    case "paragraphboundary": {
      return isForward ? paragraphEnd(flow, from) : paragraphStart(flow, from);
    }
    case "documentboundary": {
      return isForward ? flow.text.length : 0;
    }
    default: {
      const { lines } = geometry();
      const line = lines[lineAt(lines, from)];
      if (line == null) return from;
      return isForward ? lineEnd(flow, line) : line.from;
    }
  }
}

function target(
  flow: Flow,
  geometry: () => Geometry,
  [anchor, focus]: [number, number],
  { isExtend, isForward, granularity, memory, isVisual }: Move,
): [number, number | null] {
  const start = Math.min(anchor, focus);
  const end = Math.max(anchor, focus);
  const edge = isForward ? end : start;
  const from = isExtend ? focus : edge;
  if (granularity === "character" && !isExtend && start !== end)
    return [from, null];
  const stepped = stepTarget(flow, focus, isForward, granularity, isVisual);
  if (stepped != null) return [stepped, null];
  if (granularity !== "line" && granularity !== "paragraph")
    return [boundaryTarget(flow, geometry, from, isForward, granularity), null];
  const found = geometry();
  const line = found.lines[lineAt(found.lines, from)];
  const x =
    memory ?? (line == null ? 0 : caretX(flow, found.boxes, line, from));
  return [
    vertical(flow, found, from, x, isForward, granularity === "paragraph"),
    x,
  ];
}

function controlFlow(value: string, root: SNElement): Flow {
  const flow: Flow = {
    text: value,
    kinds: [],
    before: [],
    after: [],
    sources: [],
    isRtl: [],
    starts: new Map(),
    ends: new Map(),
    offsets: new Map(),
    spaced: new Set(),
    edges: new Map(),
    root,
  };
  for (const unit of value) {
    for (let index = 0; index < unit.length; index++) {
      flow.kinds.push(unit === "\n" ? "line" : "text");
      flow.before.push(null);
      flow.after.push(null);
      flow.sources.push(null);
      flow.isRtl.push(false);
    }
  }
  return flow;
}

function controlGeometry(flow: Flow): Geometry {
  const boxes: Array<Box | null> = [];
  let row = 0;
  let column = 0;
  for (const kind of flow.kinds) {
    boxes.push(
      kind === "line"
        ? null
        : { x: column * 10, y: row * 10, width: 10, height: 10 },
    );
    column++;
    if (kind !== "line") {
      continue;
    }

    row++;
    column = 0;
  }
  return { boxes, lines: linesOf(flow, boxes) };
}

function modifyControl(control: SNElement, move: Move): number | null {
  const { start, end, direction } = controlSelection(control);
  const anchor = direction === "backward" ? end : start;
  const focus = direction === "backward" ? start : end;
  const flow = controlFlow(Reflect.get(control, "value"), control);
  const [index, x] = target(
    flow,
    () => controlGeometry(flow),
    [anchor, focus],
    move,
  );
  if (index !== anchor && move.isExtend)
    selectControl(
      control,
      Math.min(anchor, index),
      Math.max(anchor, index),
      index < anchor ? "backward" : "forward",
    );
  else selectControl(control, index, index, "none", { isUndirected: true });
  return x;
}

function shownPoint(
  flow: Flow,
  geometry: () => Geometry,
  index: number,
): Point {
  const isWrap =
    profile() === "ios" &&
    index > 1 &&
    flow.kinds[index - 1] === "text" &&
    flow.text[index - 1] === " " &&
    flow.kinds[index - 2] === "text" &&
    flow.kinds[index] === "text" &&
    lineAt(geometry().lines, index) !== lineAt(geometry().lines, index - 2);
  const last = flow.after[index - 2];
  const next = flow.before[index];
  if (!isWrap || last == null || next == null) return pointAt(flow, index);
  return last[0] === next[0] ? next : last;
}

function modifyDocument(
  selection: Selection,
  [anchorNode, focusNode]: [TreeNode, TreeNode],
  move: Move,
): number | null {
  const root = scopeOf(focusNode);
  if (root == null) return null;
  const flow = buildFlow(root, isContentEditable(root));
  const focus = indexOf(flow, [focusNode, selection.focusOffset]);
  const anchor = indexOf(flow, [anchorNode, selection.anchorOffset]);
  let found: Geometry | null = null;
  const geometry = (): Geometry => {
    if (found != null) return found;
    const boxes = boxesOf(flow);
    found = { boxes, lines: linesOf(flow, boxes) };
    return found;
  };
  let [index, x] = target(flow, geometry, [anchor, focus], move);
  let [node, offset] = shownPoint(flow, geometry, index);
  let isSame = node === focusNode && offset === selection.focusOffset;
  if (isSame && index !== focus && move.granularity === "character") {
    [index, x] = target(flow, geometry, [index, index], move);
    [node, offset] = shownPoint(flow, geometry, index);
    isSame = node === focusNode && offset === selection.focusOffset;
  }
  if (move.isExtend) {
    if (!isSame) selection.extend(node, offset);
  } else if (!isSame || !selection.isCollapsed)
    selection.collapse(node, offset);
  return x;
}

export function modifySelection(
  selection: Selection,
  alter: string,
  direction: string,
  granularity: string,
): void {
  const way = direction.toLowerCase();
  const unit = granularity.toLowerCase();
  const isExtend = alter.toLowerCase() === "extend";
  if (!isExtend && alter.toLowerCase() !== "move") return;
  if (!DIRECTIONS.has(way) || !isGranularity(unit)) return;
  const { anchorNode, focusNode } = selection;
  if (anchorNode == null || focusNode == null) return;
  flush();
  const isRtl = isRtlAt(focusNode);
  const isForward =
    way === "forward" ||
    (way === "right" && !isRtl) ||
    (way === "left" && isRtl);
  const active = activeElement();
  const control =
    isTextControl(active) && isControlSelected(selection, active)
      ? active
      : null;
  const kept = remembered.get(selection);
  const memory =
    kept != null && isSameStamp(kept.stamp, stampOf(selection, control))
      ? kept.x
      : null;
  const move: Move = {
    isExtend,
    isForward,
    granularity: unit,
    memory,
    isVisual: way === "left" || way === "right",
  };
  const x =
    control == null
      ? modifyDocument(selection, [anchorNode, focusNode], move)
      : modifyControl(control, move);
  if (x == null) remembered.delete(selection);
  else remembered.set(selection, { stamp: stampOf(selection, control), x });
}

function scopeOf(node: object): SNElement | null {
  const host = editingHost(node);
  if (host != null) return host;
  const owner = nodeTree.owner(node) ?? node;
  const html = nodeTree
    .children(owner)
    .find((child) => child instanceof SNElement);
  return html instanceof SNElement ? html : null;
}

function isRtlAt(node: object): boolean {
  const element = node instanceof SNElement ? node : nodeTree.element(node);
  return element != null && computedOf(element, "direction") === "rtl";
}
