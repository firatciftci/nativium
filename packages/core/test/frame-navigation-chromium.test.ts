import type { AddressInfo } from "node:net";
import { render } from "@nativium/svelte/headless";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

const LISTENERS =
  "addEventListener('DOMContentLoaded', () => parent.log.push([NAME + ' dcl'])); addEventListener('load', (e) => parent.log.push([NAME + ' load', e.target === document])); addEventListener('pageshow', (e) => parent.log.push([NAME + ' pageshow', e.persisted, e.target === document])); addEventListener('pagehide', (e) => parent.log.push([NAME + ' pagehide', e.persisted])); addEventListener('beforeunload', () => parent.log.push([NAME + ' beforeunload'])); document.addEventListener('visibilitychange', () => parent.log.push([NAME + ' vis', document.visibilityState])); document.addEventListener('readystatechange', () => parent.log.push([NAME + ' ready', document.readyState]));";

function page(name: string): string {
  return `<!doctype html><title>${name}</title><script>var NAME = "${name}"; (parent.log ?? []).push([NAME + ' script', typeof oldVar, typeof aVar, document.readyState, navigation.entries().length, navigation.activation && navigation.activation.navigationType, document.referrer.replace(location.origin, '')]); ${LISTENERS} var aVar = 1;</script><p id=p>${name}</p>`;
}

const PAGES: Record<string, string> = {
  "/a.html": page("a"),
  "/b.html": page("b"),
  "/c.html": page("c"),
};

const server = createServer((request, response) => {
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  response.end(PAGES[path] ?? "<!doctype html><html><body></body></html>");
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const browser = await chromium.connect(inject("chromium"));

const evaluate = Reflect.get(globalThis, "eval") as (source: string) => unknown;

afterAll(async () => {
  await browser.close();
  await new Promise((resolve) => {
    server.close(resolve);
  });
});

async function compare(name: string): Promise<void> {
  const source = readFileSync(
    new URL(`fixtures/navigation/${name}.js`, import.meta.url),
    "utf8",
  );
  const tab = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await tab.goto(`${origin}/`);
  const expected: unknown = await tab.evaluate(source);
  await tab.close();
  const app = render(Counter, { url: `${origin}/` });
  try {
    expect(JSON.parse(String(await evaluate(source)))).toEqual(
      JSON.parse(String(expected)),
    );
  } finally {
    await app.destroy();
  }
}

it("loads new documents in a frame with Chromium's events, entries, and window objects", async () => {
  await compare("frame-loads");
});

it("keeps one joint session history for the app and its frames like Chromium", async () => {
  await compare("frame-history");
});

it("detaches a frame's old navigation, history, and location like Chromium", async () => {
  await compare("frame-stale");
});

it("resolves a srcdoc frame's URLs against its base URL and replaces entries until its load event ends, as Chromium does", async () => {
  await compare("frame-srcdoc");
});
