import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { runInThisContext } from "node:vm";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it, vi } from "vitest";
import type { Host } from "#host";
import { HeadlessWeb, transfer } from "#headless-web";
import { createFetch, Headers, Request, Response } from "#web/fetch";

const { context: PHONE } = inject("phone");

const PROBE = readFileSync(
  new URL("fixtures/cors-probe.txt", import.meta.url),
  "utf8",
);
const log: Array<Array<string>> = [];

function headersOf(params: URLSearchParams): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const pair of params.getAll("h")) {
    const split = pair.indexOf(":");
    headers[pair.slice(0, split)] = pair.slice(split + 1);
  }
  return headers;
}

function serve(request: IncomingMessage, response: ServerResponse): void {
  const url = new URL(request.url ?? "/", "http://localhost");
  if (url.pathname === "/page") {
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<!doctype html><title>cors</title>");
    return;
  }
  const params = url.searchParams;
  const open = { "access-control-allow-origin": "*" };
  if (url.pathname === "/reset") {
    log.length = 0;
    response.writeHead(200, open);
    response.end();
    return;
  }
  if (url.pathname === "/clear") {
    const names = (request.headers.cookie ?? "")
      .split(";")
      .map((pair) => pair.split("=", 1)[0]?.trim() ?? "")
      .filter((name) => name !== "");
    response.writeHead(200, {
      ...open,
      "set-cookie": names.map((name) => `${name}=; Max-Age=0; Path=/`),
    });
    response.end();
    return;
  }
  if (url.pathname === "/log") {
    response.writeHead(200, { ...open, "content-type": "application/json" });
    response.end(JSON.stringify(log));
    return;
  }
  log.push([
    request.method ?? "",
    url.pathname,
    params.get("n") ?? params.get("i") ?? "",
    request.headers.origin ?? "-",
    request.headers["access-control-request-method"] ?? "-",
    request.headers["access-control-request-headers"] ?? "-",
    (request.headers.cookie ?? "-")
      .split("; ")
      .toSorted((left, right) => left.localeCompare(right))
      .join("; "),
    request.headers.referer ?? "-",
  ]);
  request.resume();
  if (url.pathname === "/loop") {
    const next = Number(params.get("i") ?? "0") + 1;
    response.writeHead(302, { location: `/loop?i=${next}` });
    response.end();
    return;
  }
  if (request.method === "OPTIONS") {
    const pre = params.get("pre");
    response.writeHead(
      204,
      pre == null ? {} : (JSON.parse(pre) as Record<string, string>),
    );
    response.end();
    return;
  }
  if (url.pathname === "/redirect") {
    response.writeHead(
      Number(params.get("status") ?? "302"),
      headersOf(params),
    );
    response.end("moved");
    return;
  }
  response.writeHead(200, {
    "content-type": "text/plain",
    ...headersOf(params),
  });
  response.end(`ok ${params.get("n") ?? ""}`);
}

const servers: Array<ReturnType<typeof createServer>> = [];

async function listen(): Promise<string> {
  const server = createServer(serve);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const a = await listen();
const b = await listen();
const browser = await chromium.connect(inject("chromium"));

afterAll(async () => {
  await browser.close();
  for (const server of servers) server.close();
});

it("types, filters, and checks responses across origins as Chromium does", async () => {
  const page = await browser.newPage(PHONE);
  const BLOCKED = /blocked by CORS policy|Fetch API cannot load/;
  const reported: Array<string> = [];
  page.on("console", (message) => {
    if (BLOCKED.test(message.text())) reported.push(message.type());
  });
  await page.goto(`${a}/page`);
  const expected: unknown = await page.evaluate(
    `(${PROBE})(${JSON.stringify(a)}, ${JSON.stringify(b)})`,
  );
  const logged: Array<string> = [];
  for (const level of ["warn", "error"] as const)
    vi.spyOn(console, level).mockImplementation((message: unknown) => {
      if (BLOCKED.test(String(message))) logged.push(level);
    });
  const web = new HeadlessWeb();
  const requests = new Map<number, AbortController>();
  const host: Host = {
    apply: () => {},
    baseURL: `${a}/page`,
    request: (id, method, url, headers, body, hasCredentials) => {
      const controller = new AbortController();
      requests.set(id, controller);
      void transfer(
        host,
        id,
        url,
        { method, headers, body },
        controller.signal,
        hasCredentials ? web.cookies : null,
      );
    },
    cancelRequest: (id) => {
      requests.get(id)?.abort();
      web.cancel(id);
    },
  };
  web.serve(host);
  vi.stubGlobal("fetch", createFetch(host));
  vi.stubGlobal("Request", Request);
  vi.stubGlobal("Response", Response);
  vi.stubGlobal("Headers", Headers);
  vi.stubGlobal("location", new URL(`${a}/page`));
  try {
    const probe = runInThisContext(PROBE) as (
      a: string,
      b: string,
    ) => Promise<unknown>;
    expect(await probe(a, b)).toEqual(expected);
    expect(reported.length).toBeGreaterThan(0);
    expect(new Set(logged)).toEqual(new Set(reported));
  } finally {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});
