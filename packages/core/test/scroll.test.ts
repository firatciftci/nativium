import { render } from "@nativium/svelte/headless";
import { expect, it } from "vitest";
import { document } from "#renderer";
import Counter from "./fixtures/Counter.svelte";

it("scrolls every scroll container around the element into view", async () => {
  const app = render(Counter, { viewport: { width: 390, height: 844 } });
  const box = document.createElement("div");
  box.innerHTML =
    '<div style="height: 2000px"></div><div class="inner" style="height: 200px; overflow-y: auto"><div style="height: 1000px"></div><p class="target" style="height: 40px; margin: 0">Target</p><div style="height: 1000px"></div></div><div style="height: 2000px"></div>';
  document.body.append(box);
  const inner = app.find((element) => element.className === "inner");
  const target = app.find((element) => element.className === "target");
  const top = (): number => Math.round(target.getBoundingClientRect().top);

  target.scrollIntoView();
  app.settle();
  expect(inner.scrollTop).toBe(1000);
  expect(top()).toBe(0);

  target.scrollIntoView({ block: "center" });
  app.settle();
  expect(top()).toBe(402);
  expect(Math.round(inner.getBoundingClientRect().top)).toBe(322);

  target.scrollIntoView({ block: "nearest" });
  app.settle();
  expect(top()).toBe(402);

  target.scrollIntoView(false);
  app.settle();
  expect(top()).toBe(804);
  box.remove();
  await app.destroy();
});

it("keeps fixed boxes on the viewport and sticky boxes in their scrollport while scrolling", async () => {
  const app = render(Counter, { viewport: { width: 390, height: 844 } });
  const box = document.createElement("div");
  box.innerHTML = `<div class="bar" style="position: fixed; top: 0; left: 0; width: 100px; height: 40px"></div>
<div class="scroller" style="position: relative; width: 200px; height: 120px; margin-top: 60px; overflow: auto">
  <div style="height: 900px"><div class="escaped" style="position: fixed; top: 60px; left: 220px; width: 30px; height: 30px"></div></div>
  <div class="pinned" style="position: sticky; top: 0; height: 20px"></div>
  <div style="height: 300px"></div>
</div>
<div class="header" style="position: sticky; top: 10px; height: 30px"></div>
<div style="height: 3000px"></div>`;
  document.body.append(box);
  app.settle();
  const find = (name: string): HTMLElement =>
    app.find((element) => element.className === name);
  const top = (name: string): number =>
    Math.round(find(name).getBoundingClientRect().top);
  find("scroller").scrollTop = 1000;
  document.documentElement.scrollTop = 1000;
  app.settle();
  const late = document.createElement("div");
  late.setAttribute(
    "style",
    "position: fixed; top: 100px; left: 300px; width: 40px; height: 40px",
  );
  box.append(late);
  app.settle();
  expect([
    top("bar"),
    top("escaped"),
    Math.round(late.getBoundingClientRect().top),
    top("header"),
  ]).toEqual([0, 60, 100, 10]);
  expect(document.elementFromPoint(10, 5)).toBe(find("bar"));
  expect(document.elementFromPoint(230, 70)).toBe(find("escaped"));
  expect(document.elementFromPoint(310, 110)).toBe(late);
  document.documentElement.scrollTop = 0;
  app.settle();
  expect([
    top("pinned") - top("scroller"),
    top("header") - top("scroller"),
  ]).toEqual([0, 120]);
  box.remove();
  await app.destroy();
});
