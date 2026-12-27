import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const WORKER = `self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(clients.claim()));
const save = async (name) => {
  await new Promise((resolve) => setTimeout(resolve, 1000));
  await fetch("/saved?" + name, { method: "POST" });
};
const endless = () => new ReadableStream({
  pull: (controller) => controller.enqueue(new Uint8Array(10)),
  cancel: () => fetch("/canceled", { method: "POST" }),
});
self.addEventListener("message", (event) => event.waitUntil(save("message")));
self.addEventListener("fetch", (event) => {
  const { pathname } = new URL(event.request.url);
  if (pathname === "/kept") {
    event.respondWith(new Response("kept"));
    event.waitUntil(save("fetch"));
  }
  if (pathname === "/hop") event.respondWith(fetch("/hop"));
  if (pathname === "/moved")
    event.respondWith(new Response(endless(), { status: 302, headers: { location: "/plain" } }));
  if (pathname === "/missing")
    event.respondWith(new Response(endless(), { status: 404, headers: { "content-type": "text/html" } }));
  if (pathname === "/long") event.respondWith(new Response(endless()));
  if (pathname === "/broken") event.respondWith(Response.error());
  if (pathname === "/file") event.respondWith(fetch("/file"));
});
`;

const HOLD = "still the old worker after 5 s";

async function probe(kind: string, hold: string): Promise<Array<unknown>> {
  const container = navigator.serviceWorker;
  const changed = async (): Promise<string> =>
    new Promise((resolve) => {
      container.addEventListener(
        "controllerchange",
        () => resolve("replaced"),
        { once: true },
      );
    });
  const element = async (
    tag: "link" | "script",
    properties: Record<string, string>,
  ): Promise<string> =>
    new Promise((resolve) => {
      const made = document.createElement(tag);
      for (const [name, value] of Object.entries(properties))
        made.setAttribute(name, value);
      made.addEventListener("load", () => resolve("loaded"));
      made.addEventListener("error", () => resolve("failed"));
      document.head.append(made);
    });
  const text = async (path: string): Promise<string> => {
    const response = await fetch(path);
    return response.text();
  };
  const asks: Record<string, () => Promise<unknown>> = {
    message: async () => container.controller?.postMessage("save"),
    function: async () =>
      container.controller?.postMessage({ onDone: () => {} }),
    fetch: async () => text("/kept"),
    redirect: async () => fetch("/hop", { redirect: "error" }),
    moved: async () => text("/moved"),
    font: async () => new FontFace("Missing", "url(/missing)").load(),
    cache: async () => {
      const cache = await caches.open("missing");
      await cache.add("/missing");
    },
    caches: async () => {
      const cache = await caches.open("broken");
      await cache.addAll(["/long", "/broken"]);
    },
    script: async () => element("script", { src: "/missing" }),
    module: async () => element("script", { src: "/missing", type: "module" }),
    style: async () => element("link", { rel: "stylesheet", href: "/missing" }),
    unread: async () => {
      const { status } = await fetch("/file");
      return status;
    },
  };
  const controlled = changed();
  const registration = await container.register("/sw.js");
  await controlled;
  let result: unknown;
  try {
    result = await asks[kind]!();
  } catch (error) {
    result = (error as Error).name;
  }
  const replaced = changed();
  await fetch("/update");
  await registration.update();
  const how = await Promise.race([
    replaced,
    new Promise((resolve) => {
      setTimeout(resolve, 5000, hold);
    }),
  ]);
  await fetch("/replaced");
  await registration.unregister();
  return [result, how];
}

const served: { version: number; log: Array<string> } = { version: 1, log: [] };
const server = createServer((request, response) => {
  const { pathname, search } = new URL(request.url ?? "/", "http://x");
  if (pathname === "/update") served.version++;
  if (["/saved", "/canceled", "/replaced"].includes(pathname))
    served.log.push(pathname + search);
  if (pathname === "/hop") {
    response.writeHead(302, { location: "/plain" });
    response.end();
    return;
  }
  const isScript = pathname === "/sw.js";
  response.writeHead(200, {
    "content-type": isScript ? "text/javascript" : "text/html",
  });
  if (pathname === "/file") response.write(new Uint8Array(4_000_000));
  response.end(isScript ? `${WORKER}// ${served.version}` : "<!doctype html>");
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

async function expected(kind: string): Promise<Array<unknown>> {
  const browser = await chromium.connect(inject("chromium"));
  const page = await browser.newPage();
  await page.goto(origin);
  served.log = [];
  const answer = await page.evaluate(
    `(${probe.toString()})(${JSON.stringify(kind)}, ${JSON.stringify(HOLD)})`,
  );
  await browser.close();
  return [...(answer as Array<unknown>), served.log];
}

async function found(kind: string): Promise<Array<unknown>> {
  const app = launch(Counter, { url: origin });
  served.log = [];
  try {
    return [...(await probe(kind, HOLD)), served.log];
  } finally {
    await app.destroy();
  }
}

it.each(["message", "fetch"])(
  "lets a worker finish what its %s event waits for before a new version takes over, as Chromium does",
  async (kind) => {
    const own = await found(kind);
    expect(own.slice(1)).toEqual(["replaced", [`/saved?${kind}`, "/replaced"]]);
    expect(own).toEqual(await expected(kind));
  },
);

it("doesn't wait for a message that couldn't be sent, as Chromium doesn't", async () => {
  const own = await found("function");
  expect(own).toEqual(["DataCloneError", "replaced", ["/replaced"]]);
  expect(own).toEqual(await expected("function"));
});

it.each(["redirect", "moved", "module", "style"])(
  "cancels an answer that the page turns down, so a new version takes over as in Chromium: %s",
  async (kind) => {
    expect(await found(kind)).toEqual(await expected(kind));
  },
);

it.each([
  ["font", "NetworkError"],
  ["cache", "TypeError"],
  ["caches", "TypeError"],
  ["script", "failed"],
])(
  "lets a new version take over once the page has turned an endless answer down: %s",
  async (kind, result) => {
    expect(await found(kind)).toEqual([
      result,
      "replaced",
      ["/canceled", "/replaced"],
    ]);
  },
);

it("doesn't let a file from the network that the page never reads hold a new version back", async () => {
  expect(await found("unread")).toEqual([200, "replaced", ["/replaced"]]);
});
