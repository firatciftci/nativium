import type { AddressInfo } from "node:net";
import type { MockInstance } from "vitest";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it, vi } from "vitest";
import type { Host } from "#host";
import { nativeHost } from "#connection";
import { installServiceWorkers } from "#web/service-workers";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const WORKER = `self.addEventListener("message", async (event) => {
  await self.clients.claim();
  event.source.postMessage("claimed");
});
self.addEventListener("fetch", (event) => {
  if (new URL(event.request.url).pathname === "/control/asked") event.respondWith(new Response("worker"));
});
`;
const KINDS = [
  "get",
  "text",
  "blob",
  "form",
  "request",
  "keepalive",
  "beacon",
  "xhr",
  "xhr-text",
];
const received: Array<string> = [];
const server = createServer((request, response) => {
  const { pathname, search } = new URL(request.url ?? "/", "http://localhost");
  if (pathname === "/kinds") received.push(search.slice(1));
  const isScript = pathname === "/control/sw.js";
  const isPage = pathname.endsWith("/");
  const type = isPage ? "text/html" : "text/plain";
  response.writeHead(200, {
    "content-type": isScript ? "text/javascript" : type,
  });
  if (isScript) response.end(WORKER);
  else response.end(isPage ? "<!doctype html><title>t</title>" : "network");
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const browser = await chromium.connect(inject("chromium"));

afterAll(async () => {
  await browser.close();
  server.close();
});

function spies(): {
  request: MockInstance<NonNullable<Host["request"]>>;
  cancel: MockInstance<NonNullable<Host["cancelRequest"]>>;
} {
  const host = nativeHost() as Required<Host>;
  return {
    request: vi.spyOn(host, "request"),
    cancel: vi.spyOn(host, "cancelRequest"),
  };
}

function sendKinds(): void {
  const send = async (kind: string, init?: RequestInit): Promise<unknown> =>
    fetch(`/kinds?${kind}`, init);
  const form = new FormData();
  form.set("a", "b");
  void send("get");
  void send("text", { method: "POST", body: "x" });
  void send("blob", { method: "POST", body: new Blob(["x"]) });
  void send("form", { method: "POST", body: form });
  void fetch(new Request("/kinds?request", { method: "POST", body: "x" }));
  void send("keepalive", { method: "POST", body: "x", keepalive: true });
  navigator.sendBeacon("/kinds?beacon", "x");
  for (const [kind, body] of [
    ["xhr", null],
    ["xhr-text", "x"],
  ] as const) {
    const xhr = new XMLHttpRequest();
    xhr.open(body == null ? "GET" : "POST", `/kinds?${kind}`);
    xhr.send(body);
  }
}

it("sends a request during the task that makes it, as Chromium does", async () => {
  const page = await browser.newPage();
  await page.goto(`${origin}/`);
  let isBusy = true;
  const running = page.evaluate(`(${sendKinds.toString()})();
    { const end = performance.now() + 2000; while (performance.now() < end); }`);
  void running.then(() => {
    isBusy = false;
  });
  await vi.waitFor(
    () => {
      expect(received.toSorted()).toEqual(KINDS.toSorted());
    },
    { timeout: 1900 },
  );
  expect(isBusy).toBe(true);
  await running;
  await page.close();

  const app = launch(Counter, { url: `${origin}/` });
  const { request } = spies();
  try {
    sendKinds();
    expect(
      request.mock.calls.map((call) => new URL(call[2]).search.slice(1)),
    ).toEqual(KINDS);
  } finally {
    vi.restoreAllMocks();
    await app.destroy();
  }
});

it("sends nothing for a request that is refused or was aborted, and cancels one that is aborted in its task", async () => {
  const app = launch(Counter, { url: `${origin}/` });
  const { request, cancel } = spies();
  try {
    await expect(
      fetch("/refused", { signal: AbortSignal.abort() }),
    ).rejects.toThrow("aborted");
    expect(request).not.toHaveBeenCalled();
    const controller = new AbortController();
    const answer = fetch("/aborted", { signal: controller.signal });
    controller.abort();
    await expect(answer).rejects.toThrow("aborted");
    expect(cancel.mock.calls).toEqual([[request.mock.calls[0]?.[0]]]);
    const timed = await fetch("/timed");
    await timed.text();
    const [entry] = performance.getEntriesByName(
      `${origin}/timed`,
    ) as Array<PerformanceResourceTiming>;
    const { startTime = 0, requestStart = 0, responseStart = 0 } = entry ?? {};
    expect(startTime).toBeGreaterThan(0);
    expect(requestStart).toBeGreaterThanOrEqual(startTime);
    expect(responseStart).toBeGreaterThanOrEqual(requestStart);
    request.mockClear();
    const rule = document.createElement("meta");
    rule.httpEquiv = "Content-Security-Policy";
    rule.content = "connect-src 'none'";
    document.head.append(rule);
    await expect(fetch("/refused")).rejects.toThrow("Failed to fetch");
    expect(request).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    await app.destroy();
  }
});

async function asked(): Promise<string> {
  const response = await fetch("/control/asked");
  return response.text();
}

async function claims(): Promise<unknown> {
  const ask = async (): Promise<string> => {
    const response = await fetch("/control/asked");
    return response.text();
  };
  const { serviceWorker } = navigator;
  const answers: Array<[string, Promise<string>]> = [["at first", ask()]];
  const registering = serviceWorker.register("/control/sw.js");
  answers.push(["while registering", ask()]);
  const registration = await registering;
  await serviceWorker.ready;
  answers.push(["active, not in control", ask()]);
  const claimed = new Promise<void>((resolve) => {
    serviceWorker.addEventListener("message", () => {
      answers.push(["once claimed", ask()]);
      resolve();
    });
  });
  serviceWorker.addEventListener("controllerchange", () => {
    answers.push(["as the controller changes", ask()]);
  });
  registration.active?.postMessage("claim");
  answers.push(["before it claims", ask()]);
  await claimed;
  const out: Array<unknown> = [];
  for (const [moment, answer] of answers) out.push([moment, await answer]);
  return out;
}

it("asks the service worker that controls the page when fetch() is called, as Chromium does", async () => {
  const page = await browser.newPage();
  await page.goto(`${origin}/control/`);
  const expected = await page.evaluate(claims);
  expect(expected).toContainEqual(["once claimed", "worker"]);
  await page.reload();
  expect(await page.evaluate(asked)).toBe("worker");
  await page.close();
  const app = launch(Counter, { url: `${origin}/control/` });
  const values = new Map<string, string>();
  nativeHost()!.cache = {
    load: () => JSON.stringify(Object.fromEntries(values)),
    set: (key, value) => {
      if (value == null) values.delete(key);
      else values.set(key, value);
    },
    swap: (key, from, to) => {
      if ((values.get(key) ?? null) !== from) return false;
      if (to == null) values.delete(key);
      else values.set(key, to);
      return true;
    },
    clear: () => {
      values.clear();
    },
  };
  try {
    expect(await claims()).toEqual(expected);
    installServiceWorkers();
    expect(await asked()).toBe("worker");
  } finally {
    await app.destroy();
  }
});
