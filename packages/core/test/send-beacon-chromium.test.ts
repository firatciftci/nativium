import type { AddressInfo } from "node:net";
import { Buffer } from "node:buffer";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const received: Array<Array<string | number | null>> = [];
const server = createServer((request, response) => {
  const chunks: Array<Buffer> = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    const body = Buffer.concat(chunks);
    if (
      request.url?.startsWith("/beacon") === true &&
      !/\?(?:fetch|beacon)$/u.test(request.url)
    )
      received.push([
        request.method ?? "",
        request.url,
        request.headers["content-type"] ?? null,
        body.length,
        body.toString("latin1").slice(0, 40),
      ]);
    response.writeHead(200, { "content-type": "text/html" });
    response.end(
      `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
    );
  });
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const ORIGIN = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
const SOURCE = `(() => {
  const attempt = (send) => { try { return send(); } catch (error) { return [error.name, error.message]; } };
  return JSON.stringify([
    attempt(() => navigator.sendBeacon()),
    attempt(() => navigator.sendBeacon("/beacon?empty")),
    attempt(() => navigator.sendBeacon("/beacon?text", "text")),
    attempt(() => navigator.sendBeacon("http://[bad", "x")),
    attempt(() => navigator.sendBeacon("ftp://example.com/x", "x")),
    attempt(() => navigator.sendBeacon("/beacon?large", "x".repeat(65536))),
    attempt(() => navigator.sendBeacon("/beacon?json", new Blob(["{}"], { type: "application/json" }))),
    attempt(() => navigator.sendBeacon("/beacon?form", new URLSearchParams("a=1"))),
    attempt(() => navigator.sendBeacon("/beacon?bytes", new Uint8Array(4))),
    attempt(() => navigator.sendBeacon("/beacon?number", 5)),
    attempt(() => navigator.sendBeacon("/beacon?object", { a: 1 })),
    attempt(() => navigator.sendBeacon("/beacon?stream", new ReadableStream())),
    attempt(() => Navigator.prototype.sendBeacon.call({}, "/beacon?illegal")),
  ]);
})()`;
const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(PHONE);
await page.goto(ORIGIN);

const evaluate = Reflect.get(globalThis, "eval") as (source: string) => unknown;

const BEACONS = 7;

async function delivered(): Promise<Array<Array<string | number | null>>> {
  for (let tries = 0; tries < 100 && received.length < BEACONS; tries++)
    await new Promise((resolve) => setTimeout(resolve, 50));
  const sorted = received.toSorted((first, second) =>
    String(first[1]).localeCompare(String(second[1])),
  );
  received.length = 0;
  return sorted;
}

afterAll(async () => {
  await browser.close();
  server.close();
});

it("sends beacons as keepalive POSTs with Chromium's bodies, types, quota, and errors", async () => {
  const expected: unknown = await page.evaluate(SOURCE);
  const expectedRequests = await delivered();
  expect(expectedRequests).toHaveLength(BEACONS);
  const app = launch(Counter, { url: ORIGIN });
  try {
    expect(JSON.parse(String(evaluate(SOURCE)))).toEqual(
      JSON.parse(String(expected)),
    );
    expect(await delivered()).toEqual(expectedRequests);
  } finally {
    await app.destroy();
  }
});

const QUOTA = `(async () => {
  const send = (size) => fetch("/beacon?fetch", { method: "POST", body: "x".repeat(size), keepalive: true }).then((response) => response.status, String);
  const beacon = (size) => navigator.sendBeacon("/beacon?beacon", "x".repeat(size));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 500));
  const seen = [];
  for (const attempt of [
    () => [send(65536)],
    () => [send(65537)],
    () => [send(40000), send(40000), send(20000)],
    () => [send(65536), send(1), send(0)],
    () => [beacon(40000), send(40000)],
    () => [send(40000), beacon(40000), beacon(20000)],
  ]) {
    seen.push(await Promise.all(attempt()));
    await settle();
  }
  return JSON.stringify(seen);
})()`;

it("shares one quota of 64 KiB between beacons and keepalive fetches, as Chromium does", async () => {
  const expected = JSON.parse(String(await page.evaluate(QUOTA))) as unknown;
  expect(expected).toContainEqual([200, "TypeError: Failed to fetch", 200]);
  const app = launch(Counter, { url: ORIGIN });
  try {
    expect(JSON.parse(String(await evaluate(QUOTA)))).toEqual(expected);
  } finally {
    await app.destroy();
  }
});
