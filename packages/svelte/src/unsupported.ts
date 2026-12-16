import type {
  Namespace,
  StyleScope,
  Unsupported,
} from "@nativium/vite/integration";
import type { AST } from "svelte/compiler";
import {
  isSpan,
  isSupportedStyle,
  SPAN_PROPERTIES,
  unsupportedAttribute,
  unsupportedDeclarations,
  unsupportedElement,
  unsupportedRules,
  unsupportedTiming,
} from "@nativium/vite/integration";
import { parse } from "svelte/compiler";

const NAMESPACES: Record<string, Namespace> = { svg: "svg", math: "mathml" };

function* textFeatures(
  name: string,
  { data, start }: AST.Text,
  scope: StyleScope,
): Generator<Unsupported> {
  if (name === "style") yield* unsupportedDeclarations(data, scope, start);
  else if (
    scope === "span" &&
    SPAN_PROPERTIES.has(name) &&
    !isSupportedStyle(name, data, scope)
  )
    yield { kind: "css", feature: `${name}: ${data}`, start };
}

function* attributeFeatures(
  element: AST.RegularElement,
  namespace: Namespace,
): Generator<Unsupported> {
  let scope: StyleScope = "html";
  if (namespace === "svg") scope = isSpan(element.name) ? "span" : "svg";
  for (const attribute of element.attributes) {
    if (attribute.type !== "Attribute") continue;
    const name = attribute.name.toLowerCase();
    const parts = Array.isArray(attribute.value) ? attribute.value : [];
    const texts = parts.filter((part) => part.type === "Text");
    for (const text of texts) yield* textFeatures(name, text, scope);
    const value = parts.length === 1 ? (texts[0]?.data ?? null) : null;
    yield* namespacedFeatures(
      namespace,
      element.name,
      name,
      value,
      attribute.start,
    );
  }
}

function namespacedFeatures(
  namespace: Namespace,
  element: string,
  name: string,
  value: string | null,
  start: number,
): Array<Unsupported> {
  if (namespace === "html")
    return unsupportedAttribute(element, name, value, start);
  if (namespace === "svg")
    return unsupportedTiming(element, name, value, start);
  return [];
}

function* templateFeatures(
  node: unknown,
  namespace: Namespace = "html",
): Generator<Unsupported> {
  if (Array.isArray(node)) {
    for (const child of node) yield* templateFeatures(child, namespace);
    return;
  }
  if (node == null || typeof node !== "object") return;
  let inside = namespace;
  if ((node as { type?: unknown }).type === "RegularElement") {
    const element = node as AST.RegularElement;
    inside = NAMESPACES[element.name] ?? namespace;
    yield* unsupportedElement(element.name, inside, element.start);
    if (element.name === "foreignObject") inside = "html";
    yield* attributeFeatures(element, inside);
  }
  for (const [key, value] of Object.entries(node))
    if (key !== "attributes" && key !== "metadata")
      yield* templateFeatures(value, inside);
}

export function unsupported(
  code: string,
  filename: string,
): Array<Unsupported> {
  let root: AST.Root;
  try {
    root = parse(code, { modern: true, filename });
  } catch {
    return [];
  }
  const { css } = root;
  const rules = css == null ? [] : unsupportedRules(css.content.styles);
  return [
    ...rules.map((rule) => ({
      ...rule,
      start: (rule.start ?? 0) + (css?.content.start ?? 0),
    })),
    ...templateFeatures(root.fragment),
  ].toSorted((a, b) => (a.start ?? 0) - (b.start ?? 0));
}
