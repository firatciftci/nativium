import type { Definition, Member } from "webidl2";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { parse } from "webidl2";
import type { ChromiumSide, Item } from "./shared.ts";
import { bcdShipped, headless, load, oracle } from "./shared.ts";

type Namespace = "html" | "svg" | "mathml";
type Method = "type" | "tokens" | "feature" | "enumerated";
type Check =
  | { id: string; kind: "element"; namespace: Namespace; name: string }
  | { id: string; kind: "attribute"; tag: string; props: Array<string> }
  | {
      id: string;
      kind: "value";
      tag: string;
      attribute: string;
      value: string;
      method: Method;
      prop: string;
    }
  | { id: string; kind: "effect" };
export type HtmlPlan = { checks: Array<Check> };
type Observed = string | boolean | null | { effect: string };
type HtmlResult = Array<Observed>;
type Planned = Item & { check: Check; expected?: string };
type Compat = Record<string, unknown>;
type Bcd = {
  html: { elements: Record<string, Compat>; global_attributes: Compat };
};
type Reflection = { attribute: string; prop: string; tokens: boolean };
type Source = { tag: string; attribute: string; node: unknown; path?: string };

const NAMESPACES: Record<string, Namespace> = {
  SVG11: "svg",
  SVG2: "svg",
  "css-masking-1": "svg",
  "filter-effects-1": "svg",
  "svg-animations": "svg",
  "svg-paths": "svg",
  "mathml-core": "mathml",
};
const GLOBAL = "*";
const EFFECT = "effect ";
const NAME = /^[a-z][\da-z-]*$/;
const VALUE = /^[a-z][\d+a-z-]*$/i;
const cache: { planned?: Array<Planned> } = {};

function elementId(namespace: Namespace, name: string): string {
  return namespace === "html"
    ? `element:${name}`
    : `element:${namespace} ${name}`;
}

function keys(node: unknown): Array<string> {
  return typeof node === "object" && node != null
    ? Object.keys(node).filter((key) => key !== "__compat")
    : [];
}

const SPEC_ORDER: Record<string, number> = {
  "SVG11.json": 0,
  "SVG2.json": 2,
  "html.json": 3,
};

function rank(file: string): number {
  return SPEC_ORDER[file] ?? 1;
}

function jsonFiles(folder: string): Array<string> {
  return readdirSync(folder)
    .filter((file) => file !== "package.json" && file.endsWith(".json"))
    .toSorted((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

function webrefElements(): Array<{
  namespace: Namespace;
  name: string;
  interface: string;
  spec: string;
}> {
  const folder = path.join(oracle, "node_modules", "@webref", "elements");
  const out = new Map<
    string,
    { namespace: Namespace; name: string; interface: string; spec: string }
  >();
  for (const file of jsonFiles(folder)) {
    const spec = path.basename(file, ".json");
    const namespace = NAMESPACES[spec] ?? "html";
    const data = JSON.parse(readFileSync(path.join(folder, file), "utf8")) as {
      elements: Array<{ name: string; interface?: string }>;
    };
    for (const element of data.elements)
      out.set(`${namespace} ${element.name}`, {
        namespace,
        name: element.name,
        interface: element.interface ?? "HTMLElement",
        spec,
      });
  }
  return [...out.values()];
}

function reflection(member: Member): Reflection | null {
  if (member.type !== "attribute" || member.name == null) return null;
  const extAttr = (member.extAttrs ?? []).find((attribute) =>
    ["Reflect", "ReflectSetter", "ReflectURL"].includes(attribute.name),
  );
  if (extAttr == null) return null;
  const named = extAttr.rhs?.value;
  const type: unknown = Reflect.get(
    new Object(Reflect.get(member, "idlType")),
    "idlType",
  );
  return {
    attribute:
      typeof named === "string"
        ? named.replaceAll('"', "")
        : member.name.toLowerCase(),
    prop: member.name,
    tokens: type === "DOMTokenList",
  };
}

function idl(): Array<Definition> {
  const folder = path.join(oracle, "node_modules", "@webref", "idl");
  const files = readdirSync(folder).filter((file) => file.endsWith(".idl"));
  return files.flatMap((file) => {
    try {
      return parse(readFileSync(path.join(folder, file), "utf8"));
    } catch {
      return [];
    }
  });
}

function reflections(): (
  interfaceName: string,
  attribute: string,
) => Array<Reflection> {
  const own = new Map<string, Array<Reflection>>();
  const links = new Map<string, Array<string>>();
  const link = (from: string, to: string | null | undefined): void => {
    if (to != null) links.set(from, [...(links.get(from) ?? []), to]);
  };
  for (const definition of idl()) {
    if (definition.type === "includes" && definition.target != null)
      link(definition.target, definition.includes);
    link(definition.name, definition.inheritance);
    const reflected = (definition.members ?? []).flatMap(
      (member) => reflection(member) ?? [],
    );
    own.set(definition.name, [
      ...(own.get(definition.name) ?? []),
      ...reflected,
    ]);
  }
  return (interfaceName, attribute) => {
    const found: Array<Reflection> = [];
    const seen = new Set<string>();
    const visit = (current: string): void => {
      if (seen.has(current)) return;
      seen.add(current);
      const entries = own.get(current) ?? [];
      found.push(...entries.filter((entry) => entry.attribute === attribute));
      const next = links.get(current) ?? [];
      for (const parent of next) visit(parent);
    };
    visit(interfaceName);
    return found;
  };
}

function svelteValues(): (tag: string, attribute: string) => Array<string> {
  const file = path.join(oracle, "node_modules", "svelte", "elements.d.ts");
  const program = ts.createProgram([file], {
    noEmit: true,
    skipLibCheck: true,
    strict: true,
    lib: ["lib.es2024.d.ts", "lib.dom.d.ts"],
  });
  const checker = program.getTypeChecker();
  const declaration = program
    .getSourceFile(file)
    ?.statements.find(
      (statement): statement is ts.InterfaceDeclaration =>
        ts.isInterfaceDeclaration(statement) &&
        statement.name.text === "SvelteHTMLElements",
    );
  const symbol =
    declaration == null
      ? undefined
      : checker.getSymbolAtLocation(declaration.name);
  const elements =
    symbol == null ? undefined : checker.getDeclaredTypeOfSymbol(symbol);
  return (tag, attribute) => {
    const element =
      elements == null ? undefined : checker.getPropertyOfType(elements, tag);
    const property =
      element == null
        ? undefined
        : checker.getPropertyOfType(
            checker.getTypeOfSymbol(element),
            attribute,
          );
    if (property == null) return [];
    const type = checker.getTypeOfSymbol(property);
    const parts = type.isUnion() ? type.types : [type];
    return parts
      .filter((part) => part.isStringLiteral())
      .map((part) => part.value)
      .filter((value) => VALUE.test(value));
  };
}

function elementItems(bcd: Bcd): Array<Planned> {
  const out: Array<Planned> = [];
  for (const element of webrefElements()) {
    const id = elementId(element.namespace, element.name);
    out.push({
      id,
      bcd: `${element.namespace}.elements.${element.name}`,
      group: element.spec,
      expected: element.interface,
      check: {
        id,
        kind: "element",
        namespace: element.namespace,
        name: element.name,
      },
    });
  }
  for (const name of keys(bcd.html.elements)) {
    const id = elementId("html", name);
    out.push({
      id,
      bcd: `html.elements.${name}`,
      group: "bcd",
      check: { id, kind: "element", namespace: "html", name },
    });
  }
  return out;
}

function attributeSources(bcd: Bcd): Array<Source> {
  const out: Array<Source> = keys(bcd.html.global_attributes).map(
    (attribute) => ({
      tag: GLOBAL,
      attribute,
      node: bcd.html.global_attributes[attribute],
      path: `html.global_attributes.${attribute}`,
    }),
  );
  for (const tag of keys(bcd.html.elements)) {
    const element = bcd.html.elements[tag] ?? {};
    const names = keys(element);
    for (const attribute of names) {
      if (attribute.startsWith("type_")) continue;
      out.push({
        tag,
        attribute,
        node: element[attribute],
        path: `html.elements.${tag}.${attribute}`,
      });
    }
    if (names.some((name) => name.startsWith("type_")))
      out.push({ tag, attribute: "type", node: null });
  }
  return out.filter((source) => NAME.test(source.attribute));
}

function methodOf(source: Source, tokens: Reflection | undefined): Method {
  if (source.tag === "input" && source.attribute === "type") return "type";
  if (source.tag === "iframe" && source.attribute === "allow") return "feature";
  return tokens == null ? "enumerated" : "tokens";
}

function valuesOf(
  bcd: Bcd,
  source: Source,
  svelte: Array<string>,
): Map<string, string | undefined> {
  const values = new Map<string, string | undefined>();
  if (source.attribute === "type") {
    const types = keys(bcd.html.elements[source.tag]).filter((key) =>
      key.startsWith("type_"),
    );
    for (const key of types)
      values.set(key.slice(5), `html.elements.${source.tag}.${key}`);
  }
  for (const key of keys(source.node))
    if (VALUE.test(key)) values.set(key, `${source.path}.${key}`);
  for (const value of svelte)
    if (!values.has(value)) values.set(value, undefined);
  return values;
}

function attributeItems(
  bcd: Bcd,
  interfaces: Map<string, string>,
): Array<Planned> {
  const reflected = reflections();
  const svelte = svelteValues();
  const out: Array<Planned> = [];
  for (const source of attributeSources(bcd)) {
    const { tag, attribute } = source;
    const element = tag === GLOBAL ? "div" : tag;
    const found = reflected(
      tag === GLOBAL ? "HTMLElement" : (interfaces.get(tag) ?? "HTMLElement"),
      attribute,
    );
    const id = `attribute:${tag} ${attribute}`;
    out.push({
      id,
      ...(source.path != null && { bcd: source.path }),
      ...(tag !== GLOBAL && { parent: elementId("html", tag) }),
      check: {
        id,
        kind: "attribute",
        tag: element,
        props: found.map((entry) => entry.prop),
      },
    });
    const tokens = found.find((entry) => entry.tokens);
    const method = methodOf(source, tokens);
    const prop =
      (method === "tokens"
        ? tokens?.prop
        : found.find((entry) => !entry.tokens)?.prop) ?? "";
    const values = valuesOf(bcd, source, svelte(element, attribute));
    for (const [value, valuePath] of values) {
      const valueId = `attribute-value:${tag} ${attribute}=${value}`;
      out.push({
        id: valueId,
        ...(valuePath != null && { bcd: valuePath }),
        parent: id,
        check: {
          id: valueId,
          kind: "value",
          tag: element,
          attribute,
          value,
          method,
          prop,
        },
      });
    }
  }
  return out;
}

function plan(): Array<Planned> {
  if (cache.planned != null) return cache.planned;
  const bcd = load<Bcd>("@mdn/browser-compat-data");
  const elements = elementItems(bcd);
  const interfaces = new Map<string, string>();
  for (const { check, expected } of elements)
    if (
      expected != null &&
      check.kind === "element" &&
      check.namespace === "html"
    )
      interfaces.set(check.name, expected);
  const out = new Map<string, Planned>();
  for (const entry of [...elements, ...attributeItems(bcd, interfaces)])
    if (!out.has(entry.id)) out.set(entry.id, entry);
  cache.planned = [...out.values()];
  return cache.planned;
}

export function htmlPlan(): HtmlPlan {
  return { checks: plan().map((entry) => entry.check) };
}

export function styleOf(target: Element, names: Array<string>): string {
  const computed = getComputedStyle(target);
  return names.map((name) => computed.getPropertyValue(name)).join(" ");
}

export function htmlChromium(plan: HtmlPlan): HtmlResult {
  const namespaces: Record<Namespace, string> = {
    html: "http://www.w3.org/1999/xhtml",
    svg: "http://www.w3.org/2000/svg",
    mathml: "http://www.w3.org/1998/Math/MathML",
  };
  const math = document.createElementNS(namespaces.mathml, "math");
  document.body.append(math);
  const found = new Map<string, string>();
  const element = (namespace: Namespace, name: string): string => {
    const created = document.createElementNS(namespaces[namespace], name);
    if (namespace === "svg") return `${created.constructor.name}|`;
    (namespace === "mathml" && name !== "math" ? math : document.body).append(
      created,
    );
    const { display } = getComputedStyle(created);
    created.remove();
    return `${created.constructor.name}|${display}`;
  };
  const attribute = (tag: string, id: string, props: Array<string>): string => {
    const created = document.createElement(tag);
    const named = id.split(" ").at(-1) ?? "";
    const wanted = named === "class" ? "classname" : named.replaceAll("-", "");
    let prop = props.find((name) => Reflect.has(created, name)) ?? "";
    for (
      let proto: unknown = Object.getPrototypeOf(created);
      prop === "" && proto != null && proto !== Object.prototype;
      proto = Object.getPrototypeOf(proto)
    )
      prop =
        Object.getOwnPropertyNames(proto).find((name) =>
          [wanted, `${wanted}element`].includes(name.toLowerCase()),
        ) ?? "";
    found.set(`${tag} ${wanted}`, prop);
    return prop;
  };
  const feature = (value: string): boolean | null => {
    const policy: unknown = Reflect.get(document, "featurePolicy");
    if (typeof policy !== "object" || policy == null) return null;
    const features: unknown = Reflect.get(policy, "features");
    if (typeof features !== "function") return null;
    const list: unknown = Reflect.apply(features, policy, []);
    return Array.isArray(list) && list.includes(value);
  };
  const attached = <T extends Element>(
    target: T,
    read: (target: T) => string,
    parent: Element = document.body,
  ): string => {
    parent.append(target);
    try {
      return read(target);
    } finally {
      target.remove();
    }
  };
  const create = (
    tag: string,
    attributes: Record<string, string> = {},
    ...children: Array<Element>
  ): HTMLElement => {
    const created = document.createElement(tag);
    for (const [name, text] of Object.entries(attributes))
      created.setAttribute(name, text);
    created.append(...children);
    return created;
  };
  const inherited = (attribute: string, given: string): string => {
    const values: Record<string, [string, string]> = {
      autocorrect: ["on", "off"],
      spellcheck: ["true", "false"],
      translate: ["yes", "no"],
      draggable: ["true", "false"],
    };
    const [on = "", off = ""] = values[attribute] ?? [];
    const child = create("span", { [attribute]: given });
    const parent = create(
      "div",
      { [attribute]: given === on ? off : on },
      child,
    );
    return attached(parent, () => String(Reflect.get(child, attribute)));
  };
  const meta = (
    attributes: Record<string, string>,
    read: () => string,
  ): string => attached(create("meta", attributes), read, document.head);
  const cell = (tag: string, attributes: Record<string, string>): string => {
    const target = create(tag, attributes);
    const table = create(
      "table",
      {},
      create("tbody", {}, create("tr", {}, target)),
    );
    return attached(table, () =>
      styleOf(target, ["text-align", "vertical-align"]),
    );
  };
  const effect = (id: string): string | null => {
    const [kind = "", rest = ""] = id.split(/:(.*)/s, 2);
    const [tag = "", assignment = ""] = rest.split(" ", 2);
    const [attribute = "", given = ""] = assignment.split("=", 2);
    const key = `${kind}:${tag} ${attribute}`;
    switch (key) {
      case "attribute-value:* autocorrect":
      case "attribute-value:* spellcheck":
      case "attribute-value:* translate":
      case "attribute-value:* draggable": {
        return inherited(attribute, given);
      }
      case "attribute-value:* hidden": {
        return attached(create("div", { hidden: given }), (target) =>
          [
            String(Reflect.get(target, "hidden")),
            styleOf(target, ["display", "content-visibility"]),
          ].join(" "),
        );
      }
      case "attribute:* drawable": {
        const context = document.createElement("canvas").getContext("2d");
        return String(context != null && "drawElementImage" in context);
      }
      case "attribute:* exportparts": {
        const host = create("div");
        const outer = host.attachShadow({ mode: "open" });
        const middle = create("span", { exportparts: "inner: outer" });
        const sheet = create("style");
        sheet.textContent = "span::part(outer) { display: block; width: 5px }";
        outer.append(sheet, middle);
        const inner = create("i", { part: "inner" });
        middle.attachShadow({ mode: "open" }).append(inner);
        return attached(host, () => styleOf(inner, ["width"]));
      }
      case "attribute:* is": {
        const name = `x-gaps-${Math.random().toString(36).slice(2)}`;
        customElements.define(name, class extends HTMLButtonElement {}, {
          extends: "button",
        });
        const host = create("div");
        host.innerHTML = `<button is="${name}"></button>`;
        return String(
          host.firstElementChild?.constructor !== HTMLButtonElement,
        );
      }
      case "attribute-value:area shape": {
        const coords: Record<string, string> = {
          rect: "0,0,50,50",
          circle: "50,50,10",
          poly: "0,0,100,0,0,100",
          default: "",
        };
        const area = create("area", {
          href: "#a",
          shape: given,
          coords: coords[given] ?? "",
        });
        const map = create("map", { name: "gaps-map" }, area);
        const image = create("img", {
          usemap: "#gaps-map",
          src: "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==",
          style:
            "position: fixed; left: 0; top: 0; width: 100px; height: 100px",
        });
        const host = create("div", {}, image, map);
        return attached(host, () =>
          [
            [25, 25],
            [50, 50],
            [90, 90],
          ]
            .map(
              ([x = 0, y = 0]) =>
                document.elementFromPoint(x, y)?.localName ?? "",
            )
            .join(" "),
        );
      }
      case "attribute:body leftmargin":
      case "attribute:body rightmargin":
      case "attribute:body topmargin":
      case "attribute:body bottommargin": {
        document.body.setAttribute(attribute, "7");
        const margins = styleOf(document.body, [
          "margin-top",
          "margin-right",
          "margin-bottom",
          "margin-left",
        ]);
        document.body.removeAttribute(attribute);
        return margins;
      }
      case "attribute:tbody bgcolor":
      case "attribute:thead bgcolor":
      case "attribute:tfoot bgcolor": {
        const section = create(tag, { bgcolor: "red" });
        return attached(create("table", {}, section), () =>
          styleOf(section, ["background-color"]),
        );
      }
      case "attribute-value:form accept-charset": {
        return String(
          Reflect.get(
            create("form", { "accept-charset": given }),
            "acceptCharset",
          ),
        );
      }
      case "attribute:html xmlns": {
        const root = create("html", { xmlns: "http://www.w3.org/2000/svg" });
        return [
          root.namespaceURI,
          root.lookupNamespaceURI(null),
          root.isDefaultNamespace("http://www.w3.org/2000/svg"),
        ].join(" ");
      }
      case "attribute:meta charset": {
        return meta({ charset: "windows-1252" }, () => document.characterSet);
      }
      case "attribute-value:meta http-equiv": {
        const probe = create("div", { id: "gaps-probe" });
        const reads: Record<string, [string, () => string]> = {
          "content-language": [
            "fr",
            () => attached(probe, () => String(probe.matches(":lang(fr)"))),
          ],
          "content-security-policy": [
            "style-src 'none'",
            () => {
              const sheet = create("style");
              sheet.textContent = "#gaps-probe { width: 7px }";
              return attached(
                sheet,
                () => attached(probe, () => styleOf(probe, ["width"])),
                document.head,
              );
            },
          ],
          "content-type": [
            "text/html; charset=windows-1252",
            () => document.characterSet,
          ],
          "x-ua-compatible": ["IE=edge", () => document.compatMode],
        };
        const [content, read] = reads[given] ?? [];
        return content == null || read == null
          ? null
          : meta({ "http-equiv": given, content }, read);
      }
      case "attribute-value:meta name": {
        if (given !== "color-scheme") return null;
        return meta({ name: given, content: "dark" }, () =>
          styleOf(document.documentElement, ["color", "background-color"]),
        );
      }
      case "attribute-value:ol type": {
        const list = create("ol", { type: given }, create("li"));
        return attached(list, () => styleOf(list, ["list-style-type"]));
      }
      case "attribute-value:script type": {
        return String(HTMLScriptElement.supports(given));
      }
      case "attribute-value:table align": {
        const table = create("table", { align: given });
        return attached(table, () =>
          styleOf(table, ["float", "margin-left", "margin-right"]),
        );
      }
      case "attribute-value:table rules": {
        const target = create("td");
        const section = create("tbody", {}, create("tr", {}, target));
        const table = create("table", { rules: given }, section);
        return attached(table, () =>
          [table, section, target]
            .map((part) =>
              styleOf(part, [
                "border-collapse",
                "border-top-style",
                "border-left-style",
              ]),
            )
            .join(" / "),
        );
      }
      case "attribute-value:td align":
      case "attribute-value:td valign":
      case "attribute-value:th align": {
        return cell(tag, { [attribute]: given });
      }
      case "attribute-value:textarea wrap": {
        const area = create("textarea", { wrap: given });
        return attached(area, () =>
          styleOf(area, [
            "white-space-collapse",
            "text-wrap-mode",
            "overflow-wrap",
          ]),
        );
      }
      default: {
        return null;
      }
    }
  };
  const value = (check: Check & { kind: "value" }): boolean | null => {
    if (check.method === "feature") return feature(check.value);
    const created = document.createElement(check.tag);
    const prop =
      check.prop === ""
        ? (found.get(`${check.tag} ${check.attribute.replaceAll("-", "")}`) ??
          "")
        : check.prop;
    if (prop === "" || !Reflect.has(created, prop)) return null;
    if (check.method === "type") {
      Reflect.set(created, prop, check.value);
      return Reflect.get(created, prop) === check.value;
    }
    const list: unknown = Reflect.get(created, prop);
    if (check.method === "tokens" || list instanceof DOMTokenList)
      return list instanceof DOMTokenList ? list.supports(check.value) : null;
    created.setAttribute(check.attribute, "zz-invalid");
    const fallback: unknown = Reflect.get(created, prop);
    if (typeof fallback !== "string" || fallback === "zz-invalid") return null;
    created.setAttribute(check.attribute, check.value);
    const read: unknown = Reflect.get(created, prop);
    return (
      typeof read === "string" &&
      (read !== fallback || read.toLowerCase() === check.value.toLowerCase())
    );
  };
  const lasting = new Set([
    "attribute-value:meta http-equiv=content-language",
    "attribute-value:meta http-equiv=content-security-policy",
  ]);
  const observe = (check: Check): Observed => {
    try {
      const observed = effect(check.id);
      if (observed != null) return { effect: observed };
      if (check.kind === "effect") return null;
      if (check.kind === "element") return element(check.namespace, check.name);
      if (check.kind === "attribute")
        return attribute(check.tag, check.id, check.props);
      return value(check);
    } catch {
      return null;
    }
  };
  const results: HtmlResult = plan.checks.map((check) =>
    lasting.has(check.id) ? null : observe(check),
  );
  for (const id of lasting) {
    const index = plan.checks.findIndex((check) => check.id === id);
    const check = plan.checks[index];
    if (check != null) results[index] = observe(check);
  }
  return results;
}

function isShippedElement(
  check: Check & { kind: "element" },
  item: Item,
  name: string,
  expected = name,
): boolean {
  if (check.namespace === "mathml")
    return bcdShipped(item.bcd) ?? name === "MathMLElement";
  return name !== "" && name !== "HTMLUnknownElement" && name === expected;
}

function sideEntry(
  check: Check,
  item: Item,
  observed: Observed,
  seen: { props: Map<string, string>; shipped: Map<string, boolean> },
  expected?: string,
): { example: string | null; isShipped: boolean } {
  if (typeof observed === "object" && observed != null)
    return {
      example: `${EFFECT}${observed.effect}`,
      isShipped:
        bcdShipped(item.bcd) ?? seen.shipped.get(item.parent ?? "") ?? false,
    };
  if (check.kind === "element") {
    const [name = "", display = ""] = String(observed ?? "").split("|", 2);
    return {
      example: `${expected ?? name}|${display}`,
      isShipped: isShippedElement(check, item, name, expected),
    };
  }
  if (check.kind === "effect") return { example: null, isShipped: false };
  if (check.kind === "attribute") {
    const prop = typeof observed === "string" ? observed : "";
    seen.props.set(check.id, prop);
    return {
      example: prop === "" ? null : prop,
      isShipped: prop !== "" || (bcdShipped(item.bcd) ?? false),
    };
  }
  if (typeof observed === "boolean") {
    const prop =
      check.prop === "" ? seen.props.get(item.parent ?? "") : check.prop;
    return { example: `${check.method} ${prop ?? ""}`, isShipped: observed };
  }
  return {
    example: null,
    isShipped:
      bcdShipped(item.bcd) ?? seen.shipped.get(item.parent ?? "") ?? false,
  };
}

export function htmlSide(htmlPlan: HtmlPlan, result: HtmlResult): ChromiumSide {
  const items: Array<Item> = [];
  const chromium: Array<boolean> = [];
  const seen = {
    props: new Map<string, string>(),
    shipped: new Map<string, boolean>(),
  };
  for (const [index, { check, expected, ...item }] of plan().entries()) {
    if (htmlPlan.checks[index]?.id !== check.id)
      throw new Error(`the HTML plan changed at ${check.id}`);
    const { example, isShipped } = sideEntry(
      check,
      item,
      result[index] ?? null,
      seen,
      expected,
    );
    seen.shipped.set(check.id, isShipped);
    items.push(example == null ? item : { ...item, example });
    chromium.push(isShipped);
  }
  return { items, chromium };
}

function checkOf(item: Item): Check | null {
  const [kind = "", body = ""] = item.id.split(/:(.*)/s, 2);
  const [first = "", second = ""] = body.split(" ", 2);
  if (kind === "element")
    return second === ""
      ? { id: item.id, kind: "element", namespace: "html", name: first }
      : {
          id: item.id,
          kind: "element",
          namespace: first === "svg" ? "svg" : "mathml",
          name: second,
        };
  if (item.example == null) return null;
  if (item.example.startsWith(EFFECT)) return { id: item.id, kind: "effect" };
  const tag = first === GLOBAL ? "div" : first;
  if (kind === "attribute")
    return { id: item.id, kind: "attribute", tag, props: [item.example] };
  const [attribute = "", value = ""] = second.split("=", 2);
  const [method = "", prop = ""] = item.example.split(" ", 2);
  const methods: Array<Method> = ["type", "tokens", "feature", "enumerated"];
  return {
    id: item.id,
    kind: "value",
    tag,
    attribute,
    value,
    method: methods.find((known) => known === method) ?? "enumerated",
    prop,
  };
}

const UNOBSERVABLE: Record<string, boolean> = {
  "attribute-value:img sizes=auto": false,
  "attribute-value:meta http-equiv=accept-ch": false,
  "attribute-value:meta http-equiv=default-style": false,
  "attribute-value:meta http-equiv=refresh": false,
  "attribute-value:meta name=application-title": false,
  "attribute-value:meta name=referrer": false,
  "attribute-value:meta name=responsive-embedded-sizing": false,
  "attribute-value:meta name=text-scale": true,
  "attribute-value:meta name=theme-color": false,
  "attribute:object classid": false,
};
const UNANIMATED = new Set(["element:svg animateMotion", "element:svg mpath"]);

function coreResult(
  check: Check,
  observed: Observed,
  item: Item | undefined,
): boolean | null {
  if (check.kind === "effect")
    return (
      typeof observed === "object" &&
      observed != null &&
      `${EFFECT}${observed.effect}` === item?.example
    );
  if (check.kind === "attribute") return observed === check.props[0];
  if (check.kind === "value")
    return typeof observed === "boolean" ? observed : null;
  const [expected = "", display = ""] = (item?.example ?? "").split("|", 2);
  if (expected === "HTMLUnknownElement") return false;
  const [name = "", ours = ""] = (
    typeof observed === "string" ? observed : ""
  ).split("|", 2);
  return name === expected && ours === display && !UNANIMATED.has(check.id);
}

export async function htmlCore(
  items: Array<Item>,
): Promise<Record<string, boolean | null>> {
  await headless();
  const out: Record<string, boolean | null> = {};
  const checks: Array<Check> = [];
  for (const item of items) {
    const check = checkOf(item);
    if (check == null) out[item.id] = UNOBSERVABLE[item.id] ?? null;
    else checks.push(check);
  }
  const results = htmlChromium({ checks });
  const byId = new Map(items.map((item) => [item.id, item]));
  for (const [index, check] of checks.entries())
    out[check.id] = coreResult(
      check,
      results[index] ?? null,
      byId.get(check.id),
    );
  return out;
}
