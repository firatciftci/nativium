import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const WORKER = `const log = [];
self.addEventListener("install", (event) => {
  log.push(["install", event.constructor.name, typeof event.waitUntil, self.registration.installing?.state, self.serviceWorker.state]);
  event.waitUntil(new Promise((resolve) => setTimeout(resolve, 30)));
});
self.addEventListener("activate", (event) => {
  log.push(["activate", event.constructor.name, self.registration.active?.state, self.serviceWorker.state]);
  event.waitUntil(self.clients.claim());
});
self.addEventListener("message", async (event) => {
  const source = event.source;
  log.push(["message", event.constructor.name, event.origin, source.constructor.name, source.type, source.frameType, typeof source.id, source.url, source.visibilityState, typeof event.waitUntil, event.data, event.ports.length]);
  const controlled = await self.clients.matchAll();
  const all = await self.clients.matchAll({ type: "all", includeUncontrolled: true });
  const found = await self.clients.get(source.id);
  log.push(["clients", controlled.length, all.length, controlled[0]?.constructor.name, found?.id === source.id, await self.clients.get("missing")]);
  log.push(["scope", Object.prototype.toString.call(self), self.registration.scope, self.registration.active === self.serviceWorker, typeof self.skipWaiting, typeof self.clients.openWindow, typeof self.postMessage, typeof self.close, typeof self.name]);
  try {
    new ExtendableEvent("x").waitUntil(Promise.resolve());
    log.push(["untrusted", "ok"]);
  } catch (error) {
    log.push(["untrusted", error.name]);
  }
  event.ports[0]?.postMessage("port");
  source.postMessage(log);
});
`;

const UPDATING = (
  version: number,
): string => `self.addEventListener("install", () => {});
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("message", (event) => {
  if (event.data === "skip") self.skipWaiting();
  else event.source.postMessage(${version});
});
`;
const FETCHING = `self.addEventListener("activate", (event) => event.waitUntil(clients.claim()));
self.addEventListener("fetch", (event) => {
  const path = new URL(event.request.url).pathname;
  const request = event.request;
  if (path === "/fetching/synth")
    event.respondWith((async () => new Response(JSON.stringify([request.method, request.mode, request.credentials, request.cache, request.redirect, request.destination, request.referrer.replace(location.origin, ""), request.referrerPolicy, typeof event.clientId, event.resultingClientId, event.replacesClientId, Object.prototype.toString.call(event.handled), typeof event.preloadResponse, [...request.headers].filter(([name]) => name.startsWith("x-") || name === "content-type"), await request.text(), event.constructor.name]), { status: 201, statusText: "Made", headers: { "x-a": "1", "content-type": "application/json" } }))());
  else if (path === "/fetching/error") event.respondWith(Response.error());
  else if (path === "/fetching/reject") event.respondWith(Promise.reject(new Error("no")));
  else if (path === "/fetching/text") event.respondWith("text");
  else if (path === "/fetching/twice") {
    event.respondWith(new Response("first"));
    try { event.respondWith(new Response("second")); } catch (error) { self.twice = error.name + ": " + error.message; }
  } else if (path === "/fetching/late")
    setTimeout(() => { try { event.respondWith(new Response("late")); } catch (error) { self.late = error.name + ": " + error.message; } }, 0);
  else if (path === "/fetching/through") event.respondWith(fetch(event.request));
  else if (path === "/fetching/slow") event.respondWith(new Promise((resolve) => setTimeout(resolve, 1000, new Response("slow"))));
  else if (path === "/fetching/empty") event.respondWith(new Response(null, { status: 204 }));
  else if (path === "/fetching/info") event.respondWith(new Response(JSON.stringify([self.twice, self.late])));
  try { new FetchEvent("fetch"); } catch (error) { self.missing = error.message; }
});
`;
const served = { version: 1 };

const SOURCES = new Map<string, [string, string]>([
  ["/", ["text/html", "<!doctype html><title>t</title>"]],
  ["/sw.js", ["text/javascript", WORKER]],
  ["/fetching/sw.js", ["text/javascript", FETCHING]],
  ["/fetching/", ["text/html", "<!doctype html><title>f</title>"]],
  ["/broken.js", ["text/javascript", "throw new Error('broken');"]],
  ["/plain.txt", ["text/plain", "x"]],
  ["/sub/sw.js", ["text/javascript", ""]],
]);

const server = createServer((request, response) => {
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  if (path === "/bump") served.version++;
  else if (path === "/updating/") {
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<!doctype html><title>u</title>");
    return;
  }
  const source =
    path === "/updating/sw.js"
      ? ["text/javascript", UPDATING(served.version)]
      : SOURCES.get(path);
  if (source == null && path.startsWith("/fetching/")) {
    response.writeHead(200, { "content-type": "text/plain", "x-net": "1" });
    response.end(`net ${path}`);
    return;
  }
  if (source == null) {
    response.writeHead(404);
    response.end();
    return;
  }
  response.writeHead(200, { "content-type": source[0] });
  response.end(source[1]);
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

afterAll(() => {
  server.close();
});

async function probe(): Promise<unknown> {
  const registrationCount = async (): Promise<number> => {
    const registrations = await navigator.serviceWorker.getRegistrations();
    return registrations.length;
  };
  const out: Array<unknown> = [];
  const container = navigator.serviceWorker;
  const names = (type: { prototype: object }): string =>
    Object.getOwnPropertyNames(type.prototype)
      .toSorted((a, b) => a.localeCompare(b))
      .join(",");
  out.push([
    "interfaces",
    names(ServiceWorkerContainer),
    names(ServiceWorker),
    Object.prototype.toString.call(container),
    container.controller,
  ]);
  container.addEventListener("controllerchange", () =>
    out.push(["controllerchange", container.controller?.state]),
  );
  const tries = async (body: () => Promise<unknown>): Promise<unknown> => {
    try {
      await body();
      return "ok";
    } catch (error) {
      return [(error as Error).name, (error as Error).message];
    }
  };
  out.push([
    "plain",
    await tries(async () => container.register("/plain.txt")),
  ]);
  out.push([
    "missing",
    await tries(async () => container.register("/missing.js")),
  ]);
  out.push([
    "scope",
    await tries(async () => container.register("/sub/sw.js", { scope: "/" })),
  ]);
  out.push(["after failures", await registrationCount()]);
  out.push([
    "broken",
    await tries(async () =>
      container.register("/broken.js", { scope: "/broken/" }),
    ),
    await registrationCount(),
  ]);
  const registration = await container.register("/sw.js");
  out.push([
    "registered",
    registration.scope.replace(location.origin, ""),
    registration.installing?.state,
    registration.waiting,
    registration.active,
    registration.updateViaCache,
    Object.prototype.toString.call(registration.navigationPreload),
  ]);
  registration.addEventListener("updatefound", () => out.push(["updatefound"]));
  const worker = registration.installing;
  worker?.addEventListener("statechange", () =>
    out.push([
      "statechange",
      worker.state,
      registration.installing != null,
      registration.waiting != null,
      registration.active != null,
    ]),
  );
  const ready = await container.ready;
  out.push([
    "ready",
    ready === registration,
    worker === registration.active,
    worker?.scriptURL.replace(location.origin, ""),
  ]);
  await new Promise((resolve) => setTimeout(resolve, 100));
  out.push(["controller", container.controller === registration.active]);
  const channel = new MessageChannel();
  const fromPort = new Promise((resolve) => {
    channel.port1.onmessage = (event) => resolve(event.data);
  });
  const reply = new Promise((resolve) => {
    container.addEventListener(
      "message",
      (event) => {
        const message = event;
        resolve([
          message.constructor.name,
          message.origin === location.origin,
          message.source === registration.active,
          message.data,
        ]);
      },
      { once: true },
    );
  });
  registration.active?.postMessage("hi", [channel.port2]);
  out.push(await reply, await fromPort);
  out.push([
    "lookups",
    (await container.getRegistration()) === registration,
    (await container.getRegistration("/other")) === registration,
    await registrationCount(),
    (await container.register("/sw.js")) === registration,
  ]);
  out.push([
    "unregister",
    await registration.unregister(),
    await registration.unregister(),
    await registrationCount(),
    container.controller?.state,
    registration.active?.state,
  ]);
  return out;
}

async function updates(): Promise<unknown> {
  const out: Array<unknown> = [];
  const container = navigator.serviceWorker;
  const registration = await container.register("/updating/sw.js", {
    scope: "/updating/",
  });
  const first = registration.installing;
  await new Promise<void>((resolve) => {
    first?.addEventListener("statechange", () => {
      if (first.state === "activated") resolve();
    });
  });
  out.push(["first", first?.state, registration.active === first]);
  await fetch("/bump");
  const reply = async (worker: ServiceWorker | null): Promise<unknown> => {
    const answer = new Promise((resolve) => {
      container.addEventListener("message", (event) => resolve(event.data), {
        once: true,
      });
    });
    worker?.postMessage("which");
    return answer;
  };
  out.push(["before", await reply(registration.active)]);
  const found = new Promise((resolve) => {
    registration.addEventListener("updatefound", resolve, { once: true });
  });
  const updated = await registration.update();
  await found;
  const second = registration.installing;
  out.push([
    "update",
    updated === registration,
    second?.state,
    second === first,
  ]);
  await new Promise<void>((resolve) => {
    second?.addEventListener("statechange", () => {
      if (second.state === "installed") resolve();
    });
  });
  out.push([
    "installed",
    registration.waiting === second,
    registration.active === first,
    first?.state,
  ]);
  const unchanged = await registration.update();
  out.push(["same", unchanged === registration, registration.installing]);
  const states: Array<unknown> = [];
  first?.addEventListener("statechange", () =>
    states.push(["first", first.state]),
  );
  second?.addEventListener("statechange", () =>
    states.push(["second", second.state, registration.active === second]),
  );
  second?.postMessage("skip");
  await new Promise<void>((resolve) => {
    second?.addEventListener("statechange", () => {
      if (second.state === "activated") resolve();
    });
  });
  out.push(["skipped", states, await reply(registration.active)]);
  await registration.unregister();
  return out;
}

async function fetches(): Promise<unknown> {
  const container = navigator.serviceWorker;
  const registration = await container.register("/fetching/sw.js");
  await container.ready;
  await new Promise<void>((resolve) => {
    if (container.controller != null) resolve();
    else
      container.addEventListener("controllerchange", () => resolve(), {
        once: true,
      });
  });
  const out: Array<unknown> = [];
  const show = async (path: string, init?: RequestInit): Promise<unknown> => {
    try {
      const response = await fetch(path, init);
      return [
        path,
        response.status,
        response.statusText,
        response.type,
        response.url.replace(location.origin, ""),
        response.redirected,
        [...response.headers].filter(
          ([name]) => name.startsWith("x-") || name === "content-type",
        ),
        await response.text(),
      ];
    } catch (error) {
      return [path, (error as Error).name, (error as Error).message];
    }
  };
  out.push(
    await show("/fetching/synth", {
      method: "POST",
      body: "hello",
      headers: { "x-h": "v" },
    }),
  );
  for (const path of [
    "error",
    "reject",
    "text",
    "twice",
    "late",
    "through",
    "plain",
    "empty",
    "info",
  ])
    out.push(await show(`/fetching/${path}`));
  const ended: Array<unknown> = [];
  const ends = async (name: string, init?: RequestInit): Promise<void> => {
    try {
      const response = await fetch("/fetching/slow", init);
      ended.push([name, await response.text()]);
    } catch (error) {
      ended.push([name, (error as Error).name]);
    }
  };
  const soon = new AbortController();
  const late = new AbortController();
  const all = [
    ends("kept"),
    ends("aborted before", { signal: AbortSignal.abort() }),
    ends("aborted at once", { signal: soon.signal }),
    ends("aborted with a reason", {
      method: "POST",
      body: "x",
      signal: late.signal,
    }),
    ends("timed out", { signal: AbortSignal.timeout(300) }),
  ];
  soon.abort();
  setTimeout(() => late.abort(new RangeError("stale")), 50);
  await Promise.all(all);
  out.push(ended);
  await registration.unregister();
  return out;
}

it("answers a controlled page's fetches from the service worker as Chromium does", async () => {
  const browser = await chromium.connect(inject("chromium"));
  const page = await browser.newPage();
  await page.goto(`${origin}/fetching/`);
  const expected = await page.evaluate(fetches);
  await browser.close();
  const app = launch(Counter, { url: `${origin}/fetching/` });
  try {
    expect(await fetches()).toEqual(expected);
  } finally {
    await app.destroy();
  }
});

it("updates a service worker and activates the new version after skipWaiting as Chromium does", async () => {
  const browser = await chromium.connect(inject("chromium"));
  const page = await browser.newPage();
  served.version = 1;
  await page.goto(`${origin}/updating/`);
  const expected = await page.evaluate(updates);
  await browser.close();
  served.version = 1;
  const app = launch(Counter, { url: `${origin}/updating/` });
  try {
    expect(await updates()).toEqual(expected);
  } finally {
    await app.destroy();
  }
});

it("registers, installs, activates, claims, and messages a service worker as Chromium does", async () => {
  const browser = await chromium.connect(inject("chromium"));
  const page = await browser.newPage();
  await page.goto(`${origin}/`);
  const expected = await page.evaluate(probe);
  await browser.close();
  const app = launch(Counter, { url: `${origin}/` });
  try {
    expect(await probe()).toEqual(expected);
  } finally {
    await app.destroy();
  }
});
