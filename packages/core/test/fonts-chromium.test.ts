import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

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

const evaluate = Reflect.get(globalThis, "eval") as (source: string) => unknown;

afterAll(async () => {
  await browser.close();
});

function body(name: string): string {
  return readFileSync(
    new URL(`fixtures/fonts/${name}.js`, import.meta.url),
    "utf8",
  )
    .trim()
    .replace(/;$/u, "");
}

function inWindow(name: string): string {
  return `${body(name)}.then((value) => JSON.stringify(value))`;
}

function inWorker(name: string): string {
  const source = `${body(name)}.then((value) => postMessage(JSON.stringify(value)), (error) => postMessage(JSON.stringify({ fail: String(error) })));`;
  return `(async () => {
  const worker = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(source)}], { type: "text/javascript" })));
  const result = await new Promise((resolve) => {
    worker.onmessage = (event) => resolve(event.data);
    worker.onerror = (event) => event.preventDefault();
    setTimeout(() => resolve(JSON.stringify({ fail: "timeout" })), 15000);
  });
  worker.terminate();
  return result;
})()`;
}

async function compare(source: string): Promise<void> {
  await page.goto(ORIGIN);
  const expected: unknown = JSON.parse(String(await page.evaluate(source)));
  expect(expected).not.toHaveProperty("fail");
  const app = launch(Counter, { url: ORIGIN });
  try {
    expect(JSON.parse(String(await evaluate(source)))).toEqual(expected);
  } finally {
    await app.destroy();
  }
}

it("constructs script FontFaces and runs document.fonts as Chromium does", async () => {
  await compare(inWindow("faces"));
}, 30_000);

it("constructs script FontFaces and runs self.fonts in a worker as Chromium does", async () => {
  await compare(inWorker("faces"));
}, 30_000);

it("parses and serializes FontFace descriptors and sources as Chromium does", async () => {
  await compare(inWindow("details"));
}, 30_000);

it("parses and serializes FontFace descriptors and sources in a worker as Chromium does", async () => {
  await compare(inWorker("details"));
}, 30_000);

it("keeps CSS-connected faces in document.fonts as Chromium does", async () => {
  await compare(inWindow("css"));
}, 30_000);
