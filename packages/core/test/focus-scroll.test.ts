import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import Counter from "./fixtures/Counter.svelte";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const app = render(Counter);
installWindow();

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(PHONE);
await page.setContent(
  `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
);

afterAll(async () => {
  await browser.close();
  await app.destroy();
});

function focusScroll(): Array<Array<number>> | null {
  document.querySelector("#focus-scroll")?.remove();
  const root = document.createElement("div");
  root.id = "focus-scroll";
  const block = "display:block;height:20px;padding:0;border:0";
  root.innerHTML = `<div style="height:3000px"></div><button class="far" style="${block}">far</button><div style="height:3000px"></div><div class="box" style="height:100px;overflow:auto"><div style="height:500px"></div><button class="inner" style="${block}">inner</button><div style="height:500px"></div></div><div style="height:3000px"></div>`;
  document.body.append(root);
  const far = root.querySelector<HTMLElement>(".far");
  const box = root.querySelector<HTMLElement>(".box");
  const inner = root.querySelector<HTMLElement>(".inner");
  if (far == null || box == null || inner == null) return null;
  scrollTo(0, 0);
  const base = root.getBoundingClientRect().top;
  scrollTo(0, base);
  const read = (): Array<number> => [
    Math.round(scrollY - base),
    Math.round(far.getBoundingClientRect().top),
    Math.round(box.scrollTop),
  ];
  const out: Array<Array<number>> = [];
  far.focus({ preventScroll: true });
  out.push(read());
  far.focus();
  out.push(read());
  scrollBy(0, 40);
  far.blur();
  far.focus();
  out.push(read());
  scrollBy(0, far.getBoundingClientRect().top - innerHeight + 10);
  far.blur();
  far.focus();
  out.push(read());
  scrollTo(0, base);
  box.scrollTop = 0;
  inner.focus();
  out.push(read());
  inner.blur();
  box.scrollTop = 0;
  inner.focus({ preventScroll: true });
  out.push(read());
  root.remove();
  scrollTo(0, 0);
  return out;
}

it("focus() scrolls the focused element into view like Chromium", async () => {
  const expected: unknown = await page.evaluate(
    `(${focusScroll.toString()})()`,
  );
  expect(focusScroll()).toEqual(expected);
});
