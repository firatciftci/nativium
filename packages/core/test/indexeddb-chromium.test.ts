import { render } from "@nativium/svelte/headless";
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const ORIGIN = "https://app.test/";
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
const shape = readFileSync(
  new URL("fixtures/indexeddb/shape.js", import.meta.url),
  "utf8",
)
  .trim()
  .replace(/;$/u, "");

afterAll(async () => {
  await browser.close();
});

async function compare(source: string): Promise<void> {
  const expected: unknown = await page.evaluate(source);
  expect(String(expected)).not.toContain('"fail"');
  const app = render(Counter, { url: ORIGIN });
  try {
    expect(await evaluate(source)).toEqual(expected);
  } finally {
    await app.destroy();
  }
}

it("shapes IndexedDB's interfaces as Chromium does", async () => {
  await compare(`${shape}.then((value) => JSON.stringify(value))`);
}, 20_000);

it("shapes IndexedDB's interfaces in a worker as Chromium does", async () => {
  const source = `${shape}.then((value) => postMessage(JSON.stringify(value)), (error) => postMessage(JSON.stringify({ fail: String(error) })));`;
  await compare(`(async () => {
  const worker = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(source)}], { type: "text/javascript" })));
  const result = await new Promise((resolve) => {
    worker.onmessage = (event) => resolve(event.data);
    setTimeout(() => resolve(JSON.stringify({ fail: "timeout" })), 5000);
  });
  worker.terminate();
  return result;
})()`);
}, 20_000);
