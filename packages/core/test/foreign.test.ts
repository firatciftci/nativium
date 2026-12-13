import { render } from "@nativium/svelte/headless";
import { expect, it } from "vitest";
import { installWindow } from "#dom/window";
import Foreign from "./fixtures/Foreign.svelte";

const MARKUP =
  '<svg viewBox="0 0 10 10"><a href="#x" id="sa" aria-label="s"><title>T</title><text>hi</text></a><style>.c{}</style><linearGradient id="lg"></linearGradient><foreignObject><a href="#y" id="ha">h</a><title>ht</title><svg><a id="inner" aria-label="i"></a></svg></foreignObject></svg><a id="after" href="#z" aria-label="z"></a>';

function describe(root: Element): Array<Array<unknown>> {
  return [...root.querySelectorAll("*")].map((element) => [
    element.tagName,
    element.namespaceURI,
    Object.prototype.toString.call(element),
    element instanceof SVGAElement,
    element instanceof HTMLAnchorElement,
  ]);
}

it("gives elements in Svelte's SVG templates the SVG namespace, as the HTML parser does", async () => {
  const app = render(Foreign);
  installWindow();
  const built = document.querySelector(".built");
  if (built == null) throw new Error("the component did not render");
  const parsed = document.createElement("div");
  parsed.innerHTML = MARKUP;
  expect(describe(built)).toEqual(describe(parsed));
  await app.destroy();
});
