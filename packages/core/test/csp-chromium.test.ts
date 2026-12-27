import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { SecurityPolicyViolationEvent } from "#web/csp";
import { trustedTypes } from "#web/trusted-types";
import { launch } from "@nativium/core/headless";

Reflect.set(globalThis, "trustedTypes", trustedTypes);

const { context: PHONE } = inject("phone");
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);
const reports: Array<string> = [];
Reflect.set(
  globalThis,
  "SecurityPolicyViolationEvent",
  SecurityPolicyViolationEvent,
);

function serve(request: IncomingMessage, response: ServerResponse): void {
  const url = new URL(request.url ?? "/", "http://localhost");
  const open = { "access-control-allow-origin": "*" };
  const chunks: Array<Buffer> = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    if (request.method === "POST" && url.pathname.endsWith("report"))
      reports.push(
        `${url.pathname} ${request.headers["content-type"] ?? ""} ${Buffer.concat(chunks).toString()}`,
      );
    if (url.pathname === "/page") {
      const headers: Record<string, string> = { "content-type": "text/html" };
      const csp = url.searchParams.get("csp");
      const report = url.searchParams.get("report");
      if (csp != null) headers["content-security-policy"] = csp;
      if (report != null)
        headers["content-security-policy-report-only"] = report;
      response.writeHead(200, headers);
      response.end("<!doctype html><html><head></head><body></body></html>");
      return;
    }
    if (url.pathname.endsWith(".js")) {
      response.writeHead(200, { ...open, "content-type": "text/javascript" });
      response.end(url.searchParams.get("body") ?? "");
      return;
    }
    if (url.pathname.endsWith(".png")) {
      response.writeHead(200, { ...open, "content-type": "image/png" });
      response.end(PNG);
      return;
    }
    if (url.pathname.endsWith(".css")) {
      response.writeHead(200, { ...open, "content-type": "text/css" });
      response.end("body { color: rgb(1, 2, 3) }");
      return;
    }
    response.writeHead(200, { ...open, "content-type": "application/json" });
    response.end('{"ok":true}');
  });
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

const evaluate = Reflect.get(globalThis, "eval") as (source: string) => unknown;

afterAll(async () => {
  await browser.close();
  for (const server of servers) server.close();
});

type Headers = { csp?: string; report?: string };

async function delivered(count: number): Promise<Array<string>> {
  const deadline = Date.now() + 5000;
  let seen = -1;
  while (Date.now() < deadline) {
    if (reports.length >= count && reports.length === seen)
      return reports.toSorted();
    seen = reports.length;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return reports.toSorted();
}

async function compare(name: string, headers: Headers = {}): Promise<void> {
  const source = readFileSync(
    new URL(`fixtures/csp/${name}.js`, import.meta.url),
    "utf8",
  );
  const call = `(${source.trim().replace(/;$/u, "")})(${JSON.stringify(a)}, ${JSON.stringify(b)})`;
  const page = await browser.newPage(PHONE);
  const query = new URLSearchParams();
  if (headers.csp != null) query.set("csp", headers.csp);
  if (headers.report != null) query.set("report", headers.report);
  await page.goto(`${a}/page?${query.toString()}`);
  reports.length = 0;
  const expected: unknown = await page.evaluate(call);
  const expectedReports = await delivered(0);
  await page.close();
  const app = launch(() => async () => {}, {
    url: `${a}/page?${query.toString()}`,
    images: (src) => (src.endsWith(".png") ? [1, 1] : null),
    ...(headers.csp != null && { contentSecurityPolicy: headers.csp }),
    ...(headers.report != null && {
      contentSecurityPolicyReportOnly: headers.report,
    }),
  });
  const settling = setInterval(() => {
    app.settle();
  }, 5);
  try {
    reports.length = 0;
    const actual = await evaluate(call);
    expect(actual).toEqual(expected);
    expect(await delivered(expectedReports.length)).toEqual(expectedReports);
  } finally {
    clearInterval(settling);
    await app.destroy();
  }
}

it("checks scripts against script-src like Chromium", async () => {
  await compare("scripts");
});

it.each([
  "script-src 'nonce-abc' 'strict-dynamic'",
  "script-src 'self' 'unsafe-inline' 'nonce-abc' 'strict-dynamic' https:",
  "script-src 'nonce-abc'",
])(
  "checks the scripts that a script adds under %s like Chromium",
  async (csp) => {
    await compare("dynamic", { csp });
  },
);

it("checks fetch, XMLHttpRequest, and WebSocket against connect-src like Chromium", async () => {
  await compare("connect");
});

it("applies policies in workers and checks worker-src like Chromium", async () => {
  await compare("workers");
});

it("checks style elements, style attributes, and stylesheets against style-src like Chromium", async () => {
  await compare("styles");
});

it("enforces Trusted Types at every sink under require-trusted-types-for like Chromium", async () => {
  await compare("trusted-types");
});

it("reports through header policies, report-only policies, and report-uri like Chromium", async () => {
  await compare("reporting", {
    csp: "script-src 'self' 'nonce-abc'; report-uri /enforce-report",
    report: "connect-src 'none'; report-uri /only-report",
  });
});

it("checks base elements and form submissions against base-uri and form-action like Chromium", async () => {
  await compare("navigation");
});

it("checks images against img-src like Chromium", async () => {
  await compare("images");
});

it("checks media and frames against media-src and child-src like Chromium", async () => {
  await compare("embeds");
});

it("checks CSS images and fonts against img-src and font-src like Chromium", async () => {
  await compare("loads");
});
