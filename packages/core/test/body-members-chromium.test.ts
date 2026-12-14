import { render } from "@nativium/svelte/headless";
import { readFileSync } from "node:fs";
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

it("runs the body members probe as Chromium does", async () => {
  const source = `${readFileSync(
    new URL("fixtures/body/probe.js", import.meta.url),
    "utf8",
  )
    .trim()
    .replace(/;$/u, "")}.then((value) => JSON.stringify(value))`;
  const expected = String(await page.evaluate(source));
  const app = render(Counter, { url: URL_ });
  try {
    expect(JSON.parse(String(await evaluate(source)))).toEqual(
      JSON.parse(expected),
    );
  } finally {
    await app.destroy();
  }
}, 30_000);
