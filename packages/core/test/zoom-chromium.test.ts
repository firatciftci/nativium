import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const URL_ = "https://app.test/";
const browser = await chromium.connect(inject("chromium"));
const context = await browser.newContext(PHONE);
const page = await context.newPage();
await page.route("https://app.test/**", async (route) =>
  route.fulfill({
    body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
    contentType: "text/html",
  }),
);
await page.goto(URL_);

const evaluate = Reflect.get(globalThis, "eval") as (source: string) => unknown;

afterAll(async () => {
  await browser.close();
});

const PROBE = `(() => {
  const host = document.createElement("div");
  host.style.position = "relative";
  host.innerHTML = '<div id="z" style="zoom: 2; width: 50px; height: 20px; padding: 2px; border: 1px solid; margin: 3px; overflow: auto"><div style="height: 100px; width: 80px"></div></div><div style="zoom: 1.5"><p id="n" style="zoom: 2; width: 10px; height: 4px; margin: 1px"></p></div>';
  document.body.append(host);
  const z = document.getElementById("z");
  const n = document.getElementById("n");
  const read = (element) => [element.offsetLeft, element.offsetTop, element.offsetWidth, element.offsetHeight, element.clientWidth, element.clientHeight, element.clientLeft, element.scrollWidth, element.scrollHeight, element.currentCSSZoom];
  const before = read(z);
  z.scrollTop = 10;
  const top = z.scrollTop;
  z.scrollTo(0, 20);
  const moved = z.scrollTop;
  z.scrollBy({ top: 5 });
  const by = z.scrollTop;
  const result = { before, top, moved, by, nested: read(n), rect: [z.getBoundingClientRect().width, n.getBoundingClientRect().height] };
  host.remove();
  return JSON.stringify(result);
})()`;

it("reports zoomed geometry as Chromium does", async () => {
  const expected = String(await page.evaluate(PROBE));
  const app = render(Counter, { url: URL_ });
  try {
    expect(JSON.parse(String(evaluate(PROBE)))).toEqual(JSON.parse(expected));
  } finally {
    await app.destroy();
  }
}, 30_000);
