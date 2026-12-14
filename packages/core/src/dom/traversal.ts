import { nodeTree, onRemoving, SNDocument } from "#renderer";
import { DOMException } from "#web/events";
import { idl, slotted } from "#web/idl";
import { Attr, NamedNodeMap } from "./attributes.ts";

type TraversalNode = {
  readonly nodeType: number;
  readonly parentNode: TraversalNode | null;
  readonly firstChild: TraversalNode | null;
  readonly lastChild?: TraversalNode | null;
  readonly nextSibling?: TraversalNode | null;
  readonly previousSibling?: TraversalNode | null;
};

type Filter =
  | ((node: TraversalNode) => number)
  | { acceptNode: (node: TraversalNode) => number }
  | null;

const ACCEPT = 1;
const REJECT = 2;
const SKIP = 3;

const FILTER_CONSTANTS = {
  FILTER_ACCEPT: ACCEPT,
  FILTER_REJECT: REJECT,
  FILTER_SKIP: SKIP,
  SHOW_ALL: 0xff_ff_ff_ff,
  SHOW_ELEMENT: 0x1,
  SHOW_ATTRIBUTE: 0x2,
  SHOW_TEXT: 0x4,
  SHOW_CDATA_SECTION: 0x8,
  SHOW_ENTITY_REFERENCE: 0x10,
  SHOW_ENTITY: 0x20,
  SHOW_PROCESSING_INSTRUCTION: 0x40,
  SHOW_COMMENT: 0x80,
  SHOW_DOCUMENT: 0x1_00,
  SHOW_DOCUMENT_TYPE: 0x2_00,
  SHOW_DOCUMENT_FRAGMENT: 0x4_00,
  SHOW_NOTATION: 0x8_00,
};

const NodeFilter = Object.defineProperty(
  (): never => {
    throw new TypeError("Illegal constructor");
  },
  "name",
  { value: "NodeFilter" },
) as (() => never) & typeof FILTER_CONSTANTS;

for (const [name, value] of Object.entries(FILTER_CONSTANTS))
  Object.defineProperty(NodeFilter, name, { enumerable: true, value });

function parentOf(node: TraversalNode): TraversalNode | null {
  return nodeTree.parent(node);
}

function firstOf(node: TraversalNode): TraversalNode | null {
  return nodeTree.first(node);
}

function lastOf(node: TraversalNode): TraversalNode | null {
  return nodeTree.last(node);
}

function nextOf(node: TraversalNode): TraversalNode | null {
  return nodeTree.next(node);
}

function previousOf(node: TraversalNode): TraversalNode | null {
  return nodeTree.previous(node);
}

function following(
  node: TraversalNode,
  root: TraversalNode,
): TraversalNode | null {
  const child = firstOf(node);
  if (child != null) return child;
  for (
    let current: TraversalNode | null = node;
    current != null && current !== root;
    current = parentOf(current)
  ) {
    const sibling = nextOf(current);
    if (sibling != null) return sibling;
  }
  return null;
}

function preceding(
  node: TraversalNode,
  root: TraversalNode,
): TraversalNode | null {
  if (node === root) return null;
  let sibling = previousOf(node);
  if (sibling == null) return parentOf(node);
  for (let child = lastOf(sibling); child != null; child = lastOf(sibling))
    sibling = child;
  return sibling;
}

type Slot = {
  root: TraversalNode;
  whatToShow: number;
  filter: Filter;
  owner: "NodeIterator" | "TreeWalker";
  method: string;
  isActive: boolean;
  current: TraversalNode;
  isBefore: boolean;
};

const traversals = slotted<Slot>();
const TOKEN = Symbol("traversal");

function test(slot: Slot, node: TraversalNode): number {
  if (slot.isActive)
    throw new DOMException(
      `Failed to execute '${slot.method}' on '${slot.owner}': Filter function can't be recursive`,
      "InvalidStateError",
    );
  if ((slot.whatToShow & (1 << (nodeTree.type(node) - 1))) === 0) return SKIP;
  const { filter } = slot;
  if (filter == null) return ACCEPT;
  slot.isActive = true;
  try {
    return Number(
      typeof filter === "function" ? filter(node) : filter.acceptNode(node),
    );
  } finally {
    slot.isActive = false;
  }
}

function start(self: object, method: string): Slot {
  const slot = traversals.slot(self);
  slot.method = method;
  return slot;
}

function create(
  self: object,
  owner: Slot["owner"],
  root: TraversalNode,
  whatToShow: number,
  filter: Filter,
): void {
  traversals.slots.set(self, {
    root,
    whatToShow: whatToShow >>> 0,
    filter,
    owner,
    method: "",
    isActive: false,
    current: root,
    isBefore: true,
  });
}

function traverse(slot: Slot, isNext: boolean): TraversalNode | null {
  let node: TraversalNode | null = slot.current;
  let isBefore = slot.isBefore;
  for (;;) {
    if (isNext && !isBefore) node = following(node, slot.root);
    else if (!isNext && isBefore) node = preceding(node, slot.root);
    if (node == null) return null;
    isBefore = !isNext;
    if (test(slot, node) === ACCEPT) break;
  }
  slot.current = node;
  slot.isBefore = isBefore;
  return node;
}

const iterators = new Set<WeakRef<Slot>>();

function isInclusiveAncestor(
  ancestor: TraversalNode,
  node: TraversalNode,
): boolean {
  for (let at: TraversalNode | null = node; at != null; at = parentOf(at))
    if (at === ancestor) return true;
  return false;
}

function lastInclusiveDescendant(node: TraversalNode): TraversalNode {
  let last = node;
  for (let child = lastOf(last); child != null; child = lastOf(last))
    last = child;
  return last;
}

function iteratorsRemoving(removed: object, parent: object): void {
  const node = removed as TraversalNode;
  for (const reference of iterators) {
    const slot = reference.deref();
    if (slot == null) {
      iterators.delete(reference);
      continue;
    }
    if (node === slot.root || !isInclusiveAncestor(node, slot.current))
      continue;
    if (slot.isBefore) {
      const next = after(slot, node);
      if (next != null) {
        slot.current = next;
        continue;
      }
      slot.isBefore = false;
    }
    const previous = previousOf(node);
    slot.current =
      previous == null
        ? (parent as TraversalNode)
        : lastInclusiveDescendant(previous);
  }
}

onRemoving(iteratorsRemoving);

class NodeIterator {
  constructor(
    root: TraversalNode,
    whatToShow: number,
    filter: Filter,
    token?: symbol,
  ) {
    if (token !== TOKEN) throw new TypeError("Illegal constructor");
    create(this, "NodeIterator", root, whatToShow, filter);
    const slot = traversals.slots.get(this);
    if (slot != null) iterators.add(new WeakRef(slot));
  }

  get root(): TraversalNode {
    return traversals.slot(this).root;
  }

  get referenceNode(): TraversalNode {
    return traversals.slot(this).current;
  }

  get pointerBeforeReferenceNode(): boolean {
    return traversals.slot(this).isBefore;
  }

  get whatToShow(): number {
    return traversals.slot(this).whatToShow;
  }

  get filter(): Filter {
    return traversals.slot(this).filter;
  }

  detach(): void {}

  nextNode(): TraversalNode | null {
    return traverse(start(this, "nextNode"), true);
  }

  previousNode(): TraversalNode | null {
    return traverse(start(this, "previousNode"), false);
  }
}

function accept(slot: Slot, node: TraversalNode): TraversalNode {
  slot.current = node;
  return node;
}

function climb(
  slot: Slot,
  from: TraversalNode,
  isFirst: boolean,
): TraversalNode | null {
  for (let node = from; ;) {
    const sibling = isFirst ? nextOf(node) : previousOf(node);
    if (sibling != null) return sibling;
    const parent = parentOf(node);
    if (parent == null || parent === slot.root || parent === slot.current)
      return null;
    node = parent;
  }
}

function children(slot: Slot, isFirst: boolean): TraversalNode | null {
  let node = isFirst ? firstOf(slot.current) : lastOf(slot.current);
  while (node != null) {
    const result = test(slot, node);
    if (result === ACCEPT) return accept(slot, node);
    const child = isFirst ? firstOf(node) : lastOf(node);
    if (result === SKIP && child != null) {
      node = child;
      continue;
    }
    node = climb(slot, node, isFirst);
  }
  return null;
}

function scan(
  slot: Slot,
  from: TraversalNode,
  isNext: boolean,
): { node: TraversalNode; isFound: boolean } {
  let node = from;
  let sibling = isNext ? nextOf(node) : previousOf(node);
  while (sibling != null) {
    node = sibling;
    const result = test(slot, node);
    if (result === ACCEPT) return { node: accept(slot, node), isFound: true };
    sibling = isNext ? firstOf(node) : lastOf(node);
    if (result === REJECT || sibling == null)
      sibling = isNext ? nextOf(node) : previousOf(node);
  }
  return { node, isFound: false };
}

function siblings(slot: Slot, isNext: boolean): TraversalNode | null {
  let node = slot.current;
  if (node === slot.root) return null;
  for (;;) {
    const scanned = scan(slot, node, isNext);
    if (scanned.isFound) return scanned.node;
    const parent = parentOf(scanned.node);
    if (parent == null || parent === slot.root || test(slot, parent) === ACCEPT)
      return null;
    node = parent;
  }
}

function after(slot: Slot, from: TraversalNode): TraversalNode | null {
  for (
    let node: TraversalNode | null = from;
    node != null;
    node = parentOf(node)
  ) {
    if (node === slot.root) return null;
    const sibling = nextOf(node);
    if (sibling != null) return sibling;
  }
  return null;
}

class TreeWalker {
  constructor(
    root: TraversalNode,
    whatToShow: number,
    filter: Filter,
    token?: symbol,
  ) {
    if (token !== TOKEN) throw new TypeError("Illegal constructor");
    create(this, "TreeWalker", root, whatToShow, filter);
  }

  get root(): TraversalNode {
    return traversals.slot(this).root;
  }

  get whatToShow(): number {
    return traversals.slot(this).whatToShow;
  }

  get filter(): Filter {
    return traversals.slot(this).filter;
  }

  get currentNode(): TraversalNode {
    return traversals.slot(this).current;
  }

  set currentNode(node: TraversalNode) {
    traversals.slot(this).current = node;
  }

  parentNode(): TraversalNode | null {
    const slot = start(this, "parentNode");
    let node: TraversalNode | null = slot.current;
    while (node != null && node !== slot.root) {
      node = parentOf(node);
      if (node != null && test(slot, node) === ACCEPT)
        return accept(slot, node);
    }
    return null;
  }

  firstChild(): TraversalNode | null {
    return children(start(this, "firstChild"), true);
  }

  lastChild(): TraversalNode | null {
    return children(start(this, "lastChild"), false);
  }

  previousSibling(): TraversalNode | null {
    return siblings(start(this, "previousSibling"), false);
  }

  nextSibling(): TraversalNode | null {
    return siblings(start(this, "nextSibling"), true);
  }

  previousNode(): TraversalNode | null {
    const slot = start(this, "previousNode");
    let node = slot.current;
    while (node !== slot.root) {
      let sibling = previousOf(node);
      while (sibling != null) {
        node = sibling;
        let result = test(slot, node);
        for (
          let child = lastOf(node);
          result !== REJECT && child != null;
          child = lastOf(node)
        ) {
          node = child;
          result = test(slot, node);
        }
        if (result === ACCEPT) return accept(slot, node);
        sibling = previousOf(node);
      }
      const parent = parentOf(node);
      if (parent == null || node === slot.root) return null;
      node = parent;
      if (test(slot, node) === ACCEPT) return accept(slot, node);
    }
    return null;
  }

  nextNode(): TraversalNode | null {
    const slot = start(this, "nextNode");
    let node = slot.current;
    let result = ACCEPT;
    for (;;) {
      for (
        let child = firstOf(node);
        result !== REJECT && child != null;
        child = firstOf(node)
      ) {
        node = child;
        result = test(slot, node);
        if (result === ACCEPT) return accept(slot, node);
      }
      const sibling = after(slot, node);
      if (sibling == null) return null;
      node = sibling;
      result = test(slot, node);
      if (result === ACCEPT) return accept(slot, node);
    }
  }
}

idl(NodeIterator);
idl(TreeWalker);

export function installTraversal(): Record<string, unknown> {
  Object.defineProperties(SNDocument.prototype, {
    createNodeIterator: {
      configurable: true,
      writable: true,
      value(
        root: TraversalNode,
        whatToShow = NodeFilter.SHOW_ALL,
        filter: Filter = null,
      ) {
        return new NodeIterator(root, whatToShow, filter, TOKEN);
      },
    },
    createTreeWalker: {
      configurable: true,
      writable: true,
      value(
        root: TraversalNode,
        whatToShow = NodeFilter.SHOW_ALL,
        filter: Filter = null,
      ) {
        return new TreeWalker(root, whatToShow, filter, TOKEN);
      },
    },
  });
  return { Attr, NamedNodeMap, NodeFilter, NodeIterator, TreeWalker };
}
