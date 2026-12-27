import type { DefaultTreeAdapterTypes } from "parse5";
import { parse, serializeOuter } from "parse5";

type Node = DefaultTreeAdapterTypes.ChildNode;
type Element = DefaultTreeAdapterTypes.Element;
type Attributes = Array<[name: string, value: string]>;

export type DocumentModules = {
  renderer: string;
  stylesheet: string;
  linked: (href: string) => string | null;
  styled: (index: number) => string;
};

const ENV_KEY = /%(\S+?)%/g;
const VIEWPORT_SETTING = /([^\s,;=]+)\s*=\s*([^\s,;=]+)/g;

function childOf(
  parent: DefaultTreeAdapterTypes.ParentNode | undefined,
  name: string,
): Element | undefined {
  return parent?.childNodes.find(
    (node): node is Element => node.nodeName === name,
  );
}

function attributesOf(element: Element | undefined): Attributes {
  return (element?.attrs ?? []).map(({ name, value }) => [name, value]);
}

function attribute(element: Element, name: string): string | null {
  return element.attrs.find((entry) => entry.name === name)?.value ?? null;
}

function textOf(element: Element): string {
  const [text] = element.childNodes;
  return text != null && "value" in text ? text.value : "";
}

function isElement(node: Node): node is Element {
  return "tagName" in node;
}

function isStylesheet(element: Element): boolean {
  return (
    element.tagName === "link" &&
    (attribute(element, "rel") ?? "")
      .toLowerCase()
      .split(/\s+/)
      .includes("stylesheet")
  );
}

function isModuleScript(element: Element): boolean {
  return (
    element.tagName === "script" &&
    (attribute(element, "type") ?? "").trim().toLowerCase() === "module"
  );
}

function headOf(markup: string): Element | undefined {
  return childOf(childOf(parse(markup), "html"), "head");
}

export function withEnv(markup: string, env: Record<string, unknown>): string {
  return markup.replaceAll(ENV_KEY, (text, key: string) =>
    Object.hasOwn(env, key) ? String(env[key]) : text,
  );
}

export function headStyles(markup: string): Array<string> {
  return (headOf(markup)?.childNodes ?? [])
    .filter((node) => isElement(node) && node.tagName === "style")
    .map((node) => textOf(node as Element));
}

type Parts = {
  imports: Array<string>;
  steps: Array<string>;
  accepted: Array<[specifier: string, update: string]>;
  markup: string;
};

function flush(parts: Parts): void {
  if (parts.markup !== "")
    parts.steps.push(
      `head.insertAdjacentHTML("beforeend", ${JSON.stringify(parts.markup)});`,
    );
  parts.markup = "";
}

function created(node: Element, text: string): string {
  return `__sn_element(${JSON.stringify(node.tagName)}, ${JSON.stringify(attributesOf(node))}, ${text})`;
}

function addStyle(parts: Parts, node: Element, specifier: string): void {
  const name = `__sn_style${parts.accepted.length}`;
  flush(parts);
  parts.imports.push(`import ${name} from ${JSON.stringify(specifier)};`);
  parts.steps.push(`const ${name}_element = ${created(node, name)};`);
  parts.accepted.push([
    specifier,
    `${name}_element.textContent = module.default;`,
  ]);
}

function addMarkup(
  parts: Parts,
  node: Node,
  linked: DocumentModules["linked"],
): void {
  const href =
    isElement(node) && isStylesheet(node) ? attribute(node, "href") : null;
  const sheet = href == null ? null : linked(href);
  if (href != null && sheet != null) {
    const name = `__sn_sheet${parts.accepted.length}`;
    flush(parts);
    parts.imports.push(`import ${name} from ${JSON.stringify(sheet)};`);
    parts.steps.push(
      `const ${name}_url = new URL(${JSON.stringify(href)}, document.baseURI).href;`,
      `__sn_provide(${name}_url, ${name});`,
    );
    parts.accepted.push([sheet, `__sn_provide(${name}_url, module.default);`]);
  }
  parts.markup += serializeOuter(node);
}

function headParts(
  nodes: Array<Node>,
  { linked, styled }: DocumentModules,
): Parts {
  const parts: Parts = { imports: [], steps: [], accepted: [], markup: "" };
  let styles = 0;
  for (const node of nodes) {
    if (isElement(node) && node.tagName === "style") {
      addStyle(parts, node, styled(styles));
      styles += 1;
    } else if (
      isElement(node) &&
      node.tagName === "script" &&
      !isModuleScript(node)
    ) {
      flush(parts);
      parts.steps.push(`${created(node, JSON.stringify(textOf(node)))};`);
    } else addMarkup(parts, node, linked);
  }
  flush(parts);
  return parts;
}

export function documentSource(
  markup: string,
  modules: DocumentModules,
): string {
  const html = childOf(parse(markup), "html");
  const head = childOf(html, "head");
  const body = childOf(html, "body");
  const content = (body?.childNodes ?? [])
    .filter((node) => node.nodeName !== "script")
    .map((node) => serializeOuter(node))
    .join("")
    .trim();
  const { imports, steps, accepted } = headParts(
    head?.childNodes ?? [],
    modules,
  );
  imports.unshift(
    `import { body, document, head, html } from ${JSON.stringify(modules.renderer)};`,
  );
  if (accepted.length > 0)
    imports.push(
      `import { provideSheet as __sn_provide } from ${JSON.stringify(modules.stylesheet)};`,
    );
  const lines = [
    ...imports,
    `for (const [name, value] of ${JSON.stringify(attributesOf(html))}) html.setAttribute(name, value);`,
    `for (const [name, value] of ${JSON.stringify(attributesOf(head))}) head.setAttribute(name, value);`,
    "function __sn_element(tag, attributes, text) { const element = document.createElement(tag); for (const [name, value] of attributes) element.setAttribute(name, value); element.textContent = text; head.append(element); return element; }",
    ...steps,
    `for (const [name, value] of ${JSON.stringify(attributesOf(body))}) body.setAttribute(name, value);`,
  ];
  if (content !== "")
    lines.push(`body.innerHTML = ${JSON.stringify(content)};`);
  if (accepted.length > 0)
    lines.push(
      `if (import.meta.hot) import.meta.hot.accept(${JSON.stringify(accepted.map(([specifier]) => specifier))}, (modules) => { ${accepted
        .map(
          ([, update], index) =>
            `{ const module = modules[${index}]; if (module != null) { ${update} } }`,
        )
        .join(" ")} });`,
    );
  return lines.join("\n");
}

export function ignoredViewport(markup: string): Array<string> {
  const viewport = (headOf(markup)?.childNodes ?? [])
    .filter((node) => isElement(node))
    .findLast(
      (element) =>
        element.tagName === "meta" &&
        attribute(element, "name")?.toLowerCase() === "viewport",
    );
  const content =
    viewport == null ? "" : (attribute(viewport, "content") ?? "");
  return [...content.matchAll(VIEWPORT_SETTING)]
    .filter(([, key = "", value = ""]) => {
      const name = key.toLowerCase();
      if (name === "width") return value.toLowerCase() !== "device-width";
      return name === "initial-scale" && Number(value) !== 1;
    })
    .map(([, key, value]) => `${key}=${value}`);
}

type StartedModule = { source: string; hasNonce: boolean };

export function startedModules(markup: string): Array<StartedModule> {
  const started: Array<StartedModule> = [];
  const visit = (parent: DefaultTreeAdapterTypes.ParentNode): void => {
    for (const node of parent.childNodes) {
      if (!isElement(node)) continue;
      const source = isModuleScript(node) ? attribute(node, "src") : null;
      if (source == null) visit(node);
      else started.push({ source, hasNonce: attribute(node, "nonce") != null });
    }
  };
  visit(parse(markup));
  return started;
}

export function headScripts(markup: string): Array<string> {
  const scripts: Array<string> = [];
  const visit = (parent: DefaultTreeAdapterTypes.ParentNode): void => {
    for (const node of parent.childNodes) {
      if (!("tagName" in node)) continue;
      const [text] = node.childNodes;
      if (
        text != null &&
        "value" in text &&
        node.tagName === "script" &&
        node.attrs.some(
          ({ name, value }) => name === "type" && value === "module",
        ) &&
        node.attrs.every(({ name }) => name !== "src")
      )
        scripts.push(text.value);
      else visit(node);
    }
  };
  visit(parse(markup));
  return scripts;
}
