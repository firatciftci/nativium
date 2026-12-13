import { expect, it } from "vitest";
import { render } from "@nativium/svelte/headless";
import Html from "./fixtures/Html.svelte";

function byClass(app: ReturnType<typeof render>, name: string): HTMLElement {
  return app.find((element) =>
    (element.getAttribute("class") ?? "").split(" ").includes(name),
  );
}

it("renders {@html} between its neighbors and replaces it when the markup changes", async () => {
  const app = render(Html);
  const host = byClass(app, "host");
  expect(host.getHTML()).toBe(
    'before <b class="bold">bold</b> &amp; <i>it</i><!----> after',
  );
  expect(byClass(app, "icon").firstElementChild?.tagName).toBe("circle");
  app.tap(byClass(app, "swap"));
  expect(host.getHTML()).toBe(
    'before <span class="swapped">x</span><!--c--><!----> after',
  );
  app.tap(byClass(app, "clear"));
  expect(host.textContent).toBe("before  after");
  await app.destroy();
});

it("parses markup like a browser for innerHTML, outerHTML, and insertAdjacentHTML", async () => {
  const app = render(Html);
  const host = byClass(app, "host");
  host.innerHTML = "<p>a<p>b<table><td>c</table><br/>";
  expect(host.getHTML()).toBe(
    "<p>a</p><p>b</p><table><tbody><tr><td>c</td></tr></tbody></table><br>",
  );
  const [first] = host.querySelectorAll("p");
  first?.insertAdjacentHTML("beforebegin", "<em>0</em>");
  first?.insertAdjacentHTML("afterend", "<em>1</em>");
  first?.insertAdjacentHTML("beforeend", "<u>2</u>");
  expect(
    host.getHTML().startsWith("<em>0</em><p>a<u>2</u></p><em>1</em>"),
  ).toBe(true);
  first!.outerHTML = '<div class="swapped">&lt;ok&gt;</div>';
  expect(host.querySelector(".swapped")?.textContent).toBe("<ok>");
  expect(() =>
    first!.insertAdjacentHTML("middle" as InsertPosition, "x"),
  ).toThrow();
  const detached = document.createElement("div");
  detached.innerHTML = "<li>one<li>two";
  expect(detached.children.length).toBe(2);
  await app.destroy();
});
