import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import Empty from "./Empty.svelte";

const { context: PHONE, meta: META } = inject("phone");
const browser = await chromium.connect(inject("chromium"));
const tab = await browser.newPage(PHONE);

afterAll(async () => {
  await browser.close();
});

const FRAME = [
  "<style>body { margin: 5px } div { width: 30px; height: 20px }",
  ".abs { position: absolute; top: 40px; left: 15px }",
  ".fix { position: fixed; right: 10px; bottom: 5px }",
  ".pct { position: fixed; left: 50%; top: 25% }",
  ".rel { position: relative; margin-top: 30px; width: 100px; height: 60px }",
  ".inner { position: absolute; right: 0; bottom: 0 }</style>",
  "<div id=flow></div><div id=abs class=abs></div><div id=fix class=fix></div>",
  "<div id=pct class=pct></div><div id=rel class=rel><div id=inner class=inner></div></div>",
].join("");
const PAGE = `<p style="margin: 20px">MAIN</p><iframe style="border: 3px solid; padding: 4px; width: 250px; height: 180px" srcdoc="${FRAME.replaceAll('"', "&quot;")}"></iframe>`;

async function rects(): Promise<Array<string>> {
  const frame = document.querySelector("iframe");
  const inner = frame?.contentDocument;
  if (
    inner?.readyState !== "complete" ||
    inner.querySelector(":scope #flow") == null
  )
    await new Promise((resolve) => {
      frame?.addEventListener("load", resolve, { once: true });
    });
  return [...(frame?.contentDocument?.querySelectorAll("div[id]") ?? [])].map(
    (element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return `${element.id} ${x} ${y} ${width} ${height}`;
    },
  );
}

it("lays out positioned boxes inside a frame as Chromium does", async () => {
  await tab.setContent(
    `<!doctype html><html><head>${META}</head><body>${PAGE}</body></html>`,
  );
  const expected = await tab.evaluate(rects);
  const app = render(Empty);
  try {
    document.body.innerHTML = PAGE;
    expect(await rects()).toEqual(expected);
  } finally {
    await app.destroy();
  }
});
