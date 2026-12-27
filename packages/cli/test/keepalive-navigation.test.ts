import type { Buffer } from "node:buffer";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { HeadlessHost } from "@nativium/core/internal/dev";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { releaseCopy } from "./frameworks/release.ts";

const counter = fileURLToPath(
  new URL("../../../apps/counter", import.meta.url),
);
const SEEN = [
  "origin",
  "referer",
  "content-type",
  "x-a",
  "access-control-request-method",
  "access-control-request-headers",
];
const SETTLED_MS = 700;
const LEFT_MS = 200;
const NAMES = ["a", "b"];
const KEPT_MS = 30_000;
const HELD_MS = 4000;

const WORKER = `addEventListener("activate", (event) => event.waitUntil(clients.claim()));
addEventListener("fetch", (event) => {
  if (event.request.url.endsWith("/through")) event.respondWith(fetch("/hop/last?endless"));
});
`;

type Leave = "navigate" | "close" | "stay";
type Page = {
  run: (source: string) => Promise<unknown>;
  leave: (how: Leave) => Promise<void>;
  close: () => Promise<void>;
};

const log: Array<Array<string>> = [];
const held: Array<() => void> = [];
const wait = async (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

async function until(isDone: () => unknown, what: string): Promise<void> {
  for (let attempt = 0; attempt < 400; attempt++) {
    try {
      if ((await isDone()) === true) return;
    } catch {}
    await wait(25);
  }
  throw new Error(`timed out waiting for ${what}: ${JSON.stringify(log)}`);
}

function answer(
  name: string,
  request: IncomingMessage,
  response: ServerResponse,
  body: string,
): void {
  const url = new URL(request.url ?? "/", "http://localhost");
  if (url.pathname === "/worker.js") {
    response.writeHead(200, { "content-type": "text/javascript" });
    response.end(WORKER);
    return;
  }
  if (!url.pathname.startsWith("/hop")) {
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<!doctype html><body></body>");
    return;
  }
  const isPreflight = request.method === "OPTIONS";
  const call = `${request.method} ${name}${url.pathname}`;
  log.push([
    call,
    body,
    ...SEEN.map((header) => String(request.headers[header] ?? "")),
  ]);
  response.on("close", () => {
    if (!response.writableFinished) log.push([call, "aborted"]);
  });
  if (url.pathname === "/hop/silent") return;
  const { searchParams } = url;
  const next = searchParams.get("next");
  const finish = (): void => {
    if (searchParams.has("endless")) {
      response.writeHead(200, { "content-type": "text/html" });
      const writing = setInterval(() => {
        response.write("a".repeat(1024));
      }, 5);
      response.on("close", () => {
        clearInterval(writing);
      });
      return;
    }
    response.writeHead(
      next == null || isPreflight
        ? 204
        : Number(searchParams.get("status") ?? "307"),
      {
        "access-control-allow-origin":
          searchParams.get("allowed") ?? request.headers.origin ?? "*",
        "access-control-allow-credentials": "true",
        "access-control-allow-headers":
          searchParams.get("headers") ?? "content-type,x-a",
        "access-control-allow-methods": "PUT",
        ...(next != null && !isPreflight && { location: next }),
      },
    );
    response.end();
  };
  if (searchParams.has("answered")) {
    finish();
    setTimeout(() => {
      held.push(() => {});
    }, LEFT_MS);
  } else if (
    url.pathname === "/hop/first" &&
    (isPreflight || !searchParams.has("checked"))
  )
    held.push(finish);
  else finish();
}

function serve(name: string): Server {
  return createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => {
      body += chunk.toString("latin1");
    });
    request.on("end", () => {
      answer(name, request, response, body);
    });
  });
}

const out = mkdtempSync(path.join(tmpdir(), "sn-bundle-"));
const built = { bundle: "" };
const servers = NAMES.map((name) => serve(name));
const origins: Array<string> = [];

beforeAll(async () => {
  built.bundle = await releaseCopy(counter, out);
  for (const server of servers) {
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    const { port } = server.address() as AddressInfo;
    origins.push(`http://127.0.0.1:${port}`);
  }
}, 300_000);

afterAll(() => {
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
  rmSync(out, { recursive: true, force: true });
});

const first = (origin: string, query: Record<string, string> = {}): string =>
  `${origin}/hop/first?${new URLSearchParams(query)}`;
const send = (url: string, init: string): string =>
  `void fetch(${JSON.stringify(url)}, { method: "POST", body: "hi", keepalive: true, ${init} }).catch(() => {}); 1`;
const beacon = (url: string, body: string): string =>
  `navigator.sendBeacon(${JSON.stringify(url)}, ${body})`;

function cases(
  a: string,
  b: string,
): Array<{ name: string; source: string; leave?: Leave }> {
  const json = `body: "{}", headers: { "content-type": "application/json", "x-a": "1" }`;
  const last = `${a}/hop/last`;
  const other = `${b}/hop/last`;
  return [
    { name: "a plain fetch", source: send(first(a), "keepalive: false") },
    { name: "a keepalive fetch", source: send(first(a), "") },
    { name: "a beacon", source: beacon(first(b), `"hi"`) },
    { name: "a redirect", source: send(first(a, { next: last }), "") },
    {
      name: "a redirect that turns POST into GET",
      source: send(first(a, { next: last, status: "302" }), ""),
    },
    {
      name: "two redirects",
      source: send(
        first(a, { next: `${a}/hop/middle?next=${encodeURIComponent(last)}` }),
        "",
      ),
    },
    {
      name: "a redirect to another origin with a preflight",
      source: send(first(a, { next: other }), json),
    },
    {
      name: "a redirect back from another origin",
      source: send(first(b, { next: last }), ""),
    },
    {
      name: "a redirect that CORS refuses",
      source: send(first(b, { next: other, allowed: "http://no.test" }), ""),
    },
    {
      name: "a no-cors redirect",
      source: send(
        first(b, { next: other, allowed: "http://no.test" }),
        `mode: "no-cors"`,
      ),
    },
    {
      name: "a redirect with redirect: error",
      source: send(first(a, { next: last }), `redirect: "error"`),
    },
    {
      name: "a redirect with redirect: manual",
      source: send(first(a, { next: last }), `redirect: "manual"`),
    },
    { name: "a preflight", source: send(first(b, { checked: "" }), json) },
    {
      name: "a preflight of a PUT with credentials",
      source: send(
        first(b, { checked: "" }),
        `method: "PUT", credentials: "include"`,
      ),
    },
    {
      name: "a preflight that refuses a header",
      source: send(first(b, { checked: "", headers: "x-b" }), json),
    },
    {
      name: "a beacon with a preflight",
      source: beacon(
        first(b, { checked: "" }),
        `new Blob(["{}"], { type: "application/json" })`,
      ),
    },
    {
      name: "a beacon with a redirect from a page that closes",
      source: beacon(first(a, { next: other }), `"hi"`),
      leave: "close",
    },
    {
      name: "an answer without an end",
      source: send(first(a, { endless: "" }), ""),
    },
    {
      name: "a redirect to an answer without an end",
      source: send(first(a, { next: `${last}?endless` }), ""),
    },
    {
      name: "an answer without an end that the page began to read",
      source: send(first(a, { endless: "", answered: "" }), ""),
    },
    {
      name: "a no-cors redirect to another origin on a page that stays",
      source: beacon(first(a, { next: other }), `"hi"`),
      leave: "stay",
    },
  ];
}

async function collect(
  open: () => Promise<Page>,
): Promise<Record<string, Array<Array<string>>>> {
  const [a = "", b = ""] = origins;
  const seen: Record<string, Array<Array<string>>> = {};
  for (const { name, source, leave = "navigate" } of cases(a, b)) {
    log.length = 0;
    const page = await open();
    await page.run(source);
    await until(() => held.length === 1, `the first request of ${name}`);
    if (leave !== "stay") await page.leave(leave);
    await wait(LEFT_MS);
    for (const finish of held.splice(0)) finish();
    await wait(SETTLED_MS);
    seen[name] = [...log];
    await page.close();
  }
  return seen;
}

async function chromiumPages(): Promise<{
  open: () => Promise<Page>;
  close: () => Promise<void>;
}> {
  const [origin = ""] = origins;
  const browser = await chromium.connect(inject("chromium"));
  return {
    open: async () => {
      const context = await browser.newContext(inject("phone").context);
      const page = await context.newPage();
      await page.goto(`${origin}/`);
      return {
        run: async (source) => page.evaluate(source),
        leave: async (how) => {
          if (how === "close") await page.close();
          else await page.goto(`${origin}/next`);
        },
        close: async () => context.close(),
      };
    },
    close: async () => browser.close(),
  };
}

async function headlessPage(): Promise<Page> {
  const [origin = ""] = origins;
  const host = new HeadlessHost(`${origin}/`, {
    script: path.join(built.bundle, "main.js"),
  });
  await host.start();
  return {
    run: async (source) => host.evaluate(source),
    leave: async (how) => {
      if (how === "close") {
        host.close();
        return;
      }
      host.evaluate(`location.href = "/next"`);
      await until(
        () => host.evaluate("location.pathname") === "/next",
        "the next page",
      );
    },
    close: async () => {
      host.close();
    },
  };
}

it("keeps keepalive fetches and beacons going after their page is gone, as Chromium does", async () => {
  const browser = await chromiumPages();
  const expected = await collect(browser.open);
  await browser.close();
  expect(expected["a plain fetch"]?.at(-1)).toEqual([
    "POST a/hop/first",
    "aborted",
  ]);
  expect(expected["a redirect to an answer without an end"]?.at(-1)).toEqual([
    "POST a/hop/last",
    "aborted",
  ]);
  expect(expected["a beacon with a preflight"]).toHaveLength(2);
  expect(await collect(headlessPage)).toEqual(expected);
}, 120_000);

async function keptFor(pages: Array<Page>): Promise<Array<number>> {
  log.length = 0;
  for (const [index, page] of pages.entries()) {
    const origin = origins[index] ?? "";
    await page.run(
      beacon(first(origin, { next: `${origin}/hop/silent` }), `"hi"`),
    );
  }
  await until(() => held.length === pages.length, "the first requests");
  const left: Array<number> = [];
  for (const page of pages) {
    left.push(performance.now());
    await page.leave("navigate");
  }
  await wait(HELD_MS);
  for (const finish of held.splice(0)) finish();
  return Promise.all(
    left.map(async (from, index) => {
      const silent = `POST ${NAMES[index]}/hop/silent`;
      const isClosed = (): boolean =>
        log.some(([call, what]) => call === silent && what === "aborted");
      await until(() => log.some(([call]) => call === silent), silent);
      while (!isClosed() && performance.now() - from < KEPT_MS + HELD_MS)
        await wait(50);
      return performance.now() - from;
    }),
  );
}

it("gives up 30 seconds after the page is gone, redirects included, as Chromium does", async () => {
  const browser = await chromiumPages();
  const pages = [await browser.open(), await headlessPage()];
  const kept = await keptFor(pages);
  for (const page of pages) await page.close();
  await browser.close();
  for (const time of kept) {
    expect(time).toBeGreaterThan(KEPT_MS - 1000);
    expect(time).toBeLessThan(KEPT_MS + 2000);
  }
}, 120_000);

it("ends what a service worker is streaming when its page is gone, as Chromium does", async () => {
  const browser = await chromiumPages();
  for (const page of [await browser.open(), await headlessPage()]) {
    log.length = 0;
    await page.run(`void (async () => {
      const { serviceWorker } = navigator;
      const controlled = new Promise((resolve) => { serviceWorker.oncontrollerchange = resolve; });
      await serviceWorker.register("/worker.js");
      await controlled;
      const { body } = await fetch("/through");
      const { value } = await body.getReader().read();
      globalThis.firstPiece = value.byteLength;
    })(); 1`);
    await until(
      async () => Number(await page.run("globalThis.firstPiece ?? 0")) > 0,
      "the first piece",
    );
    expect(log.map(([call, what]) => [call, what])).toEqual([
      ["GET a/hop/last", ""],
    ]);
    await page.leave("navigate");
    await until(
      () => log.some(([, what]) => what === "aborted"),
      "the end of the worker's request",
    );
    await page.close();
  }
  await browser.close();
}, 60_000);
