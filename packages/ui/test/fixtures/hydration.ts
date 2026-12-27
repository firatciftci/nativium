import type { ReactElement } from "react";
import { createElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import "@nativium/ui";

function build(node: Node): ReactElement | string | null {
  if (!(node instanceof Element)) return node.textContent;
  const props: Record<string, string> = {};
  for (const { name, value } of node.attributes) props[name] = value;
  return createElement(
    node.localName,
    props,
    ...Array.from(node.childNodes, (child) => build(child)),
  );
}

export function render(markup: string): () => void {
  const template = document.createElement("template");
  template.innerHTML = markup;
  const app = createElement(
    "main",
    null,
    ...Array.from(template.content.childNodes, (node) => build(node)),
  );
  const root = document.createElement("div");
  root.innerHTML = renderToString(app);
  document.body.replaceChildren(root);
  return () => {
    hydrateRoot(root, app);
  };
}

Object.assign(globalThis, { render });
