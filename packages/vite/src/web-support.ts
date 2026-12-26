import type { ChildNode, Root } from "postcss";
import {
  binding,
  SMIL_TAGS,
  SVG_INTERFACES,
  timeList,
} from "@nativium/core/internal/build";
import { parse } from "postcss";
import parser from "postcss-selector-parser";
import support from "./web-support.json" with { type: "json" };

export type Unsupported = {
  kind: "css" | "html";
  feature: string;
  start: number | undefined;
};
export type StyleScope = "html" | "svg" | "span";
export type Namespace = "html" | "svg" | "mathml";

export const UNSUPPORTED_CSS =
  "{feature} is not supported on iOS and Android yet, so the native app ignores it, while the web build still applies it.";

export const UNSUPPORTED_HTML =
  "{feature} is not supported on iOS and Android yet, so the native app treats it as unknown, while the web build still supports it.";

export const CUSTOM_MEDIA = "@custom-media";

export const UNSUPPORTED_CUSTOM_MEDIA =
  "@custom-media is not supported in browsers or in the native app yet, so its media query never matches. Only --ios, --android, --native, and --web work, and Nativium defines them for you.";

export const UNSUPPORTED: ReadonlySet<string> = new Set(support.unsupported);

const SHIPPED: ReadonlySet<string> = new Set(support.properties);

export const DESCRIPTORS = new Set([
  "font-face",
  "font-feature-values",
  "font-palette-values",
  "property",
  "counter-style",
  "page",
]);

const native = binding as {
  supports: (name: string, value: string) => boolean;
};

const SVG_ONLY = new Set(
  Object.keys(SVG_INTERFACES)
    .filter(
      (name) =>
        !["a", "foreignObject", "script", "style", "title"].includes(name),
    )
    .map((name) => name.toLowerCase()),
);

const SVG_SPANS = new Set(["tspan", "textpath"]);

export const SPAN_PROPERTIES = new Set([
  "writing-mode",
  "-webkit-writing-mode",
]);

const WIDE_KEYWORDS = new Set([
  "inherit",
  "initial",
  "unset",
  "revert",
  "revert-layer",
]);

export function isSupportedStyle(
  property: string,
  value: string,
  scope: StyleScope,
): boolean {
  const name = property.toLowerCase();
  if (!SHIPPED.has(name) || value.includes("var(")) return true;
  const plain = value.replace(/!\s*important\s*$/i, "").trim();
  if (scope === "span" && SPAN_PROPERTIES.has(name))
    return WIDE_KEYWORDS.has(plain.toLowerCase());
  return native.supports(name, plain);
}

export function isSpan(name: string): boolean {
  return SVG_SPANS.has(name.toLowerCase());
}

function simpleScope(node: parser.Node, parent: StyleScope): StyleScope {
  if (node.type === "tag") {
    if (isSpan(node.value)) return "span";
    return SVG_ONLY.has(node.value.toLowerCase()) ? "svg" : "html";
  }
  if (node.type === "nesting") return parent;
  if (
    node.type === "pseudo" &&
    node.value === ":global" &&
    node.nodes.length > 0
  )
    return listScope(node.nodes, parent);
  return "html";
}

function listScope(
  selectors: Array<parser.Selector>,
  parent: StyleScope,
): StyleScope {
  const scopes = selectors.map((selector): StyleScope => {
    const last = selector.nodes.findLastIndex(
      (node) => node.type === "combinator",
    );
    const subject = new Set(
      selector.nodes.slice(last + 1).map((node) => simpleScope(node, parent)),
    );
    if (subject.has("span")) return "span";
    return subject.has("svg") ? "svg" : "html";
  });
  if (scopes.includes("span")) return "span";
  return scopes.every((scope) => scope === "svg") ? "svg" : "html";
}

type Found = { id: string; feature: string; start: number };

function* selectorFeatures(
  selectors: Array<parser.Selector>,
  start: number,
): Generator<Found> {
  const nodes = selectors.flatMap((selector) => selector.nodes);
  for (const node of nodes) {
    const at = start + node.sourceIndex;
    if (node.type === "combinator") {
      const name = node.value.trim() === "" ? " " : node.value.trim();
      yield { id: `selector:${name}`, feature: name, start: at };
    }
    if (node.type !== "pseudo") continue;
    const name = `${node.value}${node.nodes.length === 0 ? "" : "()"}`;
    if (node.value !== ":global")
      yield { id: `selector:${name}`, feature: name, start: at };
    yield* selectorFeatures(node.nodes, start);
  }
}

function conditionNames(prelude: string): Array<string> {
  const names: Array<string> = [];
  for (const [, inner = ""] of prelude.matchAll(/\(([^()]*)\)/g)) {
    const colon = inner.indexOf(":");
    const parts =
      colon === -1 ? inner.split(/[<>=]+/) : [inner.slice(0, colon)];
    for (const part of parts) {
      const name = part.trim().toLowerCase();
      if (/^-?[a-z][a-z-]*$/.test(name))
        names.push(name.replace(/^(?:min|max)-/, ""));
    }
  }
  return names;
}

function selectorsOf(selector: string): {
  selectors: Array<parser.Selector>;
  columns: Array<number>;
} {
  const columns: Array<number> = [];
  const plain = selector.replaceAll("||", (_, at: number) => {
    columns.push(at);
    return "> ";
  });
  try {
    return { selectors: parser().astSync(plain).nodes, columns };
  } catch {
    return { selectors: [], columns };
  }
}

function* atRuleFeatures(
  name: string,
  params: string,
  start: number,
): Generator<Found> {
  yield { id: `at-rule:@${name}`, feature: `@${name}`, start };
  if (name !== "media" && name !== "container") return;
  for (const feature of conditionNames(params))
    yield {
      id: `${name}-feature:${feature}`,
      feature: `@${name} (${feature})`,
      start,
    };
}

function* nodeFeatures(
  node: ChildNode,
  scope: StyleScope,
): Generator<Unsupported> {
  const start = node.source?.start?.offset ?? 0;
  if (node.type === "decl") {
    const value = `${node.value}${node.important ? " !important" : ""}`;
    if (!isSupportedStyle(node.prop, value, scope))
      yield { kind: "css", feature: `${node.prop}: ${value}`, start };
    return;
  }
  if (node.type === "atrule") {
    const name = node.name.toLowerCase();
    yield* report("css", atRuleFeatures(name, node.params, start));
    if (DESCRIPTORS.has(name)) return;
    const children = node.nodes ?? [];
    for (const child of children) yield* nodeFeatures(child, scope);
    return;
  }
  if (node.type !== "rule") return;
  const { selectors, columns } = selectorsOf(node.selector);
  for (const column of columns)
    yield* report("css", [
      { id: "selector:||", feature: "||", start: start + column },
    ]);
  yield* report("css", selectorFeatures(selectors, start));
  const inside = listScope(selectors, scope);
  for (const child of node.nodes) yield* nodeFeatures(child, inside);
}

function report(
  kind: Unsupported["kind"],
  found: Iterable<Found>,
): Array<Unsupported> {
  const out: Array<Unsupported> = [];
  for (const { id, feature, start } of found)
    if (feature === CUSTOM_MEDIA || UNSUPPORTED.has(id))
      out.push({ kind, feature, start });
  return out;
}

export function unsupportedRules(css: string): Array<Unsupported> {
  let root: Root;
  try {
    root = parse(css);
  } catch {
    return [];
  }
  return root.nodes.flatMap((node) => [...nodeFeatures(node, "html")]);
}

export function unsupportedStylesheet(css: string): Array<Unsupported> {
  const features = new Set(unsupportedRules(css).map(({ feature }) => feature));
  return [...features].map((feature) => ({
    kind: "css",
    feature,
    start: undefined,
  }));
}

export function unsupportedDeclarations(
  style: string,
  scope: StyleScope,
  start: number,
): Array<Unsupported> {
  const out: Array<Unsupported> = [];
  let offset = 0;
  for (const part of style.split(";")) {
    const colon = part.indexOf(":");
    const property = part.slice(0, Math.max(0, colon)).trim();
    const value = part.slice(colon + 1).trim();
    if (colon > 0 && !isSupportedStyle(property, value, scope))
      out.push({
        kind: "css",
        feature: `${property}: ${value}`,
        start: start + offset + part.indexOf(property),
      });
    offset += part.length + 1;
  }
  return out;
}

export function unsupportedElement(
  name: string,
  namespace: Namespace,
  start: number,
): Array<Unsupported> {
  return report("html", [
    {
      id:
        namespace === "html"
          ? `element:${name}`
          : `element:${namespace} ${name}`,
      feature: `<${name}>`,
      start,
    },
  ]);
}

export function unsupportedAttribute(
  element: string,
  name: string,
  value: string | null,
  start: number,
): Array<Unsupported> {
  return report(
    "html",
    [element, "*"].flatMap((tag) => [
      {
        id: `attribute:${tag} ${name}`,
        feature: `<${element} ${name}>`,
        start,
      },
      ...(value == null
        ? []
        : [
            {
              id: `attribute-value:${tag} ${name}=${value.trim().toLowerCase()}`,
              feature: `<${element} ${name}="${value}">`,
              start,
            },
          ]),
    ]),
  );
}

export function unsupportedTiming(
  element: string,
  name: string,
  value: string | null,
  start: number,
): Array<Unsupported> {
  if (
    value == null ||
    !SMIL_TAGS.has(element) ||
    (name !== "begin" && name !== "end") ||
    timeList(value).isPlain
  )
    return [];
  return [{ kind: "css", feature: `<${element} ${name}="${value}">`, start }];
}
