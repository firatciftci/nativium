import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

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
const PROBE = String.raw`JSON.stringify(["a b", "", "1a", "a>", "a/b", "a\u0000", "é", "x-é", "_x", ":x", "a:b", "<div>", "DIV", "-x"].map((name) => {
  try {
    return [name, document.createElement(name).localName];
  } catch (error) {
    return [name, error.name, error.message];
  }
}))`;

afterAll(async () => {
  await browser.close();
});

it("validates createElement tag names as Chromium does", async () => {
  const expected = String(await page.evaluate(PROBE));
  const app = launch(Counter, { url: URL_ });
  try {
    expect(JSON.parse(String(evaluate(PROBE)))).toEqual(JSON.parse(expected));
  } finally {
    await app.destroy();
  }
});
