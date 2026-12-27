import type { AddressInfo, Server } from "node:net";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { prerender } from "#prerender";

async function listen(server: Server): Promise<string> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return `127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function ask(proxy: URL, target: string): Promise<string> {
  const socket = connect(Number(proxy.port), proxy.hostname);
  socket.end(
    `GET ${target} HTTP/1.1\r\nHost: ${proxy.host}\r\nConnection: close\r\n\r\n`,
  );
  let answer = "";
  for await (const chunk of socket) answer += String(chunk);
  return answer;
}

it("asks only the app's own server, whatever host a request path names", async () => {
  const outDir = mkdtempSync(path.join(os.tmpdir(), "nativium-prerender-"));
  writeFileSync(
    path.join(outDir, "main.js"),
    'globalThis.__nativium_page_data = []; const own = __nativium.baseURL; __nativium.request(1, "GET", own + "start?" + own, [], null, false);',
  );
  const reached: Array<string> = [];
  const other = createServer((request, response) => {
    reached.push(request.url ?? "");
    response.end("other");
  });
  const host = await listen(other);
  const answers: Array<string> = [];
  const own: Array<string> = [];
  const app = createServer((request, response) => {
    void (async () => {
      const url = request.url ?? "";
      if (url.startsWith("/start?")) {
        const proxy = new URL(url.slice("/start?".length));
        for (const target of [
          `//${host}/a`,
          `/\\${host}/b`,
          `\\\\${host}/c`,
          `///${host}/d`,
          `http://${host}/e`,
          `http:${host}/f`,
          `@${host}/g`,
          `/\t/${host}/h`,
          `/.//${host}/i`,
        ])
          answers.push(await ask(proxy, target));
      } else own.push(url);
      response.end("own");
    })();
  });
  const origin = `http://${await listen(app)}`;
  try {
    const { responses } = await prerender(
      { root: outDir, outDir, hooks: undefined },
      async () => ({
        url: `${origin}/base/`,
        close: async () => {
          app.close();
          await once(app, "close");
        },
      }),
    );
    expect(answers).toHaveLength(9);
    expect(reached).toEqual([]);
    expect(own).toContain(`//${host}/a`);
    expect(responses).toEqual({});
    expect(answers.filter((answer) => answer.includes("other"))).toEqual([]);
  } finally {
    other.close();
    rmSync(outDir, { recursive: true, force: true });
  }
});

it("records the redirects that the first page follows on its own server, and none that come back to an address they passed", async () => {
  const moves: Record<string, string> = {
    "/": "/login",
    "/away": "https://example.com/login",
    "/slashes": "//example.com/login",
    "/tab": "/\t/example.com/login",
    "/path": "/.//example.com/login",
    "/self": "/self",
    "/a": "/b",
    "/b": "/a",
  };
  const paths = [...Object.keys(moves), "/login", "/other"];
  const asked = Object.keys(moves);
  const outDir = mkdtempSync(path.join(os.tmpdir(), "nativium-prerender-"));
  writeFileSync(
    path.join(outDir, "main.js"),
    `globalThis.__nativium_page_data = ${JSON.stringify(asked)}; for (const [index, path] of ${JSON.stringify(paths)}.entries()) __nativium.request(index + 1, "GET", __nativium.baseURL + path.slice(1), [], null, false);`,
  );
  const app = createServer((request, response) => {
    const { url = "" } = request;
    const move = moves[url];
    if (move != null)
      response.setHeader(
        "location",
        url === "/" ? `http://${request.headers.host}${move}` : move,
      );
    response.writeHead(move == null ? 200 : 307);
    response.end(url);
  });
  const origin = `http://${await listen(app)}`;
  try {
    const { responses } = await prerender(
      { root: outDir, outDir, hooks: undefined },
      async () => ({
        url: origin,
        close: async () => {
          app.close();
          await once(app, "close");
        },
      }),
    );
    expect(responses["/"]).toEqual({
      status: 307,
      headers: [["location", "/login"]],
      body: "",
    });
    expect(responses["/login"]?.body).toBe("/login");
    expect(new Set(Object.keys(responses))).toEqual(new Set(["/", "/login"]));
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
