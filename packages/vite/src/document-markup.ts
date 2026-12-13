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
