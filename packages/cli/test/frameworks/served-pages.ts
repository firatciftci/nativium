import type { ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { HeadlessHost } from "@nativium/core/internal/dev";
import { createServer } from "node:http";
import path from "node:path";
import { expect, vi } from "vitest";
import { SETTLE, tap, text } from "./harness.ts";

const ANY_ADDRESS = "0.0.0.0";
const BODY = "document.body.textContent.trim()";

export function overHttp(origin: string): string {
  const url = new URL(origin);
  url.hostname = ANY_ADDRESS;
  return url.origin;
}

export async function refuseServedPages(
  run: (code: string) => unknown,
): Promise<void> {
  expect(await run("isSecureContext")).toBe(false);
  await run('location.href = "/hello.html"');
  await vi.waitFor(async () => {
    expect(await run("location.pathname")).toBe("/hello.html");
  }, SETTLE);
  await new Promise((resolve) => {
    setTimeout(resolve, 2000);
  });
  expect(await run(text(".message"))).toBeNull();
}

export async function staysOffline(
  bundle: string,
  heading: string | null,
): Promise<void> {
  const held: Array<ServerResponse> = [];
  const asked: Array<string> = [];
  let isDown = false;
  const server = createServer(({ url = "/" }, response) => {
    asked.push(url);
    if (isDown) response.destroy();
    else held.push(response);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  const host = new HeadlessHost(`http://127.0.0.1:${port}`, {
    script: path.join(bundle, "main.js"),
  });
  try {
    await host.start();
    await vi.waitFor(() => {
      expect(host.evaluate(text("h1"))).toBe("Next.js");
    }, SETTLE);
    host.evaluate('location.href = "/about"');
    await vi.waitFor(() => {
      expect(host.evaluate("location.pathname")).toBe("/about");
    }, SETTLE);
    host.evaluate(
      "globalThis.left = []; __nativium.openURL = (url) => { left.push(url); };",
    );
    isDown = true;
    for (const response of held) response.destroy();
    await new Promise((resolve) => {
      setTimeout(resolve, 2000);
    });
    expect(asked.some((url) => url.startsWith("/about"))).toBe(true);
    expect(host.evaluate("location.pathname")).toBe("/about");
    expect(host.evaluate(text("h1"))).toBe(heading);
    expect(host.evaluate("left.length")).toBe(0);
  } finally {
    host.close();
    server.closeAllConnections();
    server.close();
  }
}

export async function signIn(
  host: HeadlessHost,
  address: string,
): Promise<void> {
  const provider = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const { origin } = request.headers;
    const callback = `${url.searchParams.get("redirect_uri") ?? ""}?code=1`;
    if (url.pathname === "/open") {
      response.setHeader("Access-Control-Allow-Origin", origin ?? "*");
      response.setHeader("Access-Control-Allow-Credentials", "true");
      response.setHeader(
        "Access-Control-Allow-Headers",
        request.headers["access-control-request-headers"] ?? "",
      );
    }
    response.setHeader("Content-Type", "text/html");
    if (origin == null) response.setHeader("Location", callback);
    response.writeHead(response.hasHeader("Location") ? 302 : 200);
    response.end("<h1>Elsewhere</h1>");
  });
  await new Promise<void>((resolve) => {
    provider.listen(0, "127.0.0.1", resolve);
  });
  try {
    const { port } = provider.address() as AddressInfo;
    for (const answer of ["open", "closed"]) {
      const to = new URL(`http://127.0.0.1:${port}/${answer}`);
      to.searchParams.set("client_id", "app");
      to.searchParams.set(
        "redirect_uri",
        `${String(host.evaluate("location.origin"))}/about`,
      );
      host.evaluate(
        `location.href = "${address}?to=" + encodeURIComponent("${to.href}")`,
      );
      await vi.waitFor(() => {
        expect(
          host.evaluate(
            `[location.pathname + location.search, ${text("h1")}].join(" ")`,
          ),
          answer,
        ).toBe("/about?code=1 About");
      }, SETTLE);
      host.evaluate('location.href = "/"');
      await vi.waitFor(() => {
        expect(host.evaluate(text("h1"))).toBe("Next.js");
      }, SETTLE);
    }
  } finally {
    provider.closeAllConnections();
    provider.close();
  }
}

export async function showServedPages(
  run: (code: string) => unknown,
): Promise<void> {
  const shows = async (code: string, expected: string): Promise<void> =>
    vi.waitFor(async () => {
      expect(await run(code)).toBe(expected);
    }, SETTLE);
  const open = async (address: string): Promise<unknown> =>
    run(`void setTimeout(() => { location.href = "${address}"; })`);
  await open("/hello.html");
  await shows(text(".message"), "Hello 0px");
  await run(`void setTimeout(() => { ${tap(".home")} })`);
  await shows(text("h1"), "Next.js");
  await open("/private");
  await shows(BODY, "Sign in first");
  expect(await run("location.pathname")).toBe("/private");
  await run("void setTimeout(() => { history.back(); })");
  await shows(text("h1"), "Next.js");
}
