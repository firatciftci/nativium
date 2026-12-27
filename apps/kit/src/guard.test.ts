import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { HeadlessHost } from "@nativium/core/internal/dev";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { appCopy } from "#test/copy.ts";
import { holdWatchdog } from "#test/watchdog.ts";

type Handler = (
  request: IncomingMessage,
  response: ServerResponse,
  next: () => void,
) => void;

const root = appCopy("guard");
const UNTRANSFORMED =
  "data:text/javascript,export const untransformed = (url) => import(url);";
const BUILD = 300_000;
const script = fileURLToPath(new URL("../test/build.ts", import.meta.url));
const imports = [
  'import { items } from "#lib/server/items.ts"; console.log(items);',
  'import * as env from "$env/static/private"; console.log(env);',
  'import * as env from "$app/env/private"; console.log(env);',
];
const results: Array<string> = [];
const server: {
  skew: string | null;
  removed: Set<string>;
  isOffline: boolean;
  dropped: number;
} = { skew: null, removed: new Set(), isOffline: false, dropped: 0 };
const running: { http: Server | null; host: HeadlessHost | null } = {
  http: null,
  host: null,
};

async function until(isReady: () => boolean): Promise<void> {
  for (const deadline = Date.now() + 20_000; Date.now() < deadline;) {
    try {
      if (isReady()) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("timed out");
}

function host(): HeadlessHost {
  if (running.host == null) throw new Error("the release app isn't running");
  return running.host;
}

async function reload(): Promise<void> {
  host().evaluate(
    "globalThis.isStale = true; setTimeout(() => location.reload(), 0)",
  );
  await until(() => host().evaluate("globalThis.isStale") !== true);
}

function read(selector: string): unknown {
  return host().evaluate(
    `document.querySelector(${JSON.stringify(selector)})?.textContent`,
  );
}

async function serve(): Promise<string> {
  const { untransformed } = (await import(UNTRANSFORMED)) as {
    untransformed: (url: string) => Promise<{ handler: Handler }>;
  };
  const { handler } = await untransformed(
    pathToFileURL(path.join(root, "build/handler.js")).href,
  );
  const http = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    if (server.isOffline && pathname.endsWith("/__data.json")) {
      server.dropped += 1;
      request.socket.destroy();
      return;
    }
    if (pathname === "/_app/version.json" && server.skew != null) {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ version: server.skew }));
      return;
    }
    if (server.removed.has(pathname)) {
      response.statusCode = 404;
      response.end();
      return;
    }
    handler(request, response, () => {
      response.statusCode = 404;
      response.end();
    });
  });
  running.http = http;
  await new Promise<void>((resolve) => http.listen(0, resolve));
  const address = http.address();
  return `http://localhost:${typeof address === "object" && address != null ? address.port : 0}/`;
}

beforeAll(async () => {
  holdWatchdog(BUILD);
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [script, ...imports],
    { cwd: root, maxBuffer: 1 << 24 },
  );
  const last = stdout.trim().split("\n").at(-1) ?? "[]";
  results.push(...(JSON.parse(last) as Array<string>));
}, BUILD);

afterAll(() => {
  running.host?.close();
  running.http?.close();
});

describe("the native build", () => {
  it("builds the app", () => {
    expect(results[0]).toBe("built");
  });

  it.each(imports)("rejects a server-only import: %s", (line) => {
    expect(results[imports.indexOf(line) + 1]).toContain("server_only_import");
  });
});

describe("the release bundle", () => {
  let origin = "";

  beforeAll(async () => {
    origin = await serve();
  });

  beforeEach(async () => {
    Object.assign(server, {
      skew: null,
      removed: new Set(),
      isOffline: false,
      dropped: 0,
    });
    running.host?.close();
    running.host = new HeadlessHost(origin, {
      script: path.join(root, "dist/native/main.js"),
    });
    await running.host.start();
    await until(() => read("main h1") === "Items");
  }, 30_000);

  it("launches a visited route from its last data while offline", async () => {
    host().evaluate('void __nativium_router.goto("/offline")');
    await until(() => read("main h1") === "Offline");
    const visits = read(".visits");
    server.isOffline = true;
    await reload();
    await until(() => read("main h1") === "Offline" && server.dropped > 0);
    expect(read(".visits")).toBe(visits);
    server.isOffline = false;
    await reload();
    await until(() => read(".visits") === String(Number(visits) + 2));
  }, 30_000);

  it("learns that the server moved on and fails a removed route without reloading", async () => {
    expect(read(".updated")).toBe("false");
    host().evaluate("globalThis.marker = 1");
    server.skew = "next";
    host().evaluate("__nativium.visibility(false)");
    await until(() => read(".updated") === "true");
    server.removed.add("/slow/__data.json");
    host().evaluate('void __nativium_router.goto("/slow")');
    await until(() => read("main h1") === "Error 404");
    expect(host().evaluate("globalThis.marker")).toBe(1);
    expect(read(".updated")).toBe("true");
  });

  it("tells the driver that a path has no route, then shows the root error page on a full load", async () => {
    host().evaluate(
      'void __nativium_router.goto("/nowhere").then((isRouted) => { globalThis.routed = isRouted; }, (error) => { globalThis.routed = String(error); })',
    );
    await until(() => host().evaluate("globalThis.routed") !== undefined);
    expect(host().evaluate("globalThis.routed")).toBe(false);
    host().evaluate('setTimeout(() => { location.href = "/nowhere"; }, 0)');
    await until(() => read("main h1") === "Error 404");
  });
});
