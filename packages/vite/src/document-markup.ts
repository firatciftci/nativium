import type { DefaultTreeAdapterTypes } from "parse5";
import { parse, serializeOuter } from "parse5";

type Element = DefaultTreeAdapterTypes.Element;
type Attributes = Array<[name: string, value: string]>;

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

export function documentSource(markup: string, renderer: string): string {
  const html = childOf(parse(markup), "html");
  const head = childOf(html, "head");
  const body = childOf(html, "body");
  const [title] = childOf(head, "title")?.childNodes ?? [];
  const content = (body?.childNodes ?? [])
    .filter((node) => node.nodeName !== "script")
    .map((node) => serializeOuter(node))
    .join("")
    .trim();
  const lines = [
    `import { body, document, html } from ${JSON.stringify(renderer)};`,
    `for (const [name, value] of ${JSON.stringify(attributesOf(html))}) html.setAttribute(name, value);`,
    `for (const [name, value] of ${JSON.stringify(attributesOf(body))}) body.setAttribute(name, value);`,
  ];
  if (title != null && "value" in title)
    lines.push(`document.title = ${JSON.stringify(title.value.trim())};`);
  if (content !== "")
    lines.push(`body.innerHTML = ${JSON.stringify(content)};`);
  return lines.join("\n");
}
