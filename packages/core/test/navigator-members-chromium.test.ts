import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const ORIGIN = "https://app.test/";
const source = (name: string): string =>
  `${readFileSync(
    new URL(`fixtures/navigator-members/${name}.js`, import.meta.url),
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

it.each([
  [
    "shape",
    "exposes plugins, mimeTypes, pdfViewerEnabled, javaEnabled, and sendBeacon as Chromium does",
  ],
  ["keyboard", "exposes navigator.virtualKeyboard as Chromium does"],
  ["clipboard", "exposes the Clipboard interface as Chromium does"],
])("%s: %s", async (name) => {
  const SOURCE = source(name);
  const expected: unknown = await page.evaluate(SOURCE);
  const app = launch(Counter, { url: ORIGIN });
  try {
    expect(JSON.parse(String(await evaluate(SOURCE)))).toEqual(
      JSON.parse(String(expected)),
    );
  } finally {
    await app.destroy();
  }
});
