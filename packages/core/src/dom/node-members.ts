import type { SNChild } from "#renderer";
import {
  attributeName,
  createText,
  insertNode,
  nodesOf,
  nodeTree,
  parentOf,
  removeNode,
  replaceData,
  slots,
  SNCharacterData,
  SNDocument,
  SNDocumentType,
  SNElement,
  SNNode,
  SNProcessingInstruction,
  SNText,
  trustedAttribute,
  writeAttribute,
} from "#renderer";
import { DOMException } from "#web/events";
import { Attr, attrNamespace, createAttr } from "./attributes.ts";
import { rangesMerged, rangesSplit } from "./selection.ts";

const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";
const XMLNS_NAMESPACE = "http://www.w3.org/2000/xmlns/";

export function required(
  count: number,
  needed: number,
  method: string,
  owner: string,
): void {
  if (count < needed)
    throw new TypeError(
      `Failed to execute '${method}' on '${owner}': ${needed} argument${needed === 1 ? "" : "s"} required, but only ${count} present.`,
    );
}

function failure(method: string, owner: string): string {
  return `Failed to execute '${method}' on '${owner}': `;
}

const ATTRIBUTE_INVALID = /[\0\t\n\f\r />=]/;
const ELEMENT_INVALID = /[\0\t\n\f\r />]/;
const ELEMENT_TAIL = /[^\w\-.:\u{80}-\u{10FFFF}]/u;

export function invalidCharacter(
  name: string,
  isElement: boolean,
): string | null {
  if (!isElement) return ATTRIBUTE_INVALID.exec(name)?.[0] ?? null;
  const first = name[0] ?? "";
  if (/[a-z]/i.test(first)) return ELEMENT_INVALID.exec(name)?.[0] ?? null;
  if (!/[:_\u{80}-\u{10FFFF}]/u.test(first)) return first;
  return ELEMENT_TAIL.exec(name.slice(1))?.[0] ?? null;
}

export type QualifiedName = {
  namespace: string | null;
  prefix: string | null;
  localName: string;
};

function splitName(
  qualified: string,
  context: string,
  kind: string,
): QualifiedName {
  if (qualified === "")
    throw new DOMException(
      `${context}The qualified name provided is empty.`,
      "InvalidCharacterError",
    );
  const colon = qualified.indexOf(":");
  const prefix = colon === -1 ? null : qualified.slice(0, colon);
  const localName = qualified.slice(colon + 1);
  const fail = (problem: string): DOMException =>
    new DOMException(
      `${context}The qualified name provided ('${qualified}') ${problem}`,
      "InvalidCharacterError",
    );
  if (prefix === "") throw fail("has an empty namespace prefix.");
  const isElement = kind === "element";
  const invalid =
    (prefix == null ? null : invalidCharacter(prefix, isElement)) ??
    invalidCharacter(localName, isElement);
  if (localName === "") throw fail("has an empty local name.");
  if (invalid != null)
    throw fail(`contains the invalid character '${invalid}'.`);
  return { namespace: null, prefix, localName };
}

function isNamespaceValid(
  namespace: string | null,
  prefix: string | null,
  qualified: string,
): boolean {
  if (prefix != null && namespace == null) return false;
  if (prefix === "xml" && namespace !== XML_NAMESPACE) return false;
  return (
    (qualified === "xmlns" || prefix === "xmlns") ===
    (namespace === XMLNS_NAMESPACE)
  );
}

export function qualifyName(
  namespace: unknown,
  qualified: string,
  context: string,
  kind: "element" | "attribute" | "setAttribute",
): QualifiedName {
  const name = splitName(qualified, context, kind);
  const resolved = namespaceArgument(namespace);
  if (!isNamespaceValid(resolved, name.prefix, qualified))
    throw new DOMException(
      kind === "setAttribute"
        ? `${context}'${resolved ?? ""}' is an invalid namespace for attributes.`
        : `${context}The namespace URI provided ('${resolved ?? ""}') is not valid for the qualified name provided ('${qualified}').`,
      "NamespaceError",
    );
  return { ...name, namespace: resolved };
}

function checkAttributeName(name: string, context: string): void {
  if (name === "" || ATTRIBUTE_INVALID.test(name))
    throw new DOMException(
      `${context}The localName provided ('${name}') contains an invalid character.`,
      "InvalidCharacterError",
    );
}

function areAttributesEqual(left: SNElement, right: SNElement): boolean {
  const mine = slots(left).attributes;
  const theirs = slots(right).attributes;
  if (mine.size !== theirs.size) return false;
  for (const [name, value] of mine.entries()) {
    const namespace = mine.namespaces.get(name) ?? null;
    const prefix = name.indexOf(":");
    const localName =
      namespace != null && prefix > 0 ? name.slice(prefix + 1) : name;
    const found = theirs.find(namespace, localName);
    if (found == null || theirs.get(found) !== value) return false;
  }
  return true;
}

function isShallowEqual(
  left: SNNode | SNDocument,
  right: SNNode | SNDocument,
): boolean {
  if (left instanceof SNDocumentType && right instanceof SNDocumentType)
    return (
      left.name === right.name &&
      left.publicId === right.publicId &&
      left.systemId === right.systemId
    );
  if (left instanceof SNElement && right instanceof SNElement)
    return (
      left.namespaceURI === right.namespaceURI &&
      left.prefix === right.prefix &&
      left.localName === right.localName &&
      areAttributesEqual(left, right)
    );
  if (left instanceof Attr && right instanceof Attr)
    return (
      left.namespaceURI === right.namespaceURI &&
      left.localName === right.localName &&
      left.value === right.value
    );
  if (
    left instanceof SNProcessingInstruction &&
    right instanceof SNProcessingInstruction &&
    left.target !== right.target
  )
    return false;
  return (
    !(left instanceof SNCharacterData && right instanceof SNCharacterData) ||
    left.data === right.data
  );
}

function isEqual(
  left: SNNode | SNDocument,
  right: SNNode | SNDocument,
): boolean {
  if (left.nodeType !== right.nodeType || !isShallowEqual(left, right))
    return false;
  const mine = nodeTree.children(left);
  const theirs = nodeTree.children(right);
  return (
    mine.length === theirs.length &&
    mine.every((child, index) => {
      const other = theirs[index];
      return other != null && isEqual(child, other);
    })
  );
}

function textDescendants(
  node: SNNode,
  found: Array<SNText> = [],
): Array<SNText> {
  for (const child of nodesOf(node)) {
    if (child instanceof SNText) found.push(child);
    else if (child instanceof SNElement) textDescendants(child, found);
  }
  return found;
}

function indexIn(node: SNNode): number {
  let index = 0;
  for (
    let current = slots(node).prev;
    current != null;
    current = slots(current).prev
  )
    index += 1;
  return index;
}

function normalize(node: SNNode): void {
  for (const text of textDescendants(node)) {
    const { parent } = slots(text);
    if (parent == null) continue;
    let { length } = text;
    if (length === 0) {
      removeNode(text);
      continue;
    }
    const following: Array<SNText> = [];
    for (
      let current = slots(text).next;
      current instanceof SNText;
      current = slots(current).next
    )
      following.push(current);
    if (following.length === 0) continue;
    replaceData(text, length, 0, following.map((next) => next.data).join(""));
    for (const next of following) {
      rangesMerged(next, text, length, parent, indexIn(next));
      length += next.length;
    }
    for (const next of following) removeNode(next);
  }
}

function elementOf(node: SNNode | SNDocument): SNElement | null {
  if (node instanceof SNElement) return node;
  if (node instanceof SNDocument) return node.documentElement;
  if (node instanceof SNDocumentType || node.nodeType === 11) return null;
  if (node instanceof Attr) return node.ownerElement as SNElement | null;
  return nodeTree.element(node);
}

function namespacedAttributes(
  element: SNElement,
): Array<{ prefix: string | null; localName: string; value: string }> {
  const { attributes } = slots(element);
  const found: Array<{
    prefix: string | null;
    localName: string;
    value: string;
  }> = [];
  for (const [name, value] of attributes.entries()) {
    if (attributes.namespaces.get(name) !== XMLNS_NAMESPACE) continue;
    const colon = name.indexOf(":");
    found.push({
      prefix: colon === -1 ? null : name.slice(0, colon),
      localName: colon === -1 ? name : name.slice(colon + 1),
      value,
    });
  }
  return found;
}

function declaredNamespace(
  element: SNElement,
  prefix: string | null,
): string | undefined {
  for (const attribute of namespacedAttributes(element)) {
    const isMatch =
      attribute.prefix === "xmlns"
        ? attribute.localName === prefix
        : prefix == null && attribute.localName === "xmlns";
    if (isMatch) return attribute.value === "" ? undefined : attribute.value;
  }
  return undefined;
}

function locateNamespace(
  node: SNNode | SNDocument,
  prefix: string | null,
): string | null {
  if (!(node instanceof SNElement)) {
    const next = elementOf(node);
    return next == null ? null : locateNamespace(next, prefix);
  }
  if (prefix === "xml") return XML_NAMESPACE;
  if (prefix === "xmlns") return XMLNS_NAMESPACE;
  const { namespaceURI } = slots(node);
  if (namespaceURI != null && slots(node).prefix === prefix)
    return namespaceURI;
  const declared = declaredNamespace(node, prefix);
  if (declared != null) return declared;
  const parent = nodeTree.element(node);
  return parent == null ? null : locateNamespace(parent, prefix);
}

function locatePrefix(
  node: SNNode | SNDocument,
  namespace: string,
): string | null {
  const element = elementOf(node);
  if (element == null) return null;
  const { prefix } = slots(element);
  if (prefix != null && slots(element).namespaceURI === namespace)
    return prefix;
  for (const attribute of namespacedAttributes(element))
    if (attribute.prefix === "xmlns" && attribute.value === namespace)
      return attribute.localName;
  const parent = nodeTree.element(element);
  return parent == null ? null : locatePrefix(parent, namespace);
}

function splitText(text: SNText, offset: number): SNText {
  const { length } = text;
  if (offset > length)
    throw new DOMException(
      `${failure("splitText", "Text")}The offset ${offset} is larger than the Text node's length.`,
      "IndexSizeError",
    );
  const created = createText(text.data.slice(offset));
  const parent = parentOf(text);
  if (parent != null && !(parent instanceof SNDocument)) {
    insertNode(parent, created, slots(text).next);
    rangesSplit(text, created, offset, parent, indexIn(text));
  } else rangesSplit(text, created, offset, null, -1);
  replaceData(text, offset, length - offset, "");
  return created;
}

function wholeText(text: SNText): string {
  let first: SNNode = text;
  while (slots(first).prev instanceof SNText) first = slots(first).prev!;
  let data = "";
  for (
    let current: SNChild | null = first as SNText;
    current instanceof SNText;
    current = slots(current).next
  )
    data += current.data;
  return data;
}

function characterRange(
  node: SNCharacterData,
  offset: unknown,
  method: string,
): number {
  const start = Number(offset) >>> 0;
  if (start > node.length)
    throw new DOMException(
      `${failure(method, "CharacterData")}The offset ${start} is greater than the node's length (${node.length}).`,
      "IndexSizeError",
    );
  return start;
}

function attributeTarget(
  element: SNElement,
  value: unknown,
  method: string,
): Attr {
  if (!(value instanceof Attr))
    throw new TypeError(
      `${failure(method, "Element")}parameter 1 is not of type 'Attr'.`,
    );
  const owner = value.ownerElement;
  if (owner != null && owner !== element)
    throw new DOMException(
      `${failure(method, "Element")}The node provided is an attribute node that is already an attribute of another Element; attribute nodes must be explicitly cloned.`,
      "InUseAttributeError",
    );
  return value;
}

function namespaceArgument(value: unknown): string | null {
  return value == null || value === "" ? null : String(value);
}

export function method(
  owner: string,
  name: string,
  needed: number,
  run: (self: never, args: Array<unknown>) => unknown,
): PropertyDescriptor {
  const value = {
    [name](this: never, ...args: Array<unknown>): unknown {
      required(args.length, needed, name, owner);
      return run(this, args);
    },
  }[name];
  if (value == null) throw new Error(`no method ${name}`);
  Object.defineProperty(value, "length", { value: needed });
  return { configurable: true, enumerable: true, writable: true, value };
}

export function getter(get: (self: never) => unknown): PropertyDescriptor {
  return {
    configurable: true,
    enumerable: true,
    get(this: never): unknown {
      return get(this);
    },
  };
}

const PSEUDO_ATTRIBUTE = /\s*([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;

function pseudoAttributes(data: string): Map<string, string> {
  const found = new Map<string, string>();
  let position = 0;
  for (;;) {
    PSEUDO_ATTRIBUTE.lastIndex = position;
    const match = PSEUDO_ATTRIBUTE.exec(data);
    if (match == null) break;
    const [, name = "", double, single] = match;
    if (found.has(name)) return new Map<string, string>();
    found.set(name, decode(double ?? single ?? ""));
    position = PSEUDO_ATTRIBUTE.lastIndex;
  }
  return data.slice(position).trim() === "" ? found : new Map<string, string>();
}

function decode(value: string): string {
  return value
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

function writePseudo(
  instruction: SNProcessingInstruction,
  entries: Map<string, string>,
): void {
  instruction.data = [...entries]
    .map(
      ([name, value]) =>
        `${name}="${value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")}"`,
    )
    .join(" ");
}

function installInstructionMembers(): void {
  const owner = "ProcessingInstruction";
  Object.defineProperties(SNProcessingInstruction.prototype, {
    sheet: { configurable: true, enumerable: true, get: (): null => null },
    getAttribute: method(
      owner,
      "getAttribute",
      1,
      (self: SNProcessingInstruction, [name]) =>
        pseudoAttributes(self.data).get(String(name)) ?? null,
    ),
    getAttributeNames: method(
      owner,
      "getAttributeNames",
      0,
      (self: SNProcessingInstruction) => [
        ...pseudoAttributes(self.data).keys(),
      ],
    ),
    hasAttribute: method(
      owner,
      "hasAttribute",
      1,
      (self: SNProcessingInstruction, [name]) =>
        pseudoAttributes(self.data).has(String(name)),
    ),
    hasAttributes: method(
      owner,
      "hasAttributes",
      0,
      (self: SNProcessingInstruction) => pseudoAttributes(self.data).size > 0,
    ),
    setAttribute: method(
      owner,
      "setAttribute",
      2,
      (self: SNProcessingInstruction, [name, value]) => {
        const entries = pseudoAttributes(self.data);
        entries.set(String(name), String(value));
        writePseudo(self, entries);
      },
    ),
    removeAttribute: method(
      owner,
      "removeAttribute",
      1,
      (self: SNProcessingInstruction, [name]) => {
        const entries = pseudoAttributes(self.data);
        if (entries.delete(String(name))) writePseudo(self, entries);
      },
    ),
    toggleAttribute: method(
      owner,
      "toggleAttribute",
      1,
      (self: SNProcessingInstruction, [name, force]) => {
        const entries = pseudoAttributes(self.data);
        if (force !== true && entries.delete(String(name)))
          writePseudo(self, entries);
      },
    ),
  });
}

export function installNodeMembers(): void {
  installInstructionMembers();
  Object.defineProperties(SNNode.prototype, {
    isEqualNode: method(
      "Node",
      "isEqualNode",
      1,
      (self: SNNode, [other]) =>
        other != null && isEqual(self, other as SNNode),
    ),
    normalize: method("Node", "normalize", 0, (self: SNNode | SNDocument) => {
      normalize(self instanceof SNDocument ? self.documentElement : self);
    }),
    lookupPrefix: method("Node", "lookupPrefix", 1, (self: SNNode, [value]) => {
      const namespace = namespaceArgument(value);
      return namespace == null ? null : locatePrefix(self, namespace);
    }),
    lookupNamespaceURI: method(
      "Node",
      "lookupNamespaceURI",
      1,
      (self: SNNode, [value]) =>
        locateNamespace(self, namespaceArgument(value)),
    ),
    isDefaultNamespace: method(
      "Node",
      "isDefaultNamespace",
      1,
      (self: SNNode, [value]) =>
        locateNamespace(self, null) === namespaceArgument(value),
    ),
  });
  Object.defineProperties(SNCharacterData.prototype, {
    substringData: method(
      "CharacterData",
      "substringData",
      2,
      (self: SNCharacterData, [offset, count]) => {
        const start = characterRange(self, offset, "substringData");
        return self.data.slice(start, start + (Number(count) >>> 0));
      },
    ),
    appendData: method(
      "CharacterData",
      "appendData",
      1,
      (self: SNCharacterData, [data]) => {
        replaceData(self, self.length, 0, String(data));
      },
    ),
    insertData: method(
      "CharacterData",
      "insertData",
      2,
      (self: SNCharacterData, [offset, data]) => {
        replaceData(
          self,
          characterRange(self, offset, "insertData"),
          0,
          String(data),
        );
      },
    ),
    deleteData: method(
      "CharacterData",
      "deleteData",
      2,
      (self: SNCharacterData, [offset, count]) => {
        replaceData(
          self,
          characterRange(self, offset, "deleteData"),
          Number(count) >>> 0,
          "",
        );
      },
    ),
    replaceData: method(
      "CharacterData",
      "replaceData",
      3,
      (self: SNCharacterData, [offset, count, data]) => {
        replaceData(
          self,
          characterRange(self, offset, "replaceData"),
          Number(count) >>> 0,
          String(data),
        );
      },
    ),
  });
  Object.defineProperties(SNText.prototype, {
    splitText: method("Text", "splitText", 1, (self: SNText, [offset]) =>
      splitText(self, Number(offset) >>> 0),
    ),
    wholeText: {
      configurable: true,
      enumerable: true,
      get(this: SNText): string {
        return wholeText(this);
      },
    },
  });
  installAttributeMembers();
}

function installAttributeMembers(): void {
  const find = (
    element: SNElement,
    namespace: unknown,
    local: unknown,
  ): string | null =>
    slots(element).attributes.find(namespaceArgument(namespace), String(local));
  Object.defineProperties(SNElement.prototype, {
    getAttributeNS: method(
      "Element",
      "getAttributeNS",
      2,
      (self: SNElement, [namespace, local]) => {
        const name = find(self, namespace, local);
        return name == null ? null : (slots(self).attributes.get(name) ?? null);
      },
    ),
    hasAttributeNS: method(
      "Element",
      "hasAttributeNS",
      2,
      (self: SNElement, [namespace, local]) =>
        find(self, namespace, local) != null,
    ),
    removeAttributeNS: method(
      "Element",
      "removeAttributeNS",
      2,
      (self: SNElement, [namespace, local]) => {
        const name = find(self, namespace, local);
        if (name != null) writeAttribute(self, name, null);
      },
    ),
    setAttributeNS: method(
      "Element",
      "setAttributeNS",
      3,
      (self: SNElement, [namespace, qualified, value]) => {
        const name = qualifyName(
          namespace,
          String(qualified),
          failure("setAttributeNS", "Element"),
          "setAttribute",
        );
        const { attributes } = slots(self);
        const existing = attributes.find(name.namespace, name.localName);
        const key = existing ?? String(qualified);
        const text =
          name.namespace == null
            ? trustedAttribute(
                self,
                key,
                value,
                failure("setAttributeNS", "Element"),
              )
            : String(value);
        if (existing == null && name.namespace != null)
          attributes.setNamespace(key, name.namespace);
        writeAttribute(self, key, text);
      },
    ),
    getAttributeNode: method(
      "Element",
      "getAttributeNode",
      1,
      (self: SNElement, [value]) => {
        const name = attributeName(self, String(value));
        const { attributes } = slots(self);
        return attributes.has(name) ? attributes.node(name) : null;
      },
    ),
    getAttributeNodeNS: method(
      "Element",
      "getAttributeNodeNS",
      2,
      (self: SNElement, [namespace, local]) => {
        const name = find(self, namespace, local);
        return name == null ? null : slots(self).attributes.node(name);
      },
    ),
    setAttributeNode: method(
      "Element",
      "setAttributeNode",
      1,
      (self: SNElement, [value]) => {
        const attribute = attributeTarget(self, value, "setAttributeNode");
        if (attribute.namespaceURI == null)
          trustedAttribute(
            self,
            attribute.name,
            attribute.value,
            failure("setAttributeNode", "Element"),
          );
        return slots(self).attributes.adopt(attribute);
      },
    ),
    setAttributeNodeNS: method(
      "Element",
      "setAttributeNodeNS",
      1,
      (self: SNElement, [value]) => {
        const attribute = attributeTarget(self, value, "setAttributeNodeNS");
        if (attribute.namespaceURI == null)
          trustedAttribute(
            self,
            attribute.name,
            attribute.value,
            failure("setAttributeNodeNS", "Element"),
          );
        return slots(self).attributes.adopt(attribute);
      },
    ),
    removeAttributeNode: method(
      "Element",
      "removeAttributeNode",
      1,
      (self: SNElement, [value]) => {
        if (!(value instanceof Attr))
          throw new TypeError(
            `${failure("removeAttributeNode", "Element")}parameter 1 is not of type 'Attr'.`,
          );
        if (value.ownerElement !== self)
          throw new DOMException(
            `${failure("removeAttributeNode", "Element")}The node provided is owned by another element.`,
            "NotFoundError",
          );
        writeAttribute(self, value.name, null);
        return value;
      },
    ),
  });
  Object.defineProperties(SNDocument.prototype, {
    createAttribute: method(
      "Document",
      "createAttribute",
      1,
      (self: SNDocument, [value]) => {
        const name = String(value);
        checkAttributeName(name, failure("createAttribute", "Document"));
        return createAttr(
          slots(self).contentType === "text/html" ? name.toLowerCase() : name,
          null,
          null,
        );
      },
    ),
    createAttributeNS: method(
      "Document",
      "createAttributeNS",
      2,
      (_self: SNDocument, [namespace, qualified]) => {
        const name = qualifyName(
          namespace,
          String(qualified),
          failure("createAttributeNS", "Document"),
          "attribute",
        );
        return createAttr(String(qualified), name.namespace, name.prefix);
      },
    ),
  });
}

export function cloneAttribute(attribute: Attr): Attr {
  const { namespace, prefix } = attrNamespace(attribute);
  return createAttr(attribute.name, namespace, prefix, attribute.value);
}
