import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import { launch } from "@nativium/core/headless";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const app = launch(() => null);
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

function scenario(): Array<number> {
  document.body.innerHTML = `<div style="height: 200px"></div><div class="scroller" style="height: 100px; overflow: auto"><div style="height: 300px"></div><div style="display: contents; overflow: auto"><div popover="manual" style="inset: auto; top: 400px; left: 0; margin: 0; height: 60px; overflow: auto"><div style="height: 100px"></div><button>Item</button></div></div><div style="height: 300px"></div></div><div style="height: 2000px"></div>`;
  document.querySelector<HTMLElement>("[popover]")?.showPopover();
  document.querySelector("button")?.scrollIntoView({ block: "center" });
  const scroller = document.querySelector(".scroller");
  const popover = document.querySelector("[popover]");
  return [
    Math.round(scrollY),
    Math.round(scroller?.scrollTop ?? -1),
    Math.round(popover?.scrollTop ?? -1),
  ];
}

it("scrolls only the scrollers of a top-layer element into view, as in Chromium", async () => {
  const expected = await page.evaluate(scenario);
  const actual = scenario();
  app.settle();
  expect(actual.slice(0, 2)).toEqual(expected.slice(0, 2));
  expect(actual[2]).toBeGreaterThan(0);
});
