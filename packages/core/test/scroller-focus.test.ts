import { render } from "@nativium/svelte/headless";
import { expect, it } from "vitest";
import Title from "./fixtures/Title.svelte";

function box(mode: string, overflow: string): void {
  const scroller = document.createElement("div");
  scroller.className = `${mode} ${overflow}`;
  scroller.style.cssText = `width: 120px; height: 40px; overflow: ${overflow}; writing-mode: ${mode}`;
  const inner = document.createElement("div");
  inner.style.cssText = "width: 300px; height: 300px";
  scroller.append(inner);
  document.body.append(scroller);
}

it("makes overflowing scrollers keyboard-focusable in every writing mode, as Chromium does", async () => {
  const app = render(Title);
  for (const mode of ["horizontal-tb", "vertical-rl", "vertical-lr"])
    for (const overflow of ["auto", "scroll", "hidden"]) box(mode, overflow);
  app.settle();
  expect(
    app
      .focusOrder()
      .map((element) => element.getAttribute("class") ?? "")
      .filter((name) => name.includes("-")),
  ).toEqual([
    "horizontal-tb auto",
    "horizontal-tb scroll",
    "vertical-rl auto",
    "vertical-rl scroll",
    "vertical-lr auto",
    "vertical-lr scroll",
  ]);
  await app.destroy();
});
