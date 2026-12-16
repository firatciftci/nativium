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

afterAll(async () => {
  await browser.close();
});

function inWorker(file: string): string {
  const body = readFileSync(
    new URL(`fixtures/worker-scope/${file}`, import.meta.url),
    "utf8",
  );
  const source = `${body.trim().replace(/;$/u, "")}.then((value) => postMessage(JSON.stringify(value)), (error) => postMessage(JSON.stringify({ fail: String(error) })));`;
  return `(async () => {
  const worker = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(source)}], { type: "text/javascript" })), { name: "probe" });
  const result = await new Promise((resolve) => {
    worker.onmessage = (event) => resolve(event.data);
    worker.onerror = (event) => event.preventDefault();
    setTimeout(() => resolve(JSON.stringify({ fail: "timeout" })), 5000);
  });
  worker.terminate();
  return result;
})()`;
}

async function compare(file: string): Promise<void> {
  const source = inWorker(file);
  const expected: unknown = JSON.parse(String(await page.evaluate(source)));
  expect(expected).not.toHaveProperty("fail");
  const app = render(Counter, { url: ORIGIN });
  try {
    expect(JSON.parse(String(await evaluate(source)))).toEqual(expected);
  } finally {
    await app.destroy();
  }
}

it("shapes a dedicated worker's global scope as Chromium does", async () => {
  await compare("shape.js");
}, 20_000);

it("runs worker animation frames, rejection events, error handlers, and WorkerLocation as Chromium does", async () => {
  await compare("behavior.js");
}, 20_000);

it("exposes navigator.connection and navigator.deviceMemory in a worker as Chromium does", async () => {
  await compare("navigator.js");
}, 20_000);

it("queries permissions from a worker as Chromium does", async () => {
  await compare("permissions.js");
}, 20_000);

it("exposes the sync, push, background fetch, and registration interfaces in a dedicated worker as Chromium does", async () => {
  await compare("sync.js");
}, 20_000);

it("constructs and clones QuotaExceededError as Chromium does, in a window and a worker", async () => {
  await compare("quota.js");
  const source = readFileSync(
    new URL("fixtures/worker-scope/quota.js", import.meta.url),
    "utf8",
  );
  const expected: unknown = await page.evaluate(source);
  const app = render(Counter, { url: ORIGIN });
  try {
    expect(await evaluate(source)).toEqual(expected);
  } finally {
    await app.destroy();
  }
}, 20_000);
