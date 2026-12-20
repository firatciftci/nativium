import type { SNNode } from "#renderer";
import {
  documentNodes,
  nodesOf,
  slots,
  SNComment,
  SNDocument,
  SNDocumentType,
  SNElement,
  SNProcessingInstruction,
  SNText,
  templateContent,
  VOID_TAGS,
} from "#renderer";
import { HTML_NAMESPACE } from "./interfaces.ts";

export const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";
export const XMLNS_NAMESPACE = "http://www.w3.org/2000/xmlns/";

type XMLDeclaration = { encoding: string | null; standalone: boolean | null };

const declarations = new WeakMap<SNDocument, XMLDeclaration>();

export function setDeclaration(
  owner: SNDocument,
  declaration: XMLDeclaration,
): void {
  declarations.set(owner, declaration);
}

export function declarationOf(owner: SNDocument): XMLDeclaration | undefined {
  return declarations.get(owner);
}

const LEGACY_VOID = new Set([
  "basefont",
  "bgsound",
  "frame",
  "keygen",
  "param",
]);

class Scope {
  readonly prefixes: Map<string, string | null>;
  readonly lists: Map<string | null, Array<string>>;
  readonly counter: { next: number };

  constructor(parent?: Scope) {
    this.prefixes = new Map(parent?.prefixes ?? [["xml", XML_NAMESPACE]]);
    this.lists = new Map(
      [...(parent?.lists ?? [[XML_NAMESPACE, ["xml"]]])].map(
        ([namespace, list]) => [namespace, [...list]],
      ),
    );
    this.counter = parent?.counter ?? { next: 1 };
  }

  add(prefix: string, namespace: string | null): void {
    this.prefixes.set(prefix, namespace);
    const list = this.lists.get(namespace) ?? [];
    list.push(prefix);
    this.lists.set(namespace, list);
  }

  isBound(prefix: string, namespace: string | null): boolean {
    return this.prefixes.has(prefix) && this.prefixes.get(prefix) === namespace;
  }

  preferred(namespace: string, preferred: string | null): string | null {
    if (preferred != null && this.isBound(preferred, namespace))
      return preferred;
    const candidates = this.lists.get(namespace) ?? [];
    for (const candidate of candidates.toReversed())
      if (this.isBound(candidate, namespace)) return candidate;
    return preferred != null && !this.prefixes.has(preferred)
      ? preferred
      : null;
  }

  generate(namespace: string): string {
    let prefix = `ns${this.counter.next++}`;
    while (this.prefixes.has(prefix)) prefix = `ns${this.counter.next++}`;
    this.add(prefix, namespace);
    return prefix;
  }
}

function escapeText(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function escapeAttribute(text: string): string {
  return escapeText(text)
    .replaceAll('"', "&quot;")
    .replaceAll("\t", "&#9;")
    .replaceAll("\n", "&#10;")
    .replaceAll("\r", "&#13;");
}

type Attribute = {
  prefix: string | null;
  localName: string;
  namespace: string | null;
  value: string;
};

function attributesOf(element: SNElement): Array<Attribute> {
  const { attributes } = slots(element);
  return [...attributes.entries()].map(([name, value]) => {
    const namespace = attributes.namespaces.get(name) ?? null;
    const colon = name.indexOf(":");
    const prefix = namespace != null && colon > 0 ? name.slice(0, colon) : null;
    return {
      prefix,
      localName: prefix == null ? name : name.slice(colon + 1),
      namespace,
      value,
    };
  });
}

function declare(prefix: string | null, namespace: string | null): string {
  return ` ${prefix == null ? "xmlns" : `xmlns:${prefix}`}="${escapeAttribute(namespace ?? "")}"`;
}

function serializeElement(
  element: SNElement,
  inherited: string | null,
  parent: Scope,
): string {
  const scope = new Scope(parent);
  const local = new Set<string>();
  const attributes = attributesOf(element);
  let localDefault: string | null = null;
  for (const attribute of attributes) {
    if (attribute.namespace !== XMLNS_NAMESPACE) continue;
    if (attribute.prefix == null) {
      localDefault = attribute.value;
      continue;
    }
    const definition = attribute.value === "" ? null : attribute.value;
    if (
      definition === XML_NAMESPACE ||
      scope.isBound(attribute.localName, definition)
    )
      continue;
    scope.add(attribute.localName, definition);
    local.add(attribute.localName);
  }
  const { namespaceURI: namespace, tag: localName } = slots(element);
  let context = inherited;
  let isDefaultIgnored = false;
  let name = localName;
  let markup = "";
  const adopted = localDefault === "" ? null : localDefault;
  if (namespace === inherited) {
    isDefaultIgnored = localDefault != null;
    if (namespace === XML_NAMESPACE) name = `xml:${localName}`;
  } else {
    let { prefix } = slots(element);
    const candidate =
      namespace == null ? null : scope.preferred(namespace, prefix);
    if (candidate != null && scope.isBound(candidate, namespace)) {
      name = `${candidate}:${localName}`;
      if (localDefault != null && localDefault !== XML_NAMESPACE)
        context = adopted;
    } else if (prefix != null && namespace != null) {
      if (local.has(prefix)) prefix = scope.generate(namespace);
      else scope.add(prefix, namespace);
      name = `${prefix}:${localName}`;
      markup = declare(prefix, namespace);
      if (localDefault != null) context = adopted;
    } else if (localDefault == null || localDefault !== namespace) {
      isDefaultIgnored = true;
      context = namespace;
      markup = declare(null, namespace);
    } else context = namespace;
  }
  for (const attribute of attributes) {
    const { namespace: space, prefix, localName: attributeLocal } = attribute;
    let qualified = attributeLocal;
    if (space === XMLNS_NAMESPACE) {
      if (
        attribute.value === XML_NAMESPACE ||
        (prefix == null && isDefaultIgnored)
      )
        continue;
      if (prefix != null) qualified = `xmlns:${attributeLocal}`;
    } else if (space != null) {
      let candidate = scope.preferred(space, prefix);
      if (candidate == null) {
        candidate = scope.generate(space);
        markup += declare(candidate, space);
      } else if (!scope.isBound(candidate, space)) {
        scope.add(candidate, space);
        markup += declare(candidate, space);
      }
      qualified = `${candidate}:${attributeLocal}`;
    }
    markup += ` ${qualified}="${escapeAttribute(attribute.value)}"`;
  }
  const source =
    namespace === HTML_NAMESPACE && localName === "template"
      ? (templateContent(element) ?? element)
      : element;
  const children = [...nodesOf(source)];
  if (children.length === 0) {
    if (namespace !== HTML_NAMESPACE) return `<${name}${markup}/>`;
    if (VOID_TAGS.has(localName) || LEGACY_VOID.has(localName))
      return `<${name}${markup} />`;
  }
  const inner = children
    .map((child) => serializeNode(child, context, scope))
    .join("");
  return `<${name}${markup}>${inner}</${name}>`;
}

function serializeDoctype(doctype: SNDocumentType): string {
  const { name, publicId, systemId } = doctype;
  const external =
    publicId === ""
      ? systemId === ""
        ? ""
        : ` SYSTEM "${systemId}"`
      : ` PUBLIC "${publicId}"${systemId === "" ? "" : ` "${systemId}"`}`;
  return `<!DOCTYPE ${name}${external}>`;
}

function serializeNode(
  node: SNNode | SNDocument,
  inherited: string | null,
  scope: Scope,
): string {
  if (node instanceof SNElement)
    return serializeElement(node, inherited, scope);
  if (node instanceof SNText)
    return slots(node).kind === "cdata"
      ? `<![CDATA[${node.data}]]>`
      : escapeText(node.data);
  if (node instanceof SNComment) return `<!--${node.data}-->`;
  if (node instanceof SNProcessingInstruction)
    return `<?${node.target} ${node.data}?>`;
  if (node instanceof SNDocumentType) return serializeDoctype(node);
  if (node instanceof SNDocument) {
    const declaration = declarations.get(node);
    const prolog =
      declaration == null
        ? ""
        : `<?xml version="1.0"${declaration.encoding == null ? "" : ` encoding="${declaration.encoding}"`}${declaration.standalone == null ? "" : ` standalone="${declaration.standalone ? "yes" : "no"}"`}?>`;
    return `${prolog}${[...documentNodes(node)].map((child) => serializeNode(child, inherited, scope)).join("")}`;
  }
  return [...nodesOf(node)]
    .map((child) => serializeNode(child, inherited, scope))
    .join("");
}

export function xmlMarkup(node: SNNode | SNDocument): string {
  return serializeNode(node, null, new Scope());
}
