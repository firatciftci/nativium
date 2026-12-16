import { render } from "@nativium/svelte/headless";
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const ORIGIN = "https://app.test/";
const SOURCE = `${readFileSync(
  new URL("fixtures/geometry/matrix.js", import.meta.url),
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

function rounded(value: unknown): unknown {
  if (typeof value === "number") return Number(value.toPrecision(15));
  if (typeof value === "string")
    return value.replaceAll(/-?\d+\.\d+(?:e[+-]\d+)?/gu, (number) =>
      String(Number(Number(number).toPrecision(15))),
    );
  if (Array.isArray(value)) return value.map((item) => rounded(item));
  return value;
}

it("builds, parses, transforms, and serializes DOMMatrix as Chromium does", async () => {
  const expected = rounded(JSON.parse(String(await page.evaluate(SOURCE))));
  const app = render(Counter, { url: ORIGIN });
  try {
    expect(rounded(JSON.parse(String(await evaluate(SOURCE))))).toEqual(
      expected,
    );
  } finally {
    await app.destroy();
  }
});
