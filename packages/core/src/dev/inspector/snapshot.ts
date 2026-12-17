import { attributesOf, backendIdOf, isOwned } from "./dom.ts";

type Rectangle = [number, number, number, number];

class Strings {
  private readonly indexes = new Map<string, number>();
  readonly table: Array<string> = [];

  index(value: string | null | undefined): number {
    if (value == null) return -1;
    let found = this.indexes.get(value);
    if (found == null) {
      found = this.table.length;
      this.table.push(value);
      this.indexes.set(value, found);
    }
    return found;
  }
}

function rectangle(rect: DOMRect): Rectangle {
  return [rect.left + scrollX, rect.top + scrollY, rect.width, rect.height];
}

function boundsOf(node: Node): Rectangle | null {
  if (node instanceof Element) {
    if (getComputedStyle(node).display === "none") return null;
    return rectangle(node.getBoundingClientRect());
  }
  if (node.nodeType !== Node.TEXT_NODE || (node.nodeValue ?? "").trim() === "")
    return null;
  const parent = node.parentElement;
  if (parent == null || getComputedStyle(parent).display === "none")
    return null;
  const range = document.createRange();
  range.selectNodeContents(node);
  return rectangle(range.getBoundingClientRect());
}

function captureSnapshot(params: Record<string, unknown>): object {
  const properties = Array.isArray(params.computedStyles)
    ? params.computedStyles.map(String)
    : [];
  const strings = new Strings();
  const nodes = {
    parentIndex: [] as Array<number>,
    nodeType: [] as Array<number>,
    nodeName: [] as Array<number>,
    nodeValue: [] as Array<number>,
    backendNodeId: [] as Array<number>,
    attributes: [] as Array<Array<number>>,
  };
  const layout = {
    nodeIndex: [] as Array<number>,
    styles: [] as Array<Array<number>>,
    bounds: [] as Array<Rectangle>,
    text: [] as Array<number>,
    stackingContexts: { index: [] as Array<number> },
  };
  const visit = (node: Node, parent: number): void => {
    if (isOwned(node)) return;
    const index = nodes.parentIndex.length;
    nodes.parentIndex.push(parent);
    nodes.nodeType.push(node.nodeType);
    nodes.nodeName.push(strings.index(node.nodeName));
    nodes.nodeValue.push(strings.index(node.nodeValue ?? ""));
    nodes.backendNodeId.push(backendIdOf(node));
    nodes.attributes.push(
      node instanceof Element
        ? attributesOf(node).map((value) => strings.index(value))
        : [],
    );
    const bounds = boundsOf(node);
    const styled = node instanceof Element ? node : node.parentElement;
    if (bounds != null && styled != null) {
      const style = getComputedStyle(styled);
      layout.nodeIndex.push(index);
      layout.bounds.push(bounds);
      layout.styles.push(
        properties.map((name) => strings.index(style.getPropertyValue(name))),
      );
      layout.text.push(
        node.nodeType === Node.TEXT_NODE ? strings.index(node.nodeValue) : -1,
      );
    }
    const children = [...node.childNodes];
    for (const child of children) visit(child, index);
  };
  visit(document, -1);
  const root = document.documentElement;
  return {
    documents: [
      {
        documentURL: strings.index(document.URL),
        title: strings.index(document.title),
        baseURL: strings.index(document.baseURI),
        contentLanguage: strings.index(""),
        encodingName: strings.index(document.characterSet),
        publicId: strings.index(document.doctype?.publicId ?? ""),
        systemId: strings.index(document.doctype?.systemId ?? ""),
        frameId: strings.index("main"),
        nodes,
        layout,
        textBoxes: { layoutIndex: [], bounds: [], start: [], length: [] },
        scrollOffsetX: scrollX,
        scrollOffsetY: scrollY,
        contentWidth: root.scrollWidth,
        contentHeight: root.scrollHeight,
      },
    ],
    strings: strings.table,
  };
}

export function snapshotCommand(
  method: string,
  params: Record<string, unknown>,
): object | undefined {
  switch (method) {
    case "enable":
    case "disable": {
      return {};
    }
    case "captureSnapshot": {
      return captureSnapshot(params);
    }
    default: {
      return undefined;
    }
  }
}
