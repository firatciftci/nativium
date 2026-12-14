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
function fixture(name: string): string {
  return readFileSync(
    new URL(`fixtures/file-system/${name}`, import.meta.url),
    "utf8",
  )
    .trim()
    .replace(/;$/u, "");
}

afterAll(async () => {
  await browser.close();
});

async function compare(source: string): Promise<void> {
  const expected: unknown = await page.evaluate(source);
  expect(String(expected)).not.toMatch(/"fail"|"THROWN"/u);
  const app = render(Counter, { url: ORIGIN });
  try {
    expect(JSON.parse(String(await evaluate(source)))).toEqual(
      JSON.parse(String(expected)),
    );
  } finally {
    await app.destroy();
  }
}

function inWorker(body: string): string {
  const source = `${body}.then((value) => postMessage(JSON.stringify(value)), (error) => postMessage(JSON.stringify({ fail: String(error) })));`;
  return `(async () => {
  const worker = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(source)}], { type: "text/javascript" })));
  const result = await new Promise((resolve) => {
    worker.onmessage = (event) => resolve(event.data);
    setTimeout(() => resolve(JSON.stringify({ fail: "timeout" })), 10000);
  });
  worker.terminate();
  return result;
})()`;
}

for (const name of ["shape", "behavior"]) {
  it(`runs the origin private file system ${name} probe in a window as Chromium does`, async () => {
    await compare(
      `${fixture(`${name}.js`)}.then((value) => JSON.stringify(value))`,
    );
  }, 30_000);

  it(`runs the origin private file system ${name} probe in a worker as Chromium does`, async () => {
    await compare(inWorker(fixture(`${name}.js`)));
  }, 30_000);
}
