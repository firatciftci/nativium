import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { afterAll, expect, it, vi } from "vitest";
import { nativeHost } from "#renderer";
import { launch } from "@nativium/core/headless";
import { serverData } from "@nativium/core/integration";
import Counter from "./fixtures/Counter.ts";

type Answer = {
  status?: number;
  type?: string;
  body?: string;
  location?: string;
};

const answers = new Map<string, Answer>();
const servers = Array.from({ length: 2 }, () =>
  createServer((request, response) => {
    const { host = "", origin } = request.headers;
    const answer = answers.get(host + (request.url ?? "/")) ?? { status: 404 };
    const { status = 200, type, body = "", location } = answer;
    if (type != null) response.setHeader("content-type", type);
    if (location != null) response.setHeader("location", location);
    if (origin != null) response.setHeader("access-control-allow-origin", "*");
    response.setHeader("cache-control", "stale-while-revalidate=600");
    response.writeHead(status);
    response.end(body);
  }),
);
for (const server of servers)
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
const [own = "", other = ""] = servers.map(
  (server) => `127.0.0.1:${(server.address() as AddressInfo).port}`,
);

afterAll(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

const JSON_TYPE = "application/json; charset=utf-8";
const REFUSED: Record<string, Answer> = {
  "another origin's answer": { status: 302, location: `http://${other}/data` },
  "a sign-in page": { type: "text/html", body: "<h1>Sign in</h1>" },
  "a redirect to a sign-in page": { status: 302, location: "/sign-in" },
  "an error": { status: 500, type: JSON_TYPE, body: '"broken"' },
};

async function launchTwice(
  path: string,
  answer: Answer,
  isNewer = false,
): Promise<{
  first: string;
  refreshes: number;
  stored: Array<string>;
  second: string;
}> {
  answers.set(`${own}/data`, answer);
  answers.set(`${own}/kept`, answer);
  answers.set(`${other}/data`, { type: JSON_TYPE, body: '"foreign"' });
  answers.set(`${own}/moved`, { type: JSON_TYPE, body: '"moved"' });
  answers.set(`${own}/sign-in`, { type: "text/html", body: "Sign in" });
  const items = new Map<string, string>();
  const store = {
    load: () => JSON.stringify(Object.fromEntries(items)),
    set: (key: string, value: string | null) => {
      if (value == null) items.delete(key);
      else items.set(key, value);
    },
    clear: () => {
      items.clear();
    },
    version: () => 0,
  };
  const network = fetch;
  const run = async (
    isRefreshed: boolean,
  ): Promise<{ shown: string; refreshes: number }> => {
    const app = launch(Counter, { url: `http://${own}/` });
    const host = nativeHost();
    if (host != null) host.cache = store;
    const refresh = vi.fn(async () => {
      const response = await fetch(path);
      await response.text();
    });
    serverData({
      match: (url) => url.pathname === "/kept",
      types: ["application/json"],
      version: "1",
      refresh,
    });
    try {
      const response = await fetch(path);
      const shown = await response.text();
      if (isRefreshed)
        await vi.waitFor(() => {
          expect(refresh).toHaveBeenCalled();
        }, 5000);
      await new Promise((resolve) => {
        setTimeout(resolve, 100);
      });
      return { shown, refreshes: refresh.mock.calls.length };
    } finally {
      Object.assign(globalThis, { fetch: network });
      await app.destroy();
    }
  };
  Reflect.set(globalThis, "__nativium_routes", {
    id: "1",
    responses: {
      "/data": {
        status: 200,
        headers: [["content-type", "application/json"]],
        body: '"bundled"',
      },
    },
  });
  try {
    const { shown: first, refreshes } = await run(isNewer);
    const stored = [...items.values()].map(
      (entry) => (JSON.parse(entry) as { body: string }).body,
    );
    const { shown: second } = await run(false);
    return { first, refreshes, stored, second };
  } finally {
    Reflect.deleteProperty(globalThis, "__nativium_routes");
  }
}

it("shows the server's newer data at launch and keeps it for the next one", async () => {
  expect(
    await launchTwice("/data", { type: JSON_TYPE, body: '"new"' }, true),
  ).toEqual({
    first: '"bundled"',
    refreshes: 1,
    stored: ['"new"'],
    second: '"new"',
  });
  expect(
    await launchTwice("/data", { status: 302, location: "/moved" }, true),
  ).toEqual({
    first: '"bundled"',
    refreshes: 1,
    stored: ['"moved"'],
    second: '"moved"',
  });
});

for (const [name, answer] of Object.entries(REFUSED)) {
  it(`never shows ${name} at launch in place of the bundled data`, async () => {
    expect(await launchTwice("/data", answer)).toEqual({
      first: '"bundled"',
      refreshes: 0,
      stored: [],
      second: '"bundled"',
    });
  });

  it(`gives ${name} to the code that asked for it, and doesn't keep it`, async () => {
    const { first, stored } = await launchTwice("/kept", answer);
    expect(first).not.toBe("");
    expect(stored).toEqual([]);
  });
}
