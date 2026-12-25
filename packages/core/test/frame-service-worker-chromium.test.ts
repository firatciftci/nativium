import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const WORKER = `self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(clients.claim()));
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const cached = async () => {
    const cache = await caches.open("pages");
    await cache.put(request.url, await fetch(request.url));
    return cache.match(request.url);
  };
  const answers = {
    request: () => fetch(request),
    url: () => fetch(request.url),
    clone: async () => (await fetch(request)).clone(),
    cache: cached,
    made: async () => Response.redirect(new URL(request.url).searchParams.get("to") ?? "/page", 302),
  };
  const answer = answers[new URL(request.url).pathname.slice(1)];
  if (answer != null) event.respondWith(answer());
});`;
const PAGE = `<!doctype html><body>page<script>try { parent.ran.push(location.pathname) } catch {}</script></body>`;

const servers = Array.from({ length: 2 }, () =>
  createServer((request, response) => {
    const { pathname, searchParams } = new URL(
      request.url ?? "/",
      "http://localhost",
    );
    const to = searchParams.get("to");
    response.setHeader("access-control-allow-origin", "*");
    if (to != null) response.writeHead(302, { location: to });
    else
      response.setHeader(
        "content-type",
        pathname === "/sw.js" ? "text/javascript" : "text/html",
      );
    response.end(pathname === "/sw.js" ? WORKER : to == null ? PAGE : "");
  }),
);
for (const server of servers)
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
const [own = "", other = ""] = servers.map(
  (server) => `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
);

afterAll(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

async function control(): Promise<void> {
  const container = navigator.serviceWorker;
  Object.assign(globalThis, { ran: [] });
  await container.register("/sw.js");
  await container.ready;
  if (container.controller == null)
    await new Promise((resolve) => {
      container.addEventListener("controllerchange", resolve, { once: true });
    });
}

async function open(url: string): Promise<Array<string>> {
  const { ran } = globalThis as unknown as { ran: Array<string> };
  ran.length = 0;
  document.querySelector("iframe")?.remove();
  const frame = document.createElement("iframe");
  await new Promise((resolve) => {
    frame.addEventListener("load", resolve, { once: true });
    setTimeout(resolve, 1500);
    frame.src = url;
    document.body.append(frame);
  });
  await new Promise((resolve) => {
    setTimeout(resolve, 50);
  });
  return [...ran];
}

function isolatedURL(
  { natives }: Headless,
  frame: HTMLIFrameElement | null,
): string {
  if (frame == null) return "";
  try {
    return natives.frame(frame).attributes.get("src") ?? "";
  } catch {
    return "";
  }
}

const CASES = ["request", "url", "clone", "cache", "made"].flatMap((answer) => [
  ...(answer === "made" ? [] : [`/${answer}`]),
  `/${answer}?to=${encodeURIComponent("/page")}`,
  `/${answer}?to=${encodeURIComponent(`${other}/page`)}`,
]);

it(
  "loads a frame's page through a service worker as Chromium does",
  { timeout: 120_000 },
  async () => {
    const browser = await chromium.connect(inject("chromium"));
    const page = await browser.newPage();
    await page.goto(`${own}/`);
    await page.evaluate(control);
    const expected: Record<string, unknown> = {};
    for (const path of CASES) {
      const ran = await page.evaluate(open, path);
      const url = page.frames()[1]?.url() ?? "";
      expected[path] = [url.startsWith("chrome-error:") ? "" : url, ran];
    }
    await browser.close();
    const app = launch(Counter, { url: `${own}/` });
    try {
      await control();
      const found: Record<string, unknown> = {};
      for (const path of CASES) {
        const ran = await open(path);
        const frame = document.querySelector("iframe");
        const url =
          frame?.contentDocument == null
            ? isolatedURL(app, frame)
            : frame.contentDocument.URL;
        found[path] = [url, ran];
      }
      expect(found).toEqual(expected);
      expect(found["/request?to=%2Fpage"]).toEqual([`${own}/page`, ["/page"]]);
      expect(
        Object.values(found).filter((result) =>
          JSON.stringify(result).includes(other),
        ),
      ).not.toHaveLength(0);
    } finally {
      await app.destroy();
    }
  },
);
