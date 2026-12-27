import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it, vi } from "vitest";
import { Response as Answer, bodyOriginOf } from "#web/fetch";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const WORKER = `self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(clients.claim()));
const encoder = new TextEncoder();
const seen = {};
let release = () => {};
self.addEventListener("message", (event) => {
  if (event.data === "release") release();
  else event.source.postMessage(seen[event.data]);
});
const SOURCES = {
  "/pieces": (log) => ({
    async start(controller) {
      controller.enqueue(encoder.encode("one"));
      await new Promise((resolve) => { release = resolve; });
      try {
        controller.enqueue(encoder.encode("two"));
        controller.close();
      } catch {}
    },
    cancel: (reason) => log.push(["canceled", String(reason)]),
  }),
  "/endless": (log) => ({
    pull(controller) {
      log[0] = (log[0] ?? 0) + 1;
      controller.enqueue(new Uint8Array(65536));
    },
    cancel: (reason) => log.push(["canceled", String(reason)]),
  }),
  "/large": (log) => ({
    pull(controller) {
      log[0] = (log[0] ?? 0) + 1;
      controller.enqueue(new Uint8Array(8_000_000));
    },
    cancel: (reason) => log.push(["canceled", String(reason)]),
  }),
  "/fails": () => ({
    async start(controller) {
      controller.enqueue(encoder.encode("one"));
      await new Promise((resolve) => setTimeout(resolve, 50));
      controller.error(new RangeError("broken"));
    },
  }),
  "/empties": () => ({
    start(controller) {
      for (const text of ["", "one", "", "", "", "", "two", ""])
        controller.enqueue(encoder.encode(text));
      controller.close();
    },
  }),
  "/words": () => ({
    start(controller) {
      controller.enqueue("one");
      controller.close();
    },
  }),
};
self.addEventListener("fetch", (event) => {
  const { pathname, search } = new URL(event.request.url);
  if (pathname === "/slow")
    event.respondWith(new Promise((resolve) => setTimeout(() => resolve(new Response("worker")), 700)));
  if (pathname === "/never") event.respondWith(new Promise(() => {}));
  const source = SOURCES[pathname];
  if (source == null) return;
  const log = (seen[pathname + search] = []);
  event.handled.then(() => log.push("handled"));
  event.respondWith(new Response(new ReadableStream(source(log)), { headers: { "x-a": "1" } }));
});
`;

async function probe(): Promise<Record<string, unknown>> {
  const container = navigator.serviceWorker;
  const changed = async (): Promise<void> =>
    new Promise((resolve) => {
      container.addEventListener("controllerchange", () => resolve(), {
        once: true,
      });
    });
  const controlled = changed();
  const registration = await container.register("/sw.js");
  await controlled;
  container.startMessages();
  const wait = async (ms: number): Promise<void> =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  const nothing = async (): Promise<string> => {
    await wait(3000);
    return "nothing";
  };
  const text = async (path: string): Promise<string> => {
    const response = await fetch(path);
    return response.text();
  };
  const seen = async (path: string): Promise<Array<unknown>> => {
    await wait(100);
    return new Promise((resolve) => {
      container.addEventListener(
        "message",
        ({ data }) => resolve(data as Array<unknown>),
        { once: true },
      );
      container.controller?.postMessage(path);
    });
  };
  const ends = async (body: Promise<unknown>): Promise<unknown> => {
    try {
      return await Promise.race([body, nothing()]);
    } catch (error) {
      return (error as Error).name;
    }
  };
  const open = async (
    path: string,
    init?: RequestInit,
  ): Promise<{
    read: () => Promise<unknown>;
    cancel: () => Promise<void>;
    header: string | null;
  }> => {
    const response = await fetch(path, init);
    const reader = response.body!.getReader();
    return {
      header: response.headers.get("x-a"),
      cancel: async () => reader.cancel("enough"),
      read: async () =>
        ends(
          (async () => {
            const { done, value } = await reader.read();
            if (done) return "done";
            return value.byteLength > 9
              ? "zeros"
              : new TextDecoder().decode(value);
          })(),
        ),
    };
  };

  const pieces = await open("/pieces");
  const first = await pieces.read();
  container.controller?.postMessage("release");
  const whole = [first, await pieces.read(), await pieces.read()];

  const canceled = await open("/pieces?cancel");
  const beforeCancel = await canceled.read();
  await canceled.cancel();

  const aborting = new AbortController();
  const aborted = await open("/pieces?abort", { signal: aborting.signal });
  const beforeAbort = await aborted.read();
  aborting.abort(new RangeError("stale"));

  const endless = await open("/endless");
  const zeros = [await endless.read(), await endless.read()];
  await endless.cancel();
  const unread = await open("/endless?unread");

  const large = await open("/large");

  const fails = await open("/fails");

  const kept = new AbortController();
  const listeners = { added: 0, removed: 0 };
  const { signal } = kept;
  const add = signal.addEventListener.bind(signal);
  const remove = signal.removeEventListener.bind(signal);
  signal.addEventListener = (...given: Parameters<typeof add>) => {
    listeners.added++;
    add(...given);
  };
  signal.removeEventListener = (...given: Parameters<typeof remove>) => {
    listeners.removed++;
    remove(...given);
  };
  const empty = await fetch("/empties", { signal });
  await empty.text();

  const empties = await open("/empties");
  const parts: Array<unknown> = [];
  while (parts.at(-1) !== "done") parts.push(await empties.read());

  const endlessSeen = await seen("/endless");
  const unreadSeen = await seen("/endless?unread");
  const largeSeen = await seen("/large");
  const out = {
    header: pieces.header,
    whole,
    canceled: [beforeCancel, await canceled.read()],
    canceledSeen: await seen("/pieces?cancel"),
    aborted: [beforeAbort, await aborted.read()],
    abortedSeen: await seen("/pieces?abort"),
    zeros,
    endlessSeen: endlessSeen.slice(1),
    pulls: [unreadSeen[0], largeSeen[0]],
    fails: [await fails.read(), await fails.read()],
    failsWhole: await ends(text("/fails")),
    words: await ends(text("/words")),
    empties: [parts.slice(0, -1).join(""), parts.includes("")],
    listeners: listeners.added - listeners.removed,
  };

  await unread.cancel();
  await large.cancel();

  const updated = await open("/pieces?update");
  const old = container.controller;
  const beforeUpdate = await updated.read();
  const slow = text("/slow");
  const replaced = changed();
  await fetch("/update");
  await registration.update();
  await wait(300);
  old?.postMessage("release");
  const afterUpdate = [await updated.read(), await updated.read()];
  await replaced;
  const isReplaced = container.controller !== old;

  const leaving = await open("/pieces?unregister");
  const beforeUnregister = await leaving.read();
  const late = text("/slow");
  const last = container.controller;
  await registration.unregister();
  last?.postMessage("release");
  return {
    ...out,
    unregister: [
      beforeUnregister,
      await leaving.read(),
      await leaving.read(),
      await late,
    ],
    update: [beforeUpdate, afterUpdate, await slow, isReplaced],
  };
}

const served = { version: 1 };
const server = createServer((request, response) => {
  if (request.url === "/update") served.version++;
  const isScript = request.url === "/sw.js";
  response.writeHead(200, {
    "content-type": isScript ? "text/javascript" : "text/html",
  });
  response.end(isScript ? `${WORKER}// ${served.version}` : "<!doctype html>");
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;

afterAll(() => {
  server.close();
});

it("streams a service worker's answer to the page as Chromium does", async () => {
  const browser = await chromium.connect(inject("chromium"));
  const page = await browser.newPage();
  await page.goto(origin);
  const expected = await page.evaluate(probe);
  await browser.close();
  const app = launch(Counter, { url: origin });
  try {
    const found = await probe();
    expect(found.whole).toEqual(["one", "two", "done"]);
    expect(found.pulls).toEqual([3, 3]);
    expect({ ...found, pulls: [] }).toEqual({ ...expected, pulls: [] });
  } finally {
    await app.destroy();
  }
});

it("lets an answer that never ends hold a new worker back for five minutes", async () => {
  const later = vi.spyOn(globalThis, "setTimeout");
  const app = launch(Counter, { url: origin });
  try {
    const container = navigator.serviceWorker;
    const changed = async (): Promise<void> =>
      new Promise((resolve) => {
        container.addEventListener("controllerchange", () => resolve(), {
          once: true,
        });
      });
    const controlled = changed();
    const registration = await container.register("/sw.js");
    await controlled;
    const response = await fetch("/pieces?endless");
    const reader = response.body!.getReader();
    await reader.read();
    const old = container.controller;
    const replaced = changed();
    await fetch("/update");
    await registration.update();
    const answer = fetch("/never", { method: "POST" });
    const limits = (): Array<() => void> =>
      later.mock.calls
        .filter(([, ms]) => ms === 300_000)
        .map(([task]) => task as () => void);
    await vi.waitFor(() => {
      expect(limits()).toHaveLength(1);
    });
    expect(container.controller).toBe(old);
    limits()[0]!();
    await replaced;
    expect(container.controller).not.toBe(old);
    await expect(reader.read()).rejects.toThrow("network error");
    await expect(answer).rejects.toThrow("Failed to fetch");
    await registration.unregister();
  } finally {
    later.mockRestore();
    await app.destroy();
  }
});

it("sends a body that is already whole along with its response", async () => {
  const app = launch(Counter, { url: origin });
  try {
    const cache = await caches.open("whole");
    await cache.put("/file", new Response("file"));
    const cached = await cache.match("/file");
    const text = new Answer("text");
    const stream = new Answer(
      new ReadableStream() as unknown as NonNullable<Answer["body"]>,
    );
    expect(cached).toBeInstanceOf(Answer);
    expect(
      [
        text,
        text.clone(),
        new Answer(new Uint8Array(3)),
        new Answer(null),
        cached as unknown as Answer,
      ].map((answer) => bodyOriginOf(answer)),
    ).toEqual(["whole", "whole", "whole", "whole", "whole"]);
    expect(
      [stream, stream.clone()].map((answer) => bodyOriginOf(answer)),
    ).toEqual(["page", "page"]);
  } finally {
    await app.destroy();
  }
});
