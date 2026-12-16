import { render } from "@nativium/svelte/headless";
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const ORIGIN = "https://app.test/";
const SOURCE = `${readFileSync(
  new URL("fixtures/animation-effect/probe.js", import.meta.url),
  "utf8",
)
  .trim()
  .replace(/;$/u, "")}.then((value) => JSON.stringify(value))`;
const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(PHONE);
await page.route(`${ORIGIN}**`, async (route) =>
  route.fulfill({
    body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
    contentType: "text/html",
  }),
);
await page.goto(ORIGIN);

const evaluate = Reflect.get(globalThis, "eval") as (source: string) => unknown;

afterAll(async () => {
  await browser.close();
});

it("keeps the timing methods on AnimationEffect and reports overallProgress as Chromium does", async () => {
  const expected: unknown = await page.evaluate(SOURCE);
  const app = render(Counter, { url: ORIGIN });
  try {
    expect(JSON.parse(String(await evaluate(SOURCE)))).toEqual(
      JSON.parse(String(expected)),
    );
  } finally {
    await app.destroy();
  }
});
