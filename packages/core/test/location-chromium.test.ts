import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const SOURCE = readFileSync(
  new URL("fixtures/navigation/location.js", import.meta.url),
  "utf8",
);
const server = createServer((_, response) => {
  response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  response.end("<!doctype html><html><body></body></html>");
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const evaluate = Reflect.get(globalThis, "eval") as (source: string) => unknown;

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

it("navigates when a script assigns to location, and keeps the object, as Chromium does", async () => {
  const browser = await chromium.connect(inject("chromium"));
  const page = await browser.newPage();
  await page.goto(`${origin}/`);
  const expected = JSON.parse(String(await page.evaluate(SOURCE))) as unknown;
  await browser.close();
  const app = launch(Counter, { url: `${origin}/` });
  try {
    expect(JSON.parse(String(await evaluate(SOURCE)))).toEqual(expected);
  } finally {
    await app.destroy();
  }
}, 60_000);
