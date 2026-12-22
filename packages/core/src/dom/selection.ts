import type { DOMRectList } from "#web/geometry";
import { DOMException, Event, operations, readOn } from "#web/events";
import { DOMRect, rectList } from "#web/geometry";
import { idl, illegal, slotted } from "#web/idl";
import { trustedString } from "#web/trusted-types";
import {
  boundsOf,
  NodeRange,
  RANGE_TOKEN,
  setBounds,
  StaticRange,
} from "./abstract-range.ts";

const ELEMENT = 1;
const TEXT = 3;
const COMMENT = 8;
const DOCUMENT = 9;
const DOCUMENT_TYPE = 10;
const FRAGMENT = 11;

export type TreeNode = {
  nodeType: number;
  nodeName: string;
  parentNode: TreeNode | null;
  childNodes: ArrayLike<TreeNode> & Iterable<TreeNode>;
  textContent: string | null;
  ownerDocument: TreeDocument | null;
  cloneNode: (isDeep?: boolean) => TreeNode;
  insertBefore: (node: TreeNode, child: TreeNode | null) => TreeNode;
  removeChild: (child: TreeNode) => TreeNode;
  appendChild: (node: TreeNode) => TreeNode;
  dispatchEvent: (event: Event) => boolean;
  getBoundingClientRect?: () => DOMRect;
};
type TreeDocument = TreeNode & {
  createTextNode: (data: string) => TreeNode;
  createDocumentFragment: () => TreeNode;
};
type Point = [TreeNode, number];

const geometry: {
  rects: (parts: Array<Array<number>>, node: TreeNode) => Array<Array<number>>;
} = { rects: () => [] };

export function onRangeGeometry(
  rects: (parts: Array<Array<number>>, node: TreeNode) => Array<Array<number>>,
): void {
  geometry.rects = rects;
}

export const rangeHooks: { moved: () => void } = { moved: () => {} };

export const selectionHooks: {
  text: (range: Range) => string;
  changed: (selection: Selection) => void;
  nodeId: (node: object) => number | null;
  parent: (node: object) => object | null;
  children: (node: object) => Array<object>;
  type: (node: object) => number;
  fragment: (start: TreeNode, markup: string) => object;
  profile: () => "android" | "ios";
  modify: (
    selection: Selection,
    alter: string,
    direction: string,
    granularity: string,
  ) => void;
  documents: () => Array<object>;
} = {
  documents: () => [],
  profile: () => "android",
  modify: () => {},
  text: (range) => range.toString(),
  changed: () => {},
  nodeId: () => null,
  parent: (node) => (node as TreeNode).parentNode,
  children: (node) => [...(node as TreeNode).childNodes],
  fragment: () => {
    throw new Error("markup parsing needs the renderer");
  },
  type: (node) => (node as TreeNode).nodeType,
};

function parentOf(node: object): TreeNode | null {
  return selectionHooks.parent(node) as TreeNode | null;
}

export function childrenOf(node: TreeNode): Array<TreeNode> {
  return selectionHooks.children(node) as Array<TreeNode>;
}

function typeOf(node: TreeNode): number {
  return selectionHooks.type(node);
}

function nextOf(node: TreeNode): TreeNode | undefined {
  const parent = parentOf(node);
  return parent == null ? undefined : childrenOf(parent)[indexOf(node) + 1];
}

const context: { document: TreeDocument | null } = { document: null };
const liveRanges = new Set<WeakRef<Slot>>();

export function attachRangeDocument(document: object): void {
  context.document = document as TreeDocument;
}

function documentOf(node: TreeNode): TreeDocument {
  const owner =
    typeOf(node) === DOCUMENT ? node : readOn(node, "ownerDocument");
  const document = (owner as TreeDocument | null) ?? context.document;
  if (document == null) throw new Error("the document is not ready");
  return document;
}

function isCharacterData(node: TreeNode): boolean {
  return typeOf(node) === TEXT || typeOf(node) === COMMENT;
}

function nodeLength(node: TreeNode): number {
  if (typeOf(node) === DOCUMENT_TYPE) return 0;
  if (isCharacterData(node)) return (node.textContent ?? "").length;
  return childrenOf(node).length;
}

function childIndex(parent: TreeNode, node: object): number {
  let index = 0;
  for (const child of childrenOf(parent)) {
    if (child === node) return index;
    index += 1;
  }
  return -1;
}

function indexOf(node: TreeNode): number {
  const parent = parentOf(node);
  return parent == null ? 0 : childIndex(parent, node);
}

function rootOf(node: TreeNode): TreeNode {
  let current = node;
  for (
    let parent = parentOf(current);
    parent != null;
    parent = parentOf(parent)
  )
    current = parent;
  return current;
}

function hostOf(node: TreeNode): TreeNode | null {
  if (typeOf(node) !== FRAGMENT) return null;
  const host: unknown = Reflect.get(node, "host");
  return (host as TreeNode | undefined) ?? null;
}

function shadowIncludingRoot(node: TreeNode): TreeNode {
  let root = rootOf(node);
  for (let host = hostOf(root); host != null; host = hostOf(root))
    root = rootOf(host);
  return root;
}

function isInclusiveAncestor(ancestor: TreeNode, node: TreeNode): boolean {
  let current: TreeNode | null = node;
  while (current != null) {
    if (current === ancestor) return true;
    current = parentOf(current);
  }
  return false;
}

function chain(node: TreeNode): Array<TreeNode> {
  const out: Array<TreeNode> = [];
  let current: TreeNode | null = node;
  while (current != null) {
    out.push(current);
    current = parentOf(current);
  }
  return out.toReversed();
}

function isFollowing(nodeA: TreeNode, nodeB: TreeNode): boolean {
  const pathA = chain(nodeA);
  const pathB = chain(nodeB);
  let depth = 0;
  while (
    depth < pathA.length &&
    depth < pathB.length &&
    pathA[depth] === pathB[depth]
  )
    depth++;
  const branchA = pathA[depth];
  if (branchA == null) return false;
  const branchB = pathB[depth];
  if (branchB == null) return true;
  return indexOf(branchA) > indexOf(branchB);
}

function compare([nodeA, offsetA]: Point, [nodeB, offsetB]: Point): number {
  if (nodeA === nodeB) return Math.sign(offsetA - offsetB);
  if (isFollowing(nodeA, nodeB))
    return -compare([nodeB, offsetB], [nodeA, offsetA]);
  if (isInclusiveAncestor(nodeA, nodeB)) {
    let child = nodeB;
    for (
      let parent = parentOf(child);
      parent !== nodeA && parent != null;
      parent = parentOf(parent)
    )
      child = parent;
    if (indexOf(child) < offsetA) return 1;
  }
  return -1;
}

function check(method: string, node: TreeNode, offset: number): void {
  if (typeOf(node) === DOCUMENT_TYPE)
    throw new DOMException(
      `Failed to execute '${method}' on 'Range': The node provided is of type 'DocumentType'.`,
      "InvalidNodeTypeError",
    );
  if (offset > nodeLength(node))
    throw new DOMException(
      `Failed to execute '${method}' on 'Range': The offset ${offset} is larger than the node's length (${nodeLength(node)}).`,
      "IndexSizeError",
    );
}

function requiredParent(method: string, node: TreeNode): TreeNode {
  const parent = parentOf(node);
  if (parent == null)
    throw new DOMException(
      `Failed to execute '${method}' on 'Range': the given Node has no parent.`,
      "InvalidNodeTypeError",
    );
  return parent;
}

function* following(
  start: TreeNode,
  end: TreeNode | null,
): Generator<TreeNode> {
  let current: TreeNode | null = start;
  while (current != null && current !== end) {
    yield current;
    const first: TreeNode | undefined = childrenOf(current)[0];
    if (first != null) {
      current = first;
      continue;
    }
    while (current != null) {
      const parent: TreeNode | null = parentOf(current);
      const next: TreeNode | undefined = nextOf(current);
      if (next != null) {
        current = next;
        break;
      }
      current = parent;
    }
  }
}

function setData(node: TreeNode, data: string): void {
  Reflect.set(node, "data", data);
}

function removeData(node: TreeNode, offset: number, count: number): void {
  const replace: unknown = Reflect.get(node, "replaceData");
  if (typeof replace === "function")
    Reflect.apply(replace, node, [offset, count, ""]);
}

type Slot = {
  startContainer: TreeNode;
  startOffset: number;
  endContainer: TreeNode;
  endOffset: number;
};

function slotOf(range: object): Slot {
  if (!(range instanceof Range)) throw illegal();
  return boundsOf(range) as Slot;
}

function place(
  slot: Slot,
  side: "start" | "end",
  node: TreeNode,
  offset: number,
): void {
  if (side === "start") {
    slot.startContainer = node;
    slot.startOffset = offset;
  } else {
    slot.endContainer = node;
    slot.endOffset = offset;
  }
}

function isCollapsed(slot: Slot): boolean {
  return (
    slot.startContainer === slot.endContainer &&
    slot.startOffset === slot.endOffset
  );
}

function pastLastNode({ endContainer, endOffset }: Slot): TreeNode | null {
  if (!isCharacterData(endContainer)) {
    const child = childrenOf(endContainer)[endOffset];
    if (child != null) return child;
  }
  let current: TreeNode | null = endContainer;
  while (current != null) {
    const next: TreeNode | undefined = nextOf(current);
    if (next != null) return next;
    current = parentOf(current);
  }
  return null;
}

function firstNode(slot: Slot): TreeNode {
  const { startContainer, startOffset } = slot;
  if (isCharacterData(startContainer)) return startContainer;
  return (
    childrenOf(startContainer)[startOffset] ??
    pastLastNode(slot) ??
    startContainer
  );
}

function nodesOf(slot: Slot): Generator<TreeNode> {
  return following(firstNode(slot), pastLastNode(slot));
}

function isPartial(slot: Slot, node: TreeNode): boolean {
  return (
    isInclusiveAncestor(node, slot.startContainer) !==
    isInclusiveAncestor(node, slot.endContainer)
  );
}

function isContained(slot: Slot, node: TreeNode): boolean {
  const parent = parentOf(node);
  if (parent == null) return false;
  const index = indexOf(node);
  return (
    compare([parent, index], [slot.startContainer, slot.startOffset]) >= 0 &&
    compare([parent, index + 1], [slot.endContainer, slot.endOffset]) <= 0
  );
}

function isIntersecting(slot: Slot, node: TreeNode): boolean {
  if (rootOf(node) !== rootOf(slot.startContainer)) return false;
  const parent = parentOf(node);
  if (parent == null) return true;
  const index = indexOf(node);
  return (
    compare([parent, index], [slot.endContainer, slot.endOffset]) < 0 &&
    compare([parent, index + 1], [slot.startContainer, slot.startOffset]) > 0
  );
}

function collapseSlot(slot: Slot, isToStart: boolean): void {
  rangeHooks.moved();
  if (isToStart) {
    slot.endContainer = slot.startContainer;
    slot.endOffset = slot.startOffset;
  } else {
    slot.startContainer = slot.endContainer;
    slot.startOffset = slot.endOffset;
  }
}

function commonAncestor(slot: Slot): TreeNode {
  let container: TreeNode | null = slot.startContainer;
  while (
    container != null &&
    !isInclusiveAncestor(container, slot.endContainer)
  )
    container = parentOf(container);
  return container ?? slot.startContainer;
}

function clonePartial(slot: Slot, child: TreeNode): TreeNode {
  const { startContainer, startOffset, endContainer, endOffset } = slot;
  if (isCharacterData(child)) {
    const clone = child.cloneNode();
    const text = child.textContent ?? "";
    const from = child === startContainer ? startOffset : 0;
    const to = child === endContainer ? endOffset : text.length;
    setData(clone, text.slice(from, to));
    return clone;
  }
  if (!isPartial(slot, child)) return child.cloneNode(true);
  const clone = child.cloneNode(false);
  const isStartInside = isInclusiveAncestor(child, startContainer);
  const isEndInside = isInclusiveAncestor(child, endContainer);
  clone.appendChild(
    cloneContents({
      startContainer: isStartInside ? startContainer : child,
      startOffset: isStartInside ? startOffset : 0,
      endContainer: isEndInside ? endContainer : child,
      endOffset: isEndInside ? endOffset : nodeLength(child),
    }),
  );
  return clone;
}

function cloneContents(slot: Slot): TreeNode {
  const fragment = documentOf(slot.startContainer).createDocumentFragment();
  if (isCollapsed(slot)) return fragment;
  const { startContainer, startOffset, endContainer, endOffset } = slot;
  if (startContainer === endContainer && isCharacterData(startContainer)) {
    const clone = startContainer.cloneNode();
    setData(
      clone,
      (startContainer.textContent ?? "").slice(startOffset, endOffset),
    );
    fragment.appendChild(clone);
    return fragment;
  }
  const children = childrenOf(commonAncestor(slot));
  for (const child of children) {
    if (!isIntersecting(slot, child)) continue;
    fragment.appendChild(clonePartial(slot, child));
  }
  return fragment;
}

function extract(slot: Slot, isKept: boolean, method: string): TreeNode {
  return operations.during(`Failed to execute '${method}' on 'Range': `, () =>
    extractNow(slot, isKept, method),
  );
}

function extractNow(slot: Slot, isKept: boolean, method: string): TreeNode {
  const fragment = isKept
    ? cloneContents(slot)
    : documentOf(slot.startContainer).createDocumentFragment();
  if (isCollapsed(slot)) return fragment;
  const { startContainer, startOffset, endContainer, endOffset } = slot;
  if (startContainer === endContainer && isCharacterData(startContainer)) {
    removeData(startContainer, startOffset, endOffset - startOffset);
    collapseSlot(slot, true);
    return fragment;
  }
  let target: Point | null = null;
  if (!isInclusiveAncestor(startContainer, endContainer)) {
    let reference = startContainer;
    for (
      let parent = parentOf(reference);
      parent != null && !isInclusiveAncestor(parent, endContainer);
      parent = parentOf(parent)
    )
      reference = parent;
    target = [requiredParent(method, reference), indexOf(reference) + 1];
  }
  const contained = [...nodesOf(slot)].filter(
    (node) =>
      isContained(slot, node) &&
      !isContained(slot, requiredParent(method, node)),
  );
  if (isCharacterData(startContainer)) {
    removeData(
      startContainer,
      startOffset,
      nodeLength(startContainer) - startOffset,
    );
  }
  for (const node of contained) parentOf(node)?.removeChild(node);
  if (isCharacterData(endContainer)) {
    removeData(endContainer, 0, endOffset);
  }
  if (target != null) {
    slot.startContainer = target[0];
    slot.startOffset = Math.min(target[1], nodeLength(target[0]));
  }
  collapseSlot(slot, true);
  return fragment;
}

function selectedElements(slot: Slot, nodes: Array<TreeNode>): Set<TreeNode> {
  const selected = new Set<TreeNode>();
  for (const node of nodes) {
    if (typeOf(node) !== ELEMENT) continue;
    const parent = parentOf(node);
    if (
      (parent != null && selected.has(parent)) ||
      (!isInclusiveAncestor(node, slot.startContainer) &&
        !isInclusiveAncestor(node, slot.endContainer))
    )
      selected.add(node);
  }
  return selected;
}

function geometryParts(slot: Slot): Array<Array<number>> {
  const nodes = [...nodesOf(slot)];
  const selected = selectedElements(slot, nodes);
  const parts: Array<Array<number>> = [];
  for (const node of nodes) {
    const id = selectionHooks.nodeId(node);
    if (id == null) continue;
    const parent = parentOf(node);
    if (
      typeOf(node) === ELEMENT &&
      selected.has(node) &&
      (parent == null || !selected.has(parent))
    )
      parts.push([id]);
    else if (typeOf(node) === TEXT)
      parts.push([
        id,
        node === slot.startContainer ? slot.startOffset : 0,
        node === slot.endContainer ? slot.endOffset : nodeLength(node),
      ]);
  }
  return parts;
}

function setStart(slot: Slot, node: TreeNode, offset: number): void {
  check("setStart", node, offset);
  rangeHooks.moved();
  slot.startContainer = node;
  slot.startOffset = offset;
  if (
    rootOf(node) === rootOf(slot.endContainer) &&
    compare([node, offset], [slot.endContainer, slot.endOffset]) <= 0
  )
    return;
  slot.endContainer = node;
  slot.endOffset = offset;
}

function setEnd(slot: Slot, node: TreeNode, offset: number): void {
  check("setEnd", node, offset);
  rangeHooks.moved();
  slot.endContainer = node;
  slot.endOffset = offset;
  if (
    rootOf(node) === rootOf(slot.startContainer) &&
    compare([node, offset], [slot.startContainer, slot.startOffset]) >= 0
  )
    return;
  slot.startContainer = node;
  slot.startOffset = offset;
}

function selectNode(slot: Slot, node: TreeNode): void {
  const parent = requiredParent("selectNode", node);
  const index = indexOf(node);
  rangeHooks.moved();
  slot.startContainer = parent;
  slot.startOffset = index;
  slot.endContainer = parent;
  slot.endOffset = index + 1;
}

function insertNode(slot: Slot, node: TreeNode, method: string): void {
  operations.during(`Failed to execute '${method}' on 'Range': `, () => {
    insertAtStart(slot, node, method);
  });
}

function insertAtStart(slot: Slot, node: TreeNode, method: string): void {
  const { startContainer, startOffset } = slot;
  if (node === startContainer)
    throw new DOMException(
      `Failed to execute '${method}' on 'Range': Unable to insert a node into a Range starting from the node itself.`,
      "HierarchyRequestError",
    );
  if (
    typeOf(startContainer) === COMMENT ||
    isInclusiveAncestor(node, startContainer)
  )
    throw new DOMException(
      `Failed to execute '${method}' on 'Range': The new child element contains the parent.`,
      "HierarchyRequestError",
    );
  let parent: TreeNode;
  let reference: TreeNode | null;
  if (typeOf(startContainer) === TEXT) {
    parent = requiredParent(method, startContainer);
    reference = Reflect.apply(
      Reflect.get(startContainer, "splitText") as (offset: number) => TreeNode,
      startContainer,
      [startOffset],
    );
  } else {
    parent = startContainer;
    reference = childrenOf(startContainer)[startOffset] ?? null;
  }
  const wasCollapsed = isCollapsed(slot);
  const index =
    reference == null ? childrenOf(parent).length : indexOf(reference);
  const count = typeOf(node) === FRAGMENT ? childrenOf(node).length : 1;
  parent.insertBefore(node, reference);
  if (!wasCollapsed) return;
  slot.endContainer = parent;
  slot.endOffset = index + count;
}

function rangeText(slot: Slot): string {
  const { startContainer, startOffset, endContainer, endOffset } = slot;
  if (startContainer === endContainer && typeOf(startContainer) === TEXT)
    return (startContainer.textContent ?? "").slice(startOffset, endOffset);
  let out =
    typeOf(startContainer) === TEXT
      ? (startContainer.textContent ?? "").slice(startOffset)
      : "";
  for (const node of nodesOf(slot)) {
    if (node === startContainer || typeOf(node) !== TEXT) continue;
    if (node === endContainer) break;
    if (isContained(slot, node)) out += node.textContent ?? "";
  }
  if (typeOf(endContainer) === TEXT)
    out += (endContainer.textContent ?? "").slice(0, endOffset);
  return out;
}

function clientRects(slot: Slot): Array<DOMRect> {
  const parts = geometryParts(slot);
  const out: Array<DOMRect> = [];
  if (parts.length === 0) return out;
  for (const values of geometry.rects(parts, slot.startContainer))
    for (let index = 0; index + 3 < values.length; index += 4)
      out.push(
        new DOMRect(
          values[index] ?? 0,
          values[index + 1] ?? 0,
          values[index + 2] ?? 0,
          values[index + 3] ?? 0,
        ),
      );
  return out;
}

function boundingRect(slot: Slot): DOMRect {
  const [first, ...rest] = clientRects(slot);
  if (first == null) return new DOMRect();
  let { left, top, right, bottom } = first;
  for (const rect of rest) {
    left = Math.min(left, rect.left);
    top = Math.min(top, rect.top);
    right = Math.max(right, rect.right);
    bottom = Math.max(bottom, rect.bottom);
  }
  return new DOMRect(left, top, right - left, bottom - top);
}

const COMPARISONS = {
  START_TO_START: 0,
  START_TO_END: 1,
  END_TO_END: 2,
  END_TO_START: 3,
};

export class Range extends NodeRange<TreeNode> {
  declare static readonly START_TO_START: number;
  declare static readonly START_TO_END: number;
  declare static readonly END_TO_END: number;
  declare static readonly END_TO_START: number;
  declare readonly START_TO_START: number;
  declare readonly START_TO_END: number;
  declare readonly END_TO_END: number;
  declare readonly END_TO_START: number;

  constructor() {
    super(RANGE_TOKEN);
    const document = context.document;
    if (document == null) throw new Error("the document is not ready");
    const slot: Slot = {
      startContainer: document,
      startOffset: 0,
      endContainer: document,
      endOffset: 0,
    };
    setBounds(this, slot);
    liveRanges.add(new WeakRef(slot));
  }

  get commonAncestorContainer(): TreeNode {
    return commonAncestor(slotOf(this));
  }

  cloneContents(): TreeNode {
    return cloneContents(slotOf(this));
  }

  createContextualFragment(...args: [fragment?: unknown]): object {
    if (args.length === 0)
      throw new TypeError(
        "Failed to execute 'createContextualFragment' on 'Range': 1 argument required, but only 0 present.",
      );
    return selectionHooks.fragment(
      slotOf(this).startContainer,
      trustedString(
        "TrustedHTML",
        args[0],
        String(args[0]),
        "Range createContextualFragment",
        "Failed to execute 'createContextualFragment' on 'Range': ",
      ),
    );
  }

  cloneRange(): Range {
    const range = new Range();
    Object.assign(slotOf(range), slotOf(this));
    return range;
  }

  collapse(isToStart = false): void {
    collapseSlot(slotOf(this), isToStart);
  }

  compareBoundaryPoints(how: number, source: Range): number {
    if (![0, 1, 2, 3].includes(how))
      throw new DOMException(
        "Failed to execute 'compareBoundaryPoints' on 'Range': The comparison method provided must be one of 'START_TO_START', 'START_TO_END', 'END_TO_END', or 'END_TO_START'.",
        "NotSupportedError",
      );
    const slot = slotOf(this);
    const other = slotOf(source);
    if (rootOf(slot.startContainer) !== rootOf(other.startContainer))
      throw new DOMException(
        "Failed to execute 'compareBoundaryPoints' on 'Range': The source range is in a different document than this range.",
        "WrongDocumentError",
      );
    const ours: Point =
      how === 0 || how === 3
        ? [slot.startContainer, slot.startOffset]
        : [slot.endContainer, slot.endOffset];
    const theirs: Point =
      how === 0 || how === 1
        ? [other.startContainer, other.startOffset]
        : [other.endContainer, other.endOffset];
    return compare(ours, theirs);
  }

  comparePoint(node: TreeNode, offset: number): number {
    const slot = slotOf(this);
    if (rootOf(node) !== rootOf(slot.startContainer))
      throw new DOMException(
        "Failed to execute 'comparePoint' on 'Range': The node provided and the Range are not in the same tree.",
        "WrongDocumentError",
      );
    check("comparePoint", node, offset);
    if (compare([node, offset], [slot.startContainer, slot.startOffset]) < 0)
      return -1;
    if (compare([node, offset], [slot.endContainer, slot.endOffset]) > 0)
      return 1;
    return 0;
  }

  deleteContents(): void {
    extract(slotOf(this), false, "deleteContents");
  }

  detach(): void {}

  extractContents(): TreeNode {
    return extract(slotOf(this), true, "extractContents");
  }

  getBoundingClientRect(): DOMRect {
    return boundingRect(slotOf(this));
  }

  getClientRects(): DOMRectList {
    return rectList(clientRects(slotOf(this)));
  }

  insertNode(node: TreeNode): void {
    insertNode(slotOf(this), node, "insertNode");
  }

  intersectsNode(node: TreeNode): boolean {
    return isIntersecting(slotOf(this), node);
  }

  isPointInRange(node: TreeNode, offset: number): boolean {
    const slot = slotOf(this);
    if (rootOf(node) !== rootOf(slot.startContainer)) return false;
    check("isPointInRange", node, offset);
    return (
      compare([node, offset], [slot.startContainer, slot.startOffset]) >= 0 &&
      compare([node, offset], [slot.endContainer, slot.endOffset]) <= 0
    );
  }

  selectNode(node: TreeNode): void {
    selectNode(slotOf(this), node);
  }

  selectNodeContents(node: TreeNode): void {
    const slot = slotOf(this);
    check("selectNodeContents", node, 0);
    rangeHooks.moved();
    slot.startContainer = node;
    slot.startOffset = 0;
    slot.endContainer = node;
    slot.endOffset = nodeLength(node);
  }

  setEnd(node: TreeNode, offset: number): void {
    setEnd(slotOf(this), node, offset);
  }

  setEndAfter(node: TreeNode): void {
    setEnd(
      slotOf(this),
      requiredParent("setEndAfter", node),
      indexOf(node) + 1,
    );
  }

  setEndBefore(node: TreeNode): void {
    setEnd(slotOf(this), requiredParent("setEndBefore", node), indexOf(node));
  }

  setStart(node: TreeNode, offset: number): void {
    setStart(slotOf(this), node, offset);
  }

  setStartAfter(node: TreeNode): void {
    setStart(
      slotOf(this),
      requiredParent("setStartAfter", node),
      indexOf(node) + 1,
    );
  }

  setStartBefore(node: TreeNode): void {
    setStart(
      slotOf(this),
      requiredParent("setStartBefore", node),
      indexOf(node),
    );
  }

  surroundContents(parent: TreeNode): void {
    const slot = slotOf(this);
    for (const node of nodesOf(slot))
      if (typeOf(node) !== TEXT && isPartial(slot, node))
        throw new DOMException(
          "Failed to execute 'surroundContents' on 'Range': The Range has partially selected a non-Text node.",
          "InvalidStateError",
        );
    if (![ELEMENT, TEXT, COMMENT].includes(typeOf(parent)))
      throw new DOMException(
        `Failed to execute 'surroundContents' on 'Range': The node provided is of type '${parent.nodeName}'.`,
        "InvalidNodeTypeError",
      );
    const contents = extract(slot, true, "surroundContents");
    for (
      let first = childrenOf(parent)[0];
      first != null;
      first = childrenOf(parent)[0]
    )
      parent.removeChild(first);
    insertNode(slot, parent, "surroundContents");
    parent.appendChild(contents);
    selectNode(slot, parent);
  }

  override toString(): string {
    return rangeText(slotOf(this));
  }
}

idl(Range, COMPARISONS);
const contextualFragment: unknown = Reflect.get(
  Range.prototype,
  "createContextualFragment",
);
if (typeof contextualFragment === "function")
  Object.defineProperty(contextualFragment, "length", { value: 1 });

function doesRangeContain(range: Range, node: TreeNode): boolean {
  return isContained(slotOf(range), node);
}

const carets = slotted<{ offsetNode: TreeNode; offset: number }>();
const CARET = Symbol("CaretPosition");

export class CaretPosition {
  constructor(offsetNode: TreeNode, offset: number, token?: symbol) {
    if (token !== CARET) throw new TypeError("Illegal constructor");
    carets.slots.set(this, { offsetNode, offset });
  }

  get offsetNode(): TreeNode {
    return carets.slot(this).offsetNode;
  }

  get offset(): number {
    return carets.slot(this).offset;
  }

  getClientRect(): DOMRect {
    const { offsetNode, offset } = carets.slot(this);
    const range = new Range();
    range.setStart(offsetNode, offset);
    return range.getBoundingClientRect();
  }
}

idl(CaretPosition);

export function caretPosition(
  offsetNode: TreeNode,
  offset: number,
): CaretPosition {
  return new CaretPosition(offsetNode, offset, CARET);
}

function rangeSide(slot: Slot, side: "start" | "end"): [TreeNode, number] {
  return side === "start"
    ? [slot.startContainer, slot.startOffset]
    : [slot.endContainer, slot.endOffset];
}

function* ranges(): Generator<Slot> {
  for (const reference of liveRanges) {
    const slot = reference.deref();
    if (slot == null) liveRanges.delete(reference);
    else yield slot;
  }
}

function moved(
  slot: Slot,
  from: TreeNode,
  into: TreeNode,
  offset: number,
  shift: number,
  parent: TreeNode | null,
  index: number,
  isSplit: boolean,
): void {
  for (const side of ["start", "end"] as const) {
    const [container, at] = rangeSide(slot, side);
    if (container === from && at > offset) place(slot, side, into, at + shift);
    else if (container === parent && at === index)
      place(slot, side, isSplit ? parent : into, isSplit ? at + 1 : shift);
  }
}

export function rangesRemoving(child: object, from: object): void {
  if (liveRanges.size === 0) return;
  const node = child as TreeNode;
  const parent = from as TreeNode;
  const index = childIndex(parent, node);
  for (const slot of ranges())
    for (const side of ["start", "end"] as const) {
      const [container, offset] = rangeSide(slot, side);
      if (isInclusiveAncestor(node, container))
        place(slot, side, parent, index);
      else if (container === parent && offset > index)
        place(slot, side, parent, offset - 1);
    }
}

export function rangesInserted(child: object, into: object): void {
  if (liveRanges.size === 0) return;
  const parent = into as TreeNode;
  const index = childIndex(parent, child);
  for (const slot of ranges()) {
    if (slot.startContainer === parent && slot.startOffset > index)
      slot.startOffset += 1;
    if (slot.endContainer === parent && slot.endOffset > index)
      slot.endOffset += 1;
  }
}

export function rangesReplaced(
  node: object,
  offset: number,
  count: number,
  length: number,
): void {
  if (liveRanges.size === 0) return;
  for (const slot of ranges())
    for (const side of ["start", "end"] as const) {
      const [container, at] = rangeSide(slot, side);
      if (container !== node || at <= offset) continue;
      place(
        slot,
        side,
        container,
        at > offset + count ? at + length - count : offset,
      );
    }
}

export function rangesSplit(
  node: object,
  created: object,
  offset: number,
  parent: object | null,
  index: number,
): void {
  if (liveRanges.size === 0) return;
  for (const slot of ranges())
    moved(
      slot,
      node as TreeNode,
      created as TreeNode,
      offset,
      -offset,
      parent as TreeNode | null,
      index + 1,
      true,
    );
}

export function rangesMerged(
  node: object,
  into: object,
  length: number,
  parent: object | null,
  index: number,
): void {
  if (liveRanges.size === 0) return;
  for (const slot of ranges())
    moved(
      slot,
      node as TreeNode,
      into as TreeNode,
      -1,
      length,
      parent as TreeNode | null,
      index,
      false,
    );
}

type EventSink = { dispatchEvent: (event: Event) => boolean };
export type TextControl = EventSink & {
  value: string;
  parentNode: object | null;
};

type ControlSelection = { start: number; end: number; direction: string };

const controls = new WeakMap<TextControl, ControlSelection>();
const placed = new WeakSet<TextControl>();
const undirected = new WeakSet<object>();
const pendingChanges = new Set<EventSink>();
const syncs: { push: (control: TextControl, state: ControlSelection) => void } =
  { push: () => {} };

export function onControlSelection(
  push: (control: TextControl, state: ControlSelection) => void,
): void {
  syncs.push = push;
}

export function queueSelectionChange(target: EventSink): void {
  if (pendingChanges.has(target)) return;
  pendingChanges.add(target);
  setTimeout(() => {
    pendingChanges.delete(target);
    target.dispatchEvent(new Event("selectionchange", { bubbles: true }));
  }, 0);
}

export function isSelectionPlaced(control: TextControl): boolean {
  return placed.has(control);
}

export function reportedDirection(
  direction: string,
  control: object | null = null,
): string {
  return direction === "none" &&
    selectionHooks.profile() === "android" &&
    (control == null || !undirected.has(control))
    ? "forward"
    : direction;
}

function queueSelect(target: EventSink): void {
  setTimeout(() => {
    target.dispatchEvent(new Event("select", { bubbles: true }));
  }, 0);
}

export function controlSelection(control: TextControl): ControlSelection {
  const state = controls.get(control) ?? {
    start: 0,
    end: 0,
    direction: "none",
  };
  const length = control.value.length;
  if (state.end > length) {
    state.end = length;
    state.start = Math.min(state.start, length);
  }
  controls.set(control, state);
  return state;
}

export function directionOf(anchor: number, focus: number): string {
  if (anchor === focus) return "none";
  return anchor < focus ? "forward" : "backward";
}

export function selectControl(
  control: TextControl,
  start: number,
  end: number,
  direction: string,
  {
    isSelectFired = true,
    isPushed = true,
    isForced = false,
    isEventFired = true,
    isUndirected = false,
  } = {},
): void {
  const length = control.value.length;
  const to = Math.min(Math.max(0, end), length);
  const from = Math.min(Math.max(0, start), to);
  const way =
    direction === "forward" || direction === "backward" ? direction : "none";
  const state = controlSelection(control);
  placed.add(control);
  if (isUndirected) undirected.add(control);
  else undirected.delete(control);
  if (
    !isForced &&
    state.start === from &&
    state.end === to &&
    state.direction === way
  )
    return;
  state.start = from;
  state.end = to;
  state.direction = way;
  const isIos = selectionHooks.profile() === "ios";
  if (isSelectFired && isIos) queueSelect(control);
  if (isEventFired) queueSelectionChange(control);
  if (isSelectFired && !isIos) queueSelect(control);
  if (isPushed) syncs.push(control, state);
}

export function moveCaretToEnd(control: TextControl): void {
  const length = control.value.length;
  const previous = controls.get(control);
  const state = { start: length, end: length, direction: "none" };
  controls.set(control, state);
  placed.add(control);
  if (
    selectionHooks.profile() !== "ios" &&
    (previous?.start !== length || previous.end !== length)
  )
    queueSelectionChange(control);
  syncs.push(control, state);
}

function controlState(
  slot: SelectionSlot,
  control: TextControl,
): ControlSelection {
  return slot.frozen ?? controlSelection(control);
}

function selectedText(slot: SelectionSlot, control: TextControl): string {
  const { start, end } = controlState(slot, control);
  return control.value.slice(start, end);
}

type SelectionSlot = {
  selection: Selection;
  range: Range | null;
  isBackward: boolean;
  isDirectional: boolean;
  control: TextControl | null;
  frozen: ControlSelection | null;
  composed: { start: Point; end: Point; isBackward: boolean } | null;
  owner: () => TreeDocument | null;
};

const selections = slotted<SelectionSlot>();

function lifted(point: Point): Point {
  let current = point;
  for (
    let host = hostOf(rootOf(current[0]));
    host != null;
    host = hostOf(rootOf(current[0]))
  )
    current = [parentOf(host) ?? host, indexOf(host) + 0.5];
  return current;
}

function composedOrder(
  anchor: Point,
  focus: Point,
): { start: Point; end: Point; isBackward: boolean } {
  const [a, b] = [lifted(anchor), lifted(focus)];
  const isBackward = (a[0] !== b[0] || a[1] !== b[1]) && compare(a, b) > 0;
  return isBackward
    ? { start: focus, end: anchor, isBackward }
    : { start: anchor, end: focus, isBackward };
}

function composedOf(
  slot: SelectionSlot,
): { start: Point; end: Point; isBackward: boolean } | null {
  const { composed } = slot;
  return composed != null &&
    isOwned(slot, composed.start[0]) &&
    isOwned(slot, composed.end[0])
    ? composed
    : null;
}

function rescoped(point: Point, roots: Array<TreeNode>, isEnd: boolean): Point {
  let current = point;
  for (
    let root = rootOf(current[0]), host = hostOf(root);
    host != null && !roots.includes(root);
    root = rootOf(current[0]), host = hostOf(root)
  ) {
    const parent = parentOf(host);
    if (parent == null) break;
    current = [parent, indexOf(host) + (isEnd ? 1 : 0)];
  }
  return current;
}

const COMPOSED = "Failed to execute 'getComposedRanges' on 'Selection': ";

function composedRoots(args: Array<unknown>): Array<TreeNode> {
  const [options] = args;
  if (options == null) return [];
  if (typeof options !== "object" && typeof options !== "function")
    throw new TypeError(
      `${COMPOSED}The provided value is not of type 'GetComposedRangesOptions'.`,
    );
  const list: unknown = Reflect.get(options, "shadowRoots");
  if (list === undefined) return [];
  const member = `${COMPOSED}Failed to read the 'shadowRoots' property from 'GetComposedRangesOptions': `;
  if (
    typeof list !== "object" ||
    list == null ||
    typeof Reflect.get(list, Symbol.iterator) !== "function"
  )
    throw new TypeError(
      `${member}The provided value cannot be converted to a sequence.`,
    );
  const roots: Array<TreeNode> = [];
  for (const root of list as Iterable<unknown>) {
    if (
      typeof root !== "object" ||
      root == null ||
      hostOf(root as TreeNode) == null
    )
      throw new TypeError(`${member}Failed to convert value to 'ShadowRoot'.`);
    roots.push(root as TreeNode);
  }
  return roots;
}

function stateOf(selection: Selection): SelectionSlot {
  const slot = selections.slot(selection);
  if (slot.range != null && slot.owner() == null) {
    slot.range = null;
    slot.control = null;
    slot.frozen = null;
  }
  return slot;
}

function setSelection(
  slot: SelectionSlot,
  range: Range | null,
  isBackward: boolean,
  isDirectional = true,
): void {
  slot.range = range;
  slot.isBackward = isBackward;
  slot.isDirectional = range != null && isDirectional;
  slot.control = null;
  slot.frozen = null;
  slot.composed = null;
  const owner = slot.owner();
  if (owner != null) queueSelectionChange(owner);
  selectionHooks.changed(slot.selection);
}

function isOwned(slot: SelectionSlot, node: TreeNode): boolean {
  return shadowIncludingRoot(node) === slot.owner();
}

function activeControl(slot: SelectionSlot): TextControl | null {
  const { control } = slot;
  if (control == null) return null;
  const parent = parentOf(control);
  if (parent != null && isOwned(slot, parent)) return control;
  slot.isDirectional = isDirectional(slot);
  slot.control = null;
  slot.frozen = null;
  return null;
}

function isDirectional(slot: SelectionSlot): boolean {
  const { control } = slot;
  if (control == null || selectionHooks.profile() !== "ios")
    return slot.isDirectional;
  return controlState(slot, control).direction !== "none";
}

export function clearSelection(selection: Selection): void {
  const slot = stateOf(selection);
  slot.range = null;
  slot.composed = null;
  slot.control = null;
  slot.frozen = null;
}

export function isControlSelected(
  selection: Selection,
  control: TextControl,
): boolean {
  const slot = stateOf(selection);
  return activeControl(slot) === control && slot.frozen == null;
}

export function didSelectFocusedControl(
  selection: Selection,
  control: TextControl,
): boolean {
  const slot = stateOf(selection);
  const { frozen } = slot;
  const state = controlSelection(control);
  const isKept =
    slot.control === control &&
    frozen?.start === state.start &&
    frozen.end === state.end &&
    frozen.direction === state.direction;
  const range = new Range();
  range.setStart(...controlPoint(slot, control));
  slot.range = range;
  slot.isBackward = false;
  slot.isDirectional = true;
  slot.control = control;
  slot.frozen = null;
  selectionHooks.changed(selection);
  return !isKept;
}

export function leaveControl(selection: Selection, control: object): void {
  const slot = stateOf(selection);
  if (selectionHooks.profile() === "ios") {
    if (slot.range == null) return;
    setSelection(slot, null, false, false);
    return;
  }
  if (slot.control === control)
    slot.frozen = { ...controlSelection(slot.control) };
}

export function selectedRange(selection: Selection): Range | null {
  const slot = stateOf(selection);
  return activeControl(slot) == null ? slot.range : null;
}

export function selectByUser(
  selection: Selection,
  range: Range | null,
  isDirectional: boolean,
  isBackward: boolean,
): void {
  setSelection(stateOf(selection), range, isBackward, isDirectional);
}

function controlPoint(slot: SelectionSlot, control: TextControl): Point {
  const parent = parentOf(control);
  if (parent != null) return [parent, childIndex(parent, control)];
  const document = slot.owner();
  if (document == null) throw new Error("the document is not ready");
  return [document, 0];
}

function anchorPoint(slot: SelectionSlot): Point | null {
  const control = activeControl(slot);
  if (control != null) return controlPoint(slot, control);
  const range = slot.range;
  if (range == null) return null;
  return slot.isBackward
    ? [range.endContainer, range.endOffset]
    : [range.startContainer, range.startOffset];
}

function focusPoint(slot: SelectionSlot): Point | null {
  const control = activeControl(slot);
  if (control != null) return controlPoint(slot, control);
  const range = slot.range;
  if (range == null) return null;
  return slot.isBackward
    ? [range.startContainer, range.startOffset]
    : [range.endContainer, range.endOffset];
}

function required(
  slot: SelectionSlot,
  method: string,
  message = "there is no selection.",
): Range {
  if (slot.range == null)
    throw new DOMException(
      `Failed to execute '${method}' on 'Selection': ${message}`,
      "InvalidStateError",
    );
  return slot.range;
}

function bounded(method: string, node: TreeNode, offset: number): void {
  if (offset > nodeLength(node))
    throw new DOMException(
      `Failed to execute '${method}' on 'Selection': The offset ${offset} is larger than the node's length (${nodeLength(node)}).`,
      "IndexSizeError",
    );
}

function placeSelection(
  slot: SelectionSlot,
  method: string,
  node: TreeNode | null,
  offset: number,
): void {
  if (node == null) {
    if (slot.range != null) setSelection(slot, null, false);
    return;
  }
  bounded(method, node, offset);
  if (!isOwned(slot, node)) return;
  const range = new Range();
  range.setStart(node, offset);
  setSelection(slot, range, false, isDirectionKept(slot));
}

function isDirectionKept(slot: SelectionSlot): boolean {
  return selectionHooks.profile() !== "ios" || isDirectional(slot);
}

function extendSelection(
  slot: SelectionSlot,
  node: TreeNode,
  offset: number,
): void {
  if (!isOwned(slot, node)) return;
  const range = required(
    slot,
    "extend",
    "This Selection object doesn't have any Ranges.",
  );
  const anchor: Point = slot.isBackward
    ? [range.endContainer, range.endOffset]
    : [range.startContainer, range.startOffset];
  const next = new Range();
  const isKept = isDirectionKept(slot);
  if (compare(anchor, [node, offset]) <= 0) {
    next.setStart(anchor[0], anchor[1]);
    next.setEnd(node, offset);
    setSelection(slot, next, false, isKept);
  } else {
    next.setStart(node, offset);
    next.setEnd(anchor[0], anchor[1]);
    setSelection(slot, next, true, isKept);
  }
}

export class Selection {
  constructor(owner: () => object | null) {
    if (typeof owner !== "function") throw new TypeError("Illegal constructor");
    selections.slots.set(this, {
      selection: this,
      range: null,
      isBackward: false,
      isDirectional: false,
      control: null,
      frozen: null,
      composed: null,
      owner: owner as () => TreeDocument | null,
    });
  }

  get anchorNode(): TreeNode | null {
    return anchorPoint(stateOf(this))?.[0] ?? null;
  }

  get anchorOffset(): number {
    return anchorPoint(stateOf(this))?.[1] ?? 0;
  }

  get focusNode(): TreeNode | null {
    return focusPoint(stateOf(this))?.[0] ?? null;
  }

  get focusOffset(): number {
    return focusPoint(stateOf(this))?.[1] ?? 0;
  }

  get isCollapsed(): boolean {
    const slot = stateOf(this);
    return (slot.range?.collapsed ?? true) || activeControl(slot) != null;
  }

  get rangeCount(): number {
    return stateOf(this).range == null ? 0 : 1;
  }

  get type(): string {
    const slot = stateOf(this);
    const { range } = slot;
    const control = activeControl(slot);
    if (control != null) {
      const { start, end } = controlState(slot, control);
      return start === end ? "Caret" : "Range";
    }
    if (range == null) return "None";
    return range.collapsed ? "Caret" : "Range";
  }

  get direction(): string {
    const slot = stateOf(this);
    const control = activeControl(slot);
    const isIos = selectionHooks.profile() === "ios";
    if (control != null) {
      const { start, end, direction } = controlState(slot, control);
      if (isIos) return direction;
      return start === end ? "none" : reportedDirection(direction, control);
    }
    const { range, isBackward } = slot;
    if (range == null || !slot.isDirectional) return "none";
    const composed = composedOf(slot);
    if (composed != null) return composed.isBackward ? "backward" : "forward";
    if (range.collapsed) return isIos ? "forward" : "none";
    return isBackward ? "backward" : "forward";
  }

  addRange(range: Range): void {
    const slot = stateOf(this);
    if (slot.range != null || !isOwned(slot, range.startContainer)) return;
    setSelection(slot, range, false, selectionHooks.profile() !== "ios");
  }

  collapse(node: TreeNode | null, offset = 0): void {
    placeSelection(stateOf(this), "collapse", node, offset);
  }

  collapseToEnd(): void {
    const slot = stateOf(this);
    const range = required(slot, "collapseToEnd");
    placeSelection(slot, "collapse", range.endContainer, range.endOffset);
  }

  collapseToStart(): void {
    const slot = stateOf(this);
    const range = required(slot, "collapseToStart");
    placeSelection(slot, "collapse", range.startContainer, range.startOffset);
  }

  containsNode(node: TreeNode, isPartialAllowed = false): boolean {
    const slot = stateOf(this);
    const { range } = slot;
    if (range == null || !isOwned(slot, node)) return false;
    if (isPartialAllowed) return range.intersectsNode(node);
    return doesRangeContain(range, node);
  }

  deleteFromDocument(): void {
    stateOf(this).range?.deleteContents();
  }

  empty(): void {
    const slot = stateOf(this);
    if (slot.range != null) setSelection(slot, null, false);
  }

  extend(node: TreeNode, offset = 0): void {
    extendSelection(stateOf(this), node, offset);
  }

  getRangeAt(index: number): Range {
    const slot = stateOf(this);
    const control = activeControl(slot);
    let range = slot.range;
    if (control != null) {
      range = new Range();
      range.setStart(...controlPoint(slot, control));
    }
    if (index !== 0 || range == null)
      throw new DOMException(
        `Failed to execute 'getRangeAt' on 'Selection': ${index} is not a valid index.`,
        "IndexSizeError",
      );
    return range;
  }

  modify(alter = "", direction = "", granularity = ""): void {
    selectionHooks.modify(this, alter, direction, granularity);
  }

  removeAllRanges(): void {
    const slot = stateOf(this);
    if (slot.range != null) setSelection(slot, null, false);
  }

  removeRange(range: Range): void {
    const slot = stateOf(this);
    if (range !== slot.range)
      throw new DOMException(
        "Failed to execute 'removeRange' on 'Selection': Range not found.",
        "NotFoundError",
      );
    setSelection(slot, null, false);
  }

  selectAllChildren(node: TreeNode): void {
    const slot = stateOf(this);
    if (!isOwned(slot, node)) return;
    const range = new Range();
    range.selectNodeContents(node);
    setSelection(slot, range, false);
  }

  setBaseAndExtent(
    anchorNode: TreeNode,
    anchorOffset: number,
    focusNode: TreeNode,
    focusOffset: number,
  ): void {
    const slot = stateOf(this);
    bounded("setBaseAndExtent", anchorNode, anchorOffset);
    bounded("setBaseAndExtent", focusNode, focusOffset);
    if (!isOwned(slot, anchorNode) || !isOwned(slot, focusNode)) return;
    placeSelection(slot, "collapse", anchorNode, anchorOffset);
    extendSelection(slot, focusNode, focusOffset);
    slot.isDirectional = true;
    if (rootOf(anchorNode) !== rootOf(focusNode))
      slot.composed = composedOrder(
        [anchorNode, anchorOffset],
        [focusNode, focusOffset],
      );
  }

  getComposedRanges(...args: Array<unknown>): Array<StaticRange> {
    const slot = stateOf(this);
    const roots = composedRoots(args);
    const { range } = slot;
    if (range == null) return [];
    const { start, end } = composedOf(slot) ?? {
      start: [range.startContainer, range.startOffset] as Point,
      end: [range.endContainer, range.endOffset] as Point,
    };
    const [startContainer, startOffset] = rescoped(start, roots, false);
    const [endContainer, endOffset] = rescoped(end, roots, true);
    return [
      new StaticRange({ startContainer, startOffset, endContainer, endOffset }),
    ];
  }

  setPosition(node: TreeNode | null, offset = 0): void {
    placeSelection(stateOf(this), "setPosition", node, offset);
  }

  toString(): string {
    const slot = stateOf(this);
    const { range } = slot;
    const control = activeControl(slot);
    if (control != null) return selectedText(slot, control);
    return range == null ? "" : selectionHooks.text(range);
  }
}

idl(Selection);
