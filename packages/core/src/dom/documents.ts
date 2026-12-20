import type { SNChild } from "#renderer";
import {
  cachedList,
  classesOf,
  cloneOf,
  createdIn,
  createElement,
  descendants,
  document,
  documentMode,
  documentNodes,
  doesMatch,
  frameHostOf,
  HTMLDocument,
  insertIntoDocument,
  nodeTree,
  queryAll,
  reacting,
  setDocumentMode,
  setOwner,
  slots,
  SNDocument,
  SNDocumentType,
  SNElement,
  SNProcessingInstruction,
  SNText,
  textOf,
  viewportElement,
} from "#renderer";
import { DOMException, readOn } from "#web/events";
import type { Interface } from "./interfaces.ts";
import { documentGlobals } from "./document-members.ts";
import { elementGlobals } from "./element-members.ts";
import { highlightGlobals } from "./highlight.ts";
import {
  defineInterface,
  HTML_NAMESPACE,
  SVG_NAMESPACE,
} from "./interfaces.ts";
import { elementCollection, nodeList } from "./lists.ts";
import { qualifyName, required } from "./node-members.ts";
import { observableGlobals } from "./observable.ts";
import { rangeGlobals } from "./opaque-range.ts";
import { sanitizerGlobals } from "./sanitizer.ts";
import { viewTransitionGlobals } from "./view-transitions.ts";

const TOKEN = Symbol("DOMImplementation");
const implementations = new WeakMap<object, DOMImplementation>();
const owners = new WeakMap<DOMImplementation, SNDocument>();

const types: { xml: Interface | null; cdata: Interface | null } = {
  xml: null,
  cdata: null,
};

function cdataSection(): Interface {
  types.cdata ??= defineInterface("CDATASection", SNText);
  return types.cdata;
}

export function createCData(owner: SNDocument, data: string): SNText {
  const created = owner.createTextNode(data);
  slots(created).kind = "cdata";
  Object.setPrototypeOf(created, cdataSection().prototype);
  return created;
}

function xmlDocument(): Interface {
  types.xml ??= defineInterface("XMLDocument", SNDocument);
  return types.xml;
}

function failure(method: string): string {
  return `Failed to execute '${method}' on 'DOMImplementation': `;
}

export function isSecondary(target: unknown): target is SNDocument {
  return (
    target instanceof SNDocument &&
    target !== document &&
    frameHostOf(target) == null
  );
}

const FRAME_SHARED = new Set([
  "activeElement",
  "cookie",
  "execCommand",
  "hasFocus",
]);

export const frameMembers: Partial<Record<string, Override>> = {};

function isMain(owner: SNDocument, name: string): boolean {
  return (
    owner === document || (FRAME_SHARED.has(name) && frameHostOf(owner) != null)
  );
}

function frameOverride(owner: SNDocument, name: string): Override | undefined {
  return frameHostOf(owner) == null ? undefined : frameMembers[name];
}

const addresses = new WeakMap<SNDocument, string>();

export function newDocument(contentType: string, url?: string): SNDocument {
  const created = Reflect.construct<[], SNDocument>(
    SNDocument,
    [],
    contentType === "text/html" ? HTMLDocument : xmlDocument(),
  );
  const state = slots(created);
  state.contentType = contentType;
  state.visibilityState = "hidden";
  if (url != null) addresses.set(created, url);
  return created;
}

export function setDocumentURL(owner: SNDocument, url: string): void {
  addresses.set(owner, url);
}

function appendTo(owner: SNDocument, node: SNChild | SNDocumentType): void {
  insertIntoDocument(owner, [node], null, "");
}

export function cloneDocument(source: SNDocument, isDeep: boolean): SNDocument {
  const clone = newDocument(slots(source).contentType, source.URL);
  setDocumentMode(clone, documentMode(source));
  if (isDeep)
    for (const child of documentNodes(source))
      appendTo(clone, cloneOf(child, true, clone) as SNChild | SNDocumentType);
  return clone;
}

function element(
  owner: SNDocument,
  name: string,
  parent?: SNElement,
): SNElement {
  const created = createdIn(owner, () =>
    reacting(() => createElement(name, true, null, HTML_NAMESPACE)),
  );
  if (parent != null) parent.append(created);
  return created;
}

class DOMImplementation {
  constructor(token?: symbol) {
    if (token !== TOKEN) throw new TypeError("Illegal constructor");
  }

  createDocumentType(
    ...args: [name: string, publicId: string, systemId: string]
  ): SNDocumentType {
    required(args.length, 3, "createDocumentType", "DOMImplementation");
    const [name, publicId, systemId] = args.map(String) as [
      string,
      string,
      string,
    ];
    if (/[\t\n\f\r >\0]/.test(name))
      throw new DOMException(
        `${failure("createDocumentType")}The provided doctype name ('${name}') contains an invalid character.`,
        "InvalidCharacterError",
      );
    const doctype = new SNDocumentType(name, publicId, systemId);
    setOwner(doctype, ownerOf(this));
    return doctype;
  }

  createHTMLDocument(title?: string): SNDocument {
    const created = newDocument("text/html");
    appendTo(created, new SNDocumentType("html", "", ""));
    const root = element(created, "html");
    appendTo(created, root);
    const head = element(created, "head", root);
    if (title !== undefined)
      element(created, "title", head).textContent = title;
    element(created, "body", root);
    return created;
  }

  createDocument(
    ...args: [namespace: string | null, name: string | null, doctype?: unknown]
  ): SNDocument {
    required(args.length, 2, "createDocument", "DOMImplementation");
    const [namespace, qualified, doctype] = args;
    if (doctype != null && !(doctype instanceof SNDocumentType))
      throw new TypeError(
        `${failure("createDocument")}parameter 3 is not of type 'DocumentType'.`,
      );
    const resolved = namespace == null || namespace === "" ? null : namespace;
    const name = qualified ?? "";
    const created = newDocument(
      resolved === HTML_NAMESPACE
        ? "application/xhtml+xml"
        : resolved === SVG_NAMESPACE
          ? "image/svg+xml"
          : "application/xml",
    );
    if (name !== "")
      qualifyName(resolved, name, failure("createDocument"), "element");
    if (doctype != null) appendTo(created, doctype);
    if (name !== "") appendTo(created, created.createElementNS(resolved, name));
    return created;
  }

  hasFeature(): boolean {
    return true;
  }
}

function ownerOf(implementation: DOMImplementation): SNDocument {
  const owner = owners.get(implementation);
  if (owner == null) throw new TypeError("Illegal invocation");
  return owner;
}

function implementationOf(owner: SNDocument): DOMImplementation {
  let found = implementations.get(owner);
  if (found == null) {
    found = new DOMImplementation(TOKEN);
    implementations.set(owner, found);
    owners.set(found, owner);
  }
  return found;
}

function rootOf(owner: SNDocument): SNElement | null {
  for (const child of documentNodes(owner))
    if (child instanceof SNElement) return child;
  return null;
}

function htmlChild(
  parent: SNElement | null,
  names: Array<string>,
): SNElement | null {
  if (
    parent == null ||
    slots(parent).namespaceURI !== HTML_NAMESPACE ||
    slots(parent).tag !== "html"
  )
    return null;
  for (const child of nodeTree.children(parent))
    if (
      child instanceof SNElement &&
      slots(child).namespaceURI === HTML_NAMESPACE &&
      names.includes(slots(child).tag)
    )
      return child;
  return null;
}

function titleOf(owner: SNDocument): SNElement | null {
  const root = rootOf(owner);
  if (root == null) return null;
  for (const found of [root, ...descendants(root)])
    if (
      slots(found).tag === "title" &&
      slots(found).namespaceURI === HTML_NAMESPACE
    )
      return found;
  return null;
}

function everything(owner: SNDocument): Array<SNElement> {
  const root = rootOf(owner);
  return root == null ? [] : [root, ...descendants(root)];
}

function query(
  owner: SNDocument,
  selector: string,
  method: string,
): Array<SNElement> {
  const root = rootOf(owner);
  if (root == null) return [];
  const found = queryAll(root, selector, method, "Document");
  return doesMatch(root, selector, method, "Document")
    ? [root, ...found]
    : found;
}

type Override = {
  get?: (owner: SNDocument) => unknown;
  set?: (owner: SNDocument, value: unknown) => void;
  value?: (owner: SNDocument, ...args: Array<unknown>) => unknown;
};

const SECONDARY: Record<string, Override> = {
  documentElement: { get: rootOf },
  scrollingElement: { get: viewportElement },
  firstElementChild: { get: rootOf },
  lastElementChild: { get: rootOf },
  childElementCount: { get: (owner) => (rootOf(owner) == null ? 0 : 1) },
  children: {
    get: (owner) =>
      cachedList(owner, "children", () =>
        elementCollection(() => {
          const root = rootOf(owner);
          return root == null ? [] : [root];
        }, true),
      ),
  },
  head: { get: (owner) => htmlChild(rootOf(owner), ["head"]) },
  body: { get: (owner) => htmlChild(rootOf(owner), ["body", "frameset"]) },
  defaultView: { get: () => null },
  URL: { get: (owner) => addresses.get(owner) ?? "about:blank" },
  documentURI: { get: (owner) => addresses.get(owner) ?? "about:blank" },
  compatMode: {
    get: (owner) =>
      documentMode(owner) === "quirks" ? "BackCompat" : "CSS1Compat",
  },
  activeElement: { get: (owner) => htmlChild(rootOf(owner), ["body"]) },
  cookie: { get: () => "", set: () => {} },
  referrer: { get: () => "" },
  title: {
    get: (owner) => {
      const found = titleOf(owner);
      return found == null
        ? ""
        : textOf(found)
            .replaceAll(/[\t\n\f\r ]+/g, " ")
            .trim();
    },
    set: (owner, value) => {
      const root = rootOf(owner);
      if (root == null || slots(root).namespaceURI !== HTML_NAMESPACE) return;
      const found = titleOf(owner);
      if (found != null) {
        found.textContent = String(value);
        return;
      }
      const head = htmlChild(root, ["head"]);
      if (head != null)
        element(owner, "title", head).textContent = String(value);
    },
  },
  hasFocus: { value: () => false },
  getSelection: { value: () => null },
  elementFromPoint: { value: () => null },
  caretPositionFromPoint: { value: () => null },
  caretRangeFromPoint: { value: () => null },
  execCommand: { value: () => false },
  getElementById: {
    value: (owner, id) =>
      everything(owner).find(
        (found) => slots(found).attributes.get("id") === String(id),
      ) ?? null,
  },
  querySelector: {
    value: (owner, selector) =>
      query(owner, String(selector), "querySelector")[0] ?? null,
  },
  querySelectorAll: {
    value: (owner, selector) =>
      nodeList(query(owner, String(selector), "querySelectorAll")),
  },
  getElementsByTagName: {
    value: (owner, name) =>
      cachedList(owner, `tag:${String(name)}`, () =>
        elementCollection(
          () =>
            everything(owner).filter(
              (found) =>
                name === "*" ||
                (slots(found).namespaceURI === HTML_NAMESPACE
                  ? slots(found).tag === String(name).toLowerCase()
                  : readOn(found, "tagName") === String(name)),
            ),
          true,
        ),
      ),
  },
  getElementsByClassName: {
    value: (owner, names) => {
      const wanted = String(names)
        .split(/[\t\n\f\r ]+/)
        .filter(Boolean);
      return cachedList(owner, `class:${String(names)}`, () =>
        elementCollection(
          () =>
            wanted.length === 0
              ? []
              : everything(owner).filter((found) =>
                  wanted.every((name) => classesOf(found).includes(name)),
                ),
          true,
        ),
      );
    },
  },
  getElementsByName: {
    value: (owner, name) =>
      cachedList(owner, `name:${String(name)}`, () =>
        nodeList(
          () =>
            everything(owner).filter(
              (found) =>
                slots(found).namespaceURI === HTML_NAMESPACE &&
                slots(found).attributes.get("name") === String(name),
            ),
          true,
        ),
      ),
  },
};

function branch(name: string, override: Override): void {
  const prototype = SNDocument.prototype;
  const original = Object.getOwnPropertyDescriptor(prototype, name);
  if (original == null) throw new Error(`no Document member ${name}`);
  if (override.value != null) {
    const main = original.value as (...args: Array<unknown>) => unknown;
    const secondary = override.value;
    const value = {
      [name](this: SNDocument, ...args: Array<unknown>): unknown {
        if (isMain(this, name)) return Reflect.apply(main, this, args);
        return (frameOverride(this, name)?.value ?? secondary)(this, ...args);
      },
    }[name];
    Object.defineProperty(value, "length", { value: main.length });
    Object.defineProperty(prototype, name, { ...original, value });
    return;
  }
  const { get, set } = override;
  const descriptor: PropertyDescriptor = {
    ...original,
    get(this: SNDocument): unknown {
      if (get == null || isMain(this, name)) return original.get?.call(this);
      return (frameOverride(this, name)?.get ?? get)(this);
    },
  };
  if (original.set != null)
    descriptor.set = function (this: SNDocument, value: unknown): void {
      if (set == null || isMain(this, name)) original.set?.call(this, value);
      else set(this, value);
    };
  Object.defineProperty(prototype, name, descriptor);
}

export function installDocuments(): void {
  for (const [name, override] of Object.entries(SECONDARY))
    branch(name, override);
  Object.defineProperty(SNDocument.prototype, "implementation", {
    configurable: true,
    enumerable: true,
    get(this: SNDocument): DOMImplementation {
      return implementationOf(this);
    },
  });
  for (const name of Object.getOwnPropertyNames(DOMImplementation.prototype))
    if (name !== "constructor")
      Object.defineProperty(DOMImplementation.prototype, name, {
        enumerable: true,
      });
  Object.defineProperty(DOMImplementation.prototype, Symbol.toStringTag, {
    configurable: true,
    value: "DOMImplementation",
  });
  for (const [name, length] of [
    ["createDocumentType", 3],
    ["createDocument", 2],
  ] as const)
    Object.defineProperty(
      Reflect.get(DOMImplementation.prototype, name),
      "length",
      { value: length },
    );
}

export function methodGlobals(): Record<string, unknown> {
  return {
    DocumentType: SNDocumentType,
    ProcessingInstruction: SNProcessingInstruction,
    DOMImplementation,
    XMLDocument: xmlDocument(),
    CDATASection: cdataSection(),
    ...viewTransitionGlobals,
    ...documentGlobals,
    ...rangeGlobals,
    ...highlightGlobals,
    ...observableGlobals,
    ...elementGlobals,
    ...sanitizerGlobals,
  };
}
