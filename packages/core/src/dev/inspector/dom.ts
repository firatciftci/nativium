import { readOn } from "#web/events";
import type { Objects } from "./objects.ts";

export type Emit = (method: string, params: object) => void;

type Described = {
  nodeId: number;
  parentId?: number;
  backendNodeId: number;
  nodeType: number;
  nodeName: string;
  localName: string;
  nodeValue: string;
  childNodeCount?: number;
  children?: Array<Described>;
  attributes?: Array<string>;
  documentURL?: string;
  baseURL?: string;
  xmlVersion?: string;
  compatibilityMode?: string;
  publicId?: string;
  systemId?: string;
};

const backendIds = new WeakMap<Node, number>();
const backendNodes = new Map<number, WeakRef<Node>>();
export function backendIdOf(node: Node): number {
  let id = backendIds.get(node);
  if (id == null) {
    id = backendNodes.size + 1;
    backendIds.set(node, id);
    backendNodes.set(id, new WeakRef(node));
  }
  return id;
}

export function nodeOfBackendId(id: number): Node | null {
  return backendNodes.get(id)?.deref() ?? null;
}

const OWNED = Symbol("inspector");

export function own<T extends Node>(node: T): T {
  Reflect.set(node, OWNED, true);
  return node;
}

export function isOwned(node: Node): boolean {
  return Reflect.has(node, OWNED);
}

function isShown(node: Node): boolean {
  if (isOwned(node)) return false;
  return (
    node.nodeType !== Node.TEXT_NODE || (node.nodeValue ?? "").trim() !== ""
  );
}

export function shownChildren(node: Node): Array<Node> {
  return [...node.childNodes].filter((child) => isShown(child));
}

export function attributesOf(element: Element): Array<string> {
  const pairs: Array<string> = [];
  for (const attribute of element.attributes)
    pairs.push(attribute.name, attribute.value);
  return pairs;
}

const CONTAINERS = new Set<number>([1, 9, 11]);

function extras(node: Node): Partial<Described> {
  if (node instanceof Element) return { attributes: attributesOf(node) };
  if (node instanceof Document)
    return {
      documentURL: node.URL,
      baseURL: node.baseURI,
      xmlVersion: "",
      compatibilityMode:
        node.compatMode === "BackCompat" ? "QuirksMode" : "NoQuirksMode",
    };
  if (node instanceof DocumentType)
    return { publicId: node.publicId, systemId: node.systemId };
  return {};
}

function isAboutOwned(record: MutationRecord): boolean {
  if (isOwned(record.target)) return true;
  const changed = [...record.addedNodes, ...record.removedNodes];
  return changed.some((node) => isOwned(node));
}

export class Nodes {
  private readonly ids = new WeakMap<Node, number>();
  private readonly nodes = new Map<number, Node>();
  private readonly expanded = new WeakSet<Node>();
  private readonly emit: Emit;
  private nextId = 0;
  private observer: MutationObserver | null = null;
  inspected: Node | null = null;

  constructor(emit: Emit) {
    this.emit = emit;
  }

  private observe(): void {
    if (this.observer != null) return;
    this.observer = new MutationObserver((records) => {
      for (const record of records) this.mutated(record);
    });
    this.observer.observe(document, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
    });
  }

  private mutated(record: MutationRecord): void {
    if (isAboutOwned(record)) return;
    const { target } = record;
    const nodeId = this.known(target);
    if (nodeId == null) return;
    if (record.type === "attributes") this.attributeChanged(nodeId, record);
    else if (record.type === "characterData")
      this.emit("DOM.characterDataModified", {
        nodeId,
        characterData: target.nodeValue ?? "",
      });
    else if (this.expanded.has(target)) this.childrenChanged(nodeId, record);
    else
      this.emit("DOM.childNodeCountUpdated", {
        nodeId,
        childNodeCount: shownChildren(target).length,
      });
  }

  private attributeChanged(nodeId: number, record: MutationRecord): void {
    const name = record.attributeName;
    if (name == null || !(record.target instanceof Element)) return;
    const value = record.target.getAttribute(name);
    if (value == null) this.emit("DOM.attributeRemoved", { nodeId, name });
    else this.emit("DOM.attributeModified", { nodeId, name, value });
  }

  private childrenChanged(nodeId: number, record: MutationRecord): void {
    for (const removed of record.removedNodes) {
      const removedId = this.known(removed);
      if (removedId != null)
        this.emit("DOM.childNodeRemoved", {
          parentNodeId: nodeId,
          nodeId: removedId,
        });
    }
    for (const added of record.addedNodes) {
      if (added.parentNode !== record.target || !isShown(added)) continue;
      const siblings = shownChildren(record.target);
      const previous = siblings[siblings.indexOf(added) - 1];
      this.emit("DOM.childNodeInserted", {
        parentNodeId: nodeId,
        previousNodeId: previous == null ? 0 : this.idOf(previous),
        node: this.describe(added, 0),
      });
    }
  }

  idOf(node: Node): number {
    let id = this.ids.get(node);
    if (id == null) {
      id = ++this.nextId;
      this.ids.set(node, id);
      this.nodes.set(id, node);
    }
    return id;
  }

  known(node: Node): number | null {
    return this.ids.get(node) ?? null;
  }

  node(id: number): Node {
    const node = this.nodes.get(id);
    if (node == null) throw new Error("could not find node with given id");
    return node;
  }

  element(id: number): Element {
    const node = this.node(id);
    if (!(node instanceof Element))
      throw new TypeError("node is not an Element");
    return node;
  }

  describe(node: Node, depth: number): Described {
    const parent = node.parentNode == null ? null : this.known(node.parentNode);
    const isText =
      node.nodeType === Node.TEXT_NODE || node.nodeType === Node.COMMENT_NODE;
    const described: Described = {
      nodeId: this.idOf(node),
      ...(parent != null && { parentId: parent }),
      backendNodeId: backendIdOf(node),
      nodeType: node.nodeType,
      nodeName: node.nodeName,
      localName: node instanceof Element ? node.localName : "",
      nodeValue: isText ? (node.nodeValue ?? "") : "",
      ...extras(node),
    };
    if (!CONTAINERS.has(node.nodeType)) return described;
    const children = shownChildren(node);
    described.childNodeCount = children.length;
    const isSingleText =
      children.length === 1 && children[0]?.nodeType === Node.TEXT_NODE;
    if (depth !== 0 || isSingleText) {
      this.expanded.add(node);
      described.children = children.map((child) =>
        this.describe(child, depth - 1),
      );
    }
    return described;
  }

  document(depth: number): Described {
    this.observe();
    return this.describe(document, depth);
  }

  expand(node: Node, depth: number): void {
    this.expanded.add(node);
    this.emit("DOM.setChildNodes", {
      parentId: this.idOf(node),
      nodes: shownChildren(node).map((child) =>
        this.describe(child, depth - 1),
      ),
    });
  }

  push(node: Node): number {
    const path: Array<Node> = [];
    for (
      let current = readOn(node, "parentNode") as Node | null;
      current != null;
      current = readOn(current, "parentNode") as Node | null
    )
      path.unshift(current);
    for (const ancestor of path)
      if (!this.expanded.has(ancestor)) this.expand(ancestor, 1);
    return this.idOf(node);
  }

  close(): void {
    this.observer?.disconnect();
    this.observer = null;
  }
}

export type Quad = Array<number>;

function quad(x: number, y: number, width: number, height: number): Quad {
  return [x, y, x + width, y, x + width, y + height, x, y + height];
}

function pixels(style: CSSStyleDeclaration, property: string): number {
  return Number(style.getPropertyValue(property).replace(/px$/, "")) || 0;
}

export function boxModel(element: Element): {
  content: Quad;
  padding: Quad;
  border: Quad;
  margin: Quad;
  width: number;
  height: number;
} {
  const rect = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  const side = (
    prefix: string,
    suffix = "",
  ): [number, number, number, number] => [
    pixels(style, `${prefix}-top${suffix}`),
    pixels(style, `${prefix}-right${suffix}`),
    pixels(style, `${prefix}-bottom${suffix}`),
    pixels(style, `${prefix}-left${suffix}`),
  ];
  const [bt, br, bb, bl] = side("border", "-width");
  const [pt, pr, pb, pl] = side("padding");
  const [mt, mr, mb, ml] = side("margin");
  const x = rect.left + scrollX;
  const y = rect.top + scrollY;
  return {
    margin: quad(x - ml, y - mt, rect.width + ml + mr, rect.height + mt + mb),
    border: quad(x, y, rect.width, rect.height),
    padding: quad(x + bl, y + bt, rect.width - bl - br, rect.height - bt - bb),
    content: quad(
      x + bl + pl,
      y + bt + pt,
      rect.width - bl - br - pl - pr,
      rect.height - bt - bb - pt - pb,
    ),
    width: rect.width,
    height: rect.height,
  };
}

function parseAttributes(text: string): Array<[string, string]> {
  const template = document.createElement("template");
  template.innerHTML = `<span ${text}></span>`;
  const parsed = template.content.firstElementChild;
  if (parsed == null) return [];
  return [...parsed.attributes].map((attribute) => [
    attribute.name,
    attribute.value,
  ]);
}

type Params = Record<string, unknown>;

function elementsByStyle(
  root: Node,
  styles: Array<{ name: string; value: string }>,
): Array<Element> {
  const found: Array<Element> = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node != null; node = walker.nextNode()) {
    if (isOwned(node) || !(node instanceof Element)) continue;
    const style = getComputedStyle(node);
    if (
      styles.some(({ name, value }) => style.getPropertyValue(name) === value)
    )
      found.push(node);
  }
  return found;
}

export function nodeOf(nodes: Nodes, objects: Objects, params: Params): Node {
  let node: Node | null;
  if (params.objectId != null)
    node = objects.get(String(params.objectId)) as Node;
  else if (params.backendNodeId != null)
    node = nodeOfBackendId(Number(params.backendNodeId));
  else node = nodes.node(Number(params.nodeId));
  if (node == null) throw new Error("no node with given id found");
  return node;
}

function readCommand(
  nodes: Nodes,
  objects: Objects,
  method: string,
  params: Params,
): object | undefined {
  const element = (): Element => nodes.element(Number(params.nodeId));
  switch (method) {
    case "getDocument": {
      return { root: nodes.document(Number(params.depth ?? 2)) };
    }
    case "requestChildNodes": {
      nodes.expand(
        nodes.node(Number(params.nodeId)),
        Number(params.depth ?? 1),
      );
      return {};
    }
    case "describeNode": {
      return {
        node: nodes.describe(
          nodeOf(nodes, objects, params),
          Number(params.depth ?? 0),
        ),
      };
    }
    case "pushNodesByBackendIdsToFrontend": {
      const ids = (params.backendNodeIds as Array<number> | undefined) ?? [];
      return {
        nodeIds: ids.map((backendId) => {
          const node = nodeOfBackendId(backendId);
          return node == null ? 0 : nodes.push(node);
        }),
      };
    }
    case "requestNode": {
      return { nodeId: nodes.push(nodeOf(nodes, objects, params)) };
    }
    case "resolveNode": {
      return {
        object: objects.wrap(nodeOf(nodes, objects, params), {
          group: String(params.objectGroup ?? ""),
        }),
      };
    }
    case "getAttributes": {
      return { attributes: attributesOf(element()) };
    }
    case "getOuterHTML": {
      return { outerHTML: element().outerHTML };
    }
    case "querySelector": {
      const found = (
        nodes.node(Number(params.nodeId)) as ParentNode
      ).querySelector(String(params.selector));
      return { nodeId: found == null ? 0 : nodes.push(found) };
    }
    case "querySelectorAll": {
      const found = (
        nodes.node(Number(params.nodeId)) as ParentNode
      ).querySelectorAll(String(params.selector));
      return { nodeIds: Array.from(found, (node) => nodes.push(node)) };
    }
    case "getBoxModel": {
      return { model: boxModel(element()) };
    }
    case "getNodesForSubtreeByStyle": {
      return {
        nodeIds: elementsByStyle(
          nodes.node(Number(params.nodeId)),
          params.computedStyles as Array<{ name: string; value: string }>,
        ).map((found) => nodes.push(found)),
      };
    }
    case "getNodeForLocation": {
      const found = document.elementFromPoint(
        Number(params.x),
        Number(params.y),
      );
      if (found == null) throw new Error("no node found at given location");
      return {
        backendNodeId: backendIdOf(found),
        frameId: "main",
        nodeId: nodes.push(found),
      };
    }
    default: {
      return undefined;
    }
  }
}

function editCommand(
  nodes: Nodes,
  method: string,
  params: Params,
): object | undefined {
  const element = (): Element => nodes.element(Number(params.nodeId));
  switch (method) {
    case "enable":
    case "disable":
    case "markUndoableState":
    case "undo":
    case "redo":
    case "discardSearchResults": {
      return {};
    }
    case "setAttributeValue": {
      element().setAttribute(String(params.name), String(params.value));
      return {};
    }
    case "setAttributesAsText": {
      const target = element();
      if (params.name != null) target.removeAttribute(String(params.name));
      const parsed = parseAttributes(String(params.text));
      for (const [name, value] of parsed) target.setAttribute(name, value);
      return {};
    }
    case "removeAttribute": {
      element().removeAttribute(String(params.name));
      return {};
    }
    case "setNodeValue": {
      nodes.node(Number(params.nodeId)).nodeValue = String(params.value);
      return {};
    }
    case "removeNode": {
      (nodes.node(Number(params.nodeId)) as ChildNode).remove();
      return {};
    }
    case "setOuterHTML": {
      element().outerHTML = String(params.outerHTML);
      return {};
    }
    case "setInspectedNode": {
      nodes.inspected = nodes.node(Number(params.nodeId));
      return {};
    }
    default: {
      return undefined;
    }
  }
}

export function domCommand(
  nodes: Nodes,
  objects: Objects,
  method: string,
  params: Params,
): object | undefined {
  return (
    readCommand(nodes, objects, method, params) ??
    editCommand(nodes, method, params)
  );
}
