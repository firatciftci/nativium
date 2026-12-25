import type { Message } from "@nativium/core/internal/build";
import type { ClientRequest, IncomingMessage, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Buffer } from "node:buffer";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { env } from "node:process";
import { createLogger, resolveConfig, createServer as startVite } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { devServer } from "#dev-server";
import { Hub, keyed } from "#hub";
import { Inspectors } from "#inspector";

const TOKEN = env.NATIVIUM_DEV_TOKEN ?? "";
const HUB = "/__nativium";
const INSPECTOR = "/__nativium/inspector/1";
const open: Array<() => void> = [];

afterEach(() => {
  for (const close of open.splice(0).toReversed()) close();
});

it.each(["/app", "C:/app"])(
  "keys a module of %s the same in every checkout, and keeps the addresses the dev server answers",
  (root) => {
    const served = root.startsWith("/") ? `/@fs${root}` : `/@fs/${root}`;
    const cacheDir = `${root}/node_modules/.vite`;
    const cached = `${served}/node_modules/.vite/deps/a.js?v=1234abcd`;
    const { code, urls } = keyed(
      "/main.js",
      `await __vite_ssr_import__("${cached}"); await __vite_ssr_import__("/b.js");`,
      { root, cacheDir },
    );
    expect(code).toBe(
      `await __vite_ssr_import__("/@nativium-cache/deps/a.js?v="); await __vite_ssr_import__("${served}/b.js");`,
    );
    expect(urls).toEqual({
      "/@nativium-cache/deps/a.js?v=": cached,
      [`${served}/b.js`]: "/b.js",
    });
  },
);

type Served = {
  server: Server;
  port: number;
  hub: Hub;
  lines: Array<string>;
  warnings: Array<string>;
};

function emptyRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), "hub-"));
  open.push(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

async function serve(allowedHosts: true | Array<string> = []): Promise<Served> {
  const lines: Array<string> = [];
  const warnings: Array<string> = [];
  const write = (line: string): void => {
    lines.push(line);
  };
  const logger = {
    ...createLogger("silent"),
    info: write,
    warn: (line: string) => {
      write(line);
      warnings.push(line);
    },
    error: write,
  };
  const hub = new Hub(
    () => ({ channel: "start", entry: "", root: "", driver: "", globals: "" }),
    () => logger,
    () => new Set(),
    () => ({ root: "", cacheDir: "" }),
    undefined,
    () => allowedHosts,
  );
  const server = createServer((request, response) => {
    if (hub.inspectors.serve(request, response, "http://localhost/")) return;
    response.statusCode = 404;
    response.end();
  });
  hub.attach(server);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  open.push(() => {
    void hub.channel.close?.();
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return { server, port, hub, lines, warnings };
}

async function attempt(
  port: number,
  path: string,
  headers: Record<string, string> = {},
): Promise<{ socket: WebSocket; status: number; body: string }> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers });
  open.push(() => socket.terminate());
  return new Promise((resolve, reject) => {
    socket.on("open", () => resolve({ socket, status: 101, body: "" }));
    socket.on(
      "unexpected-response",
      (_: ClientRequest, response: IncomingMessage) => {
        const chunks: Array<Buffer> = [];
        response.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
        });
        response.on("end", () => {
          resolve({
            socket,
            status: response.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    socket.on("error", reject);
  });
}

async function status(...args: Parameters<typeof attempt>): Promise<number> {
  const answer = await attempt(...args);
  return answer.status;
}

async function device(port: number): Promise<Array<Message>> {
  const { socket } = await attempt(port, `${HUB}?token=${TOKEN}`);
  const received: Array<Message> = [];
  socket.on("message", (data: Buffer) => {
    const message = JSON.parse(data.toString("utf8")) as Message;
    received.push(message);
    if (message.channel === "drive")
      socket.send(
        JSON.stringify({ channel: "result", id: message.id, value: "done" }),
      );
  });
  socket.send(
    JSON.stringify({
      channel: "hello",
      role: "device",
      device: { name: "phone", platform: "ios" },
    }),
  );
  await vi.waitFor(() => {
    expect(received).toHaveLength(1);
  });
  return received;
}

const WRONG = `${TOKEN.slice(0, -1)}!`;
const REFUSALS: Array<[string, string, Record<string, string>, string]> = [
  ["no token", "", {}, "it sent no token"],
  ["an empty token", "?token=", {}, "it sent no token"],
  ["a wrong token", `?token=${WRONG}`, {}, "its token doesn't match"],
  ["a longer token", `?token=${TOKEN}x`, {}, "its token doesn't match"],
  [
    "a page on another site",
    `?token=${TOKEN}`,
    { origin: "https://evil.example" },
    "it came from a web page at https://evil.example",
  ],
  [
    "a page on another port of this computer",
    `?token=${TOKEN}`,
    { origin: "http://127.0.0.1:1" },
    "it came from a web page at http://127.0.0.1:1",
  ],
  [
    "a sandboxed page",
    `?token=${TOKEN}`,
    { origin: "null" },
    "it came from a web page at null",
  ],
  [
    "a name rebound to this computer",
    `?token=${TOKEN}`,
    { host: "rebound.example", origin: "http://rebound.example" },
    "it asked for the host rebound.example",
  ],
];

for (const [channel, path] of [
  ["the hub", HUB],
  ["the inspector", INSPECTOR],
])
  it.each(REFUSALS)(
    `refuses %s on ${channel}, and says so`,
    async (_, query, headers, why) => {
      const { port, lines } = await serve();
      const received = await device(port);
      const answer = await attempt(port, `${path}${query}`, {
        ...headers,
        "user-agent": "Stranger/1.0",
      });
      expect(answer.status).toBe(403);
      expect(answer.body).toContain(why);
      expect(lines.at(-1)).toMatch(
        /^refused .+ from 127\.0\.0\.1 \(Stranger\/1\.0\): /,
      );
      expect(lines.at(-1)).toContain(why);
      expect(lines.join("\n")).not.toContain(TOKEN);
      expect(received).toHaveLength(1);
    },
  );

it("lets a client with the token drive a device, and DevTools inspect it", async () => {
  const { port, lines } = await serve();
  const received = await device(port);
  const { socket } = await attempt(port, `${HUB}?token=${TOKEN}`);
  const answer = new Promise<unknown>((resolve) => {
    socket.on("message", (data: Buffer) => {
      resolve(JSON.parse(data.toString("utf8")));
    });
  });
  socket.send(JSON.stringify({ channel: "hello", role: "controller" }));
  socket.send(
    JSON.stringify({ channel: "drive", id: 7, op: "eval", args: ["1"] }),
  );
  expect(await answer).toEqual({ channel: "result", id: 7, value: "done" });
  const devtools = await attempt(port, `${INSPECTOR}?token=${TOKEN}`, {
    origin: "devtools://devtools",
  });
  devtools.socket.send("{}");
  await vi.waitFor(() => {
    expect(received.at(-1)).toMatchObject({ channel: "inspect" });
  });
  expect(lines).toEqual(["phone connected"]);
});

it("takes the hosts that Vite's server.allowedHosts names", async () => {
  const { port } = await serve(["dev.example", ".tunnel.example"]);
  const statuses: Record<string, number> = {};
  for (const host of [
    "dev.example",
    "sub.dev.example",
    "a.tunnel.example:443",
    "tunnel.example",
    "eviltunnel.example",
    "localhost:5173",
    "app.localhost",
    "192.168.1.20:5173",
    "[fe80::1]:5173",
  ])
    statuses[host] = await status(port, `${HUB}?token=${TOKEN}`, { host });
  expect(statuses).toEqual({
    "dev.example": 101,
    "sub.dev.example": 403,
    "a.tunnel.example:443": 101,
    "tunnel.example": 101,
    "eviltunnel.example": 403,
    "localhost:5173": 101,
    "app.localhost": 101,
    "192.168.1.20:5173": 101,
    "[fe80::1]:5173": 101,
  });
});

async function denied(
  fs: { deny?: Array<string> } = {},
  plugins = [devServer({ entry: "" }, () => new Set())],
): Promise<ReadonlyArray<string>> {
  const { server } = await resolveConfig(
    { configFile: false, plugins, server: { fs } },
    "serve",
  );
  return server.fs.deny;
}

it("adds the .nativium folder to the files that Vite never serves", async () => {
  const folder = "**/.nativium/**";
  expect(await denied()).toEqual([...(await denied({}, [])), folder]);
  expect(await denied({ deny: ["secret"] })).toEqual(["secret", folder]);
});

it("warns about a device that connects from the network, so a framework that prints only warnings shows it", async () => {
  const { server, port, lines, warnings } = await serve();
  await device(port);
  expect(warnings).toEqual([]);
  server.prependListener("upgrade", ({ socket }) => {
    Object.defineProperty(socket, "remoteAddress", {
      value: "::ffff:192.168.1.20",
    });
  });
  await device(port);
  expect(warnings).toEqual(["phone connected from 192.168.1.20"]);
  expect(lines).toEqual(["phone connected", ...warnings]);
});

it.each([true, false])(
  "opens the discovery port when the HTTP server is already listening: %s",
  async (isListening) => {
    const listen = vi
      .spyOn(Inspectors.prototype, "listen")
      .mockImplementation(() => {});
    const http = createServer();
    const start = async (): Promise<void> =>
      new Promise((resolve) => {
        http.listen(0, "127.0.0.1", resolve);
      });
    if (isListening) await start();
    const vite = await startVite({
      root: emptyRoot(),
      configFile: false,
      logLevel: "silent",
      plugins: [devServer({ entry: "" }, () => new Set())],
      server: { middlewareMode: true, ws: { server: http } },
    });
    open.push(() => {
      listen.mockRestore();
      void vite.close();
      http.close();
    });
    if (!isListening) {
      expect(listen).not.toHaveBeenCalled();
      await start();
    }
    expect(listen).toHaveBeenCalledOnce();
    const { port } = http.address() as AddressInfo;
    expect(listen.mock.calls[0]?.[0]()).toBe(`http://localhost:${port}/`);
  },
);

it("cuts its connections without waiting for an answer, and takes new ones, when Vite restarts on an HTTP server that keeps running, as Nuxt's does", async () => {
  const listen = vi
    .spyOn(Inspectors.prototype, "listen")
    .mockImplementation(() => {});
  const http = createServer();
  await new Promise<void>((resolve) => {
    http.listen(0, "127.0.0.1", resolve);
  });
  const vite = await startVite({
    root: emptyRoot(),
    configFile: false,
    logLevel: "silent",
    plugins: [devServer({ entry: "" }, () => new Set())],
    server: { middlewareMode: true, ws: { server: http } },
  });
  open.push(() => {
    listen.mockRestore();
    void vite.close();
    http.closeAllConnections();
    http.close();
  });
  const { port } = http.address() as AddressInfo;
  const listeners = http.listenerCount("upgrade");
  for (const restarts of [1, 2]) {
    const { socket } = await attempt(port, `${HUB}?token=${TOKEN}`);
    const answered = once(socket, "message");
    socket.send(JSON.stringify({ channel: "hello", role: "controller" }));
    socket.send(JSON.stringify({ channel: "devices" }));
    await answered;
    const closed = once(socket, "close");
    await vite.restart();
    const [code] = (await closed) as [number];
    expect(code).toBe(1006);
    expect(await status(port, `${HUB}?token=${TOKEN}`)).toBe(101);
    expect(await status(port, HUB)).toBe(403);
    expect(http.listenerCount("upgrade")).toBe(listeners);
    expect(listen).toHaveBeenCalledTimes(restarts + 1);
  }
});

it("prints a refusal that repeats once", async () => {
  const { port, lines } = await serve();
  for (let count = 0; count < 3; count++) await attempt(port, HUB);
  expect(lines).toHaveLength(1);
});

async function raw(port: number, text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1", () => socket.write(text));
    let answer = "";
    socket.on("data", (chunk: Buffer) => {
      answer += chunk.toString("latin1");
    });
    socket.on("close", () => resolve(answer));
    socket.on("error", reject);
    setTimeout(() => socket.destroy(), 500);
  });
}

it("keeps serving after an address it can't parse, and prints no control characters a client sent", async () => {
  const { port, lines } = await serve();
  for (const path of ["//", `${INSPECTOR.slice(0, -1)}%`, "/json%"])
    await raw(
      port,
      `GET ${path} HTTP/1.1\r\nHost: localhost\r\nUser-Agent: a\u{9B}31mb\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`,
    );
  await device(port);
  expect(
    await raw(
      port,
      `GET ${INSPECTOR.slice(0, -1)}%?token=${TOKEN} HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`,
    ),
  ).toBe("");
  expect(await status(port, `${INSPECTOR}?token=${TOKEN}`)).toBe(101);
  expect(lines.join("\n")).toContain("(a??31mb)");
});

const LOCAL = "Host: 127.0.0.1:9222";

async function list(
  at: number,
  headers: Array<string>,
  query = "",
): Promise<string> {
  const lines = [
    `GET /json/list${query} HTTP/1.1`,
    ...headers,
    "Connection: close",
  ];
  return raw(at, `${lines.join("\r\n")}\r\n\r\n`);
}

async function discover(): Promise<{ at: number; lines: Array<string> }> {
  const { port, hub, lines } = await serve();
  await device(port);
  const spare = createServer();
  await new Promise<void>((resolve) => {
    spare.listen(0, "127.0.0.1", resolve);
  });
  const at = (spare.address() as AddressInfo).port;
  await new Promise((resolve) => {
    spare.close(resolve);
  });
  hub.inspectors.listen(() => "http://localhost/", at);
  await vi.waitFor(async () => {
    expect(await raw(at, "HEAD / HTTP/1.0\r\n\r\n")).toContain("404");
  });
  return { at, lines };
}

it("lists targets on the dev server's port only for the token, and on this computer's discovery port for any local program", async () => {
  const { port, hub, lines, warnings } = await serve();
  await device(port);
  expect(await list(port, [LOCAL])).toContain("403 Forbidden");
  expect(await list(port, [LOCAL], `?token=${WRONG}`)).toContain(
    "403 Forbidden",
  );
  expect(
    await list(port, [`Host: 127.0.0.1:${port}`], `?token=${TOKEN}`),
  ).toContain(`ws://127.0.0.1:${port}${INSPECTOR}?token=${TOKEN}`);

  const taken = createServer();
  await new Promise<void>((resolve) => {
    taken.listen(0, "127.0.0.1", resolve);
  });
  open.push(() => taken.close());
  const first = (taken.address() as AddressInfo).port;
  hub.inspectors.listen(() => "http://localhost/", first);
  await vi.waitFor(() => {
    expect(warnings.at(-1)).toContain(`port ${first} is in use`);
  });
  const discovery = Number(/localhost:(\d+);/.exec(lines.at(-1) ?? "")?.[1]);
  expect(await list(discovery, [`Host: 127.0.0.1:${discovery}`])).toContain(
    `ws://127.0.0.1:${discovery}${INSPECTOR}?token=${TOKEN}`,
  );
  expect(await status(discovery, INSPECTOR)).toBe(403);
  expect(await status(discovery, `${INSPECTOR}?token=${TOKEN}`)).toBe(101);
});

describe("the discovery port", () => {
  it.each([
    ["Chrome's own request", [LOCAL]],
    ["localhost", ["Host: localhost:9222"]],
    ["the IPv6 loopback address", ["Host: [::1]:9222"]],
    ["a port forwarded from another one", ["Host: localhost:9333"]],
    ["no port", ["Host: localhost"]],
    ["an address typed into a browser", [LOCAL, "Sec-Fetch-Site: none"]],
  ])("lists targets for %s", async (_, headers) => {
    const { at, lines } = await discover();
    expect(await list(at, headers)).toContain(`token=${TOKEN}`);
    expect(lines).toEqual(["phone connected"]);
  });

  it.each([
    ["a rebound name", ["Host: rebound.example:9222"], "the host rebound"],
    ["a name that starts like an address", ["Host: 127.0.0.1.example"], "host"],
    ["a .localhost name", ["Host: app.localhost:9222"], "the host app"],
    ["a public address", ["Host: 8.8.8.8:9222"], "the host 8.8.8.8"],
    ["a network address", ["Host: 192.168.1.20:9222"], "the host 192"],
    ["an emulator's address", ["Host: 10.0.2.2:9222"], "the host 10.0.2.2"],
    ["a user name", ["Host: a.example@127.0.0.1:9222"], "the host a.example"],
    ["two hosts", [LOCAL, "Host: rebound.example"], "more than one host"],
    ["an empty host", ["Host:"], "no host"],
    ["another site", [LOCAL, "Origin: https://evil.example"], "evil.example"],
    ["a sandboxed page", [LOCAL, "Origin: null"], "page at null"],
    ["its own origin", [LOCAL, "Origin: http://127.0.0.1:9222"], "a web page"],
    ["DevTools's page", [LOCAL, "Origin: devtools://devtools"], "a web page"],
    [
      "a no-cors fetch",
      [LOCAL, "Sec-Fetch-Site: cross-site", "Sec-Fetch-Mode: no-cors"],
      "Sec-Fetch-Site: cross-site",
    ],
    [
      "a script tag",
      [LOCAL, "Sec-Fetch-Site: same-site", "Sec-Fetch-Dest: script"],
      "Sec-Fetch-Site: same-site",
    ],
    [
      "a page on the same origin",
      [LOCAL, "Sec-Fetch-Site: same-origin"],
      "Sec-Fetch-Site: same-origin",
    ],
  ])("refuses %s, and says so", async (_, headers, why) => {
    const { at, lines } = await discover();
    const answer = await list(at, headers);
    expect(answer).toContain("403 Forbidden");
    expect(answer).toContain(why);
    expect(answer).not.toContain(TOKEN);
    expect(lines.at(-1)).toContain(why);
  });

  it("refuses a request without a Host", async () => {
    const { at } = await discover();
    expect(await raw(at, "GET /json/list HTTP/1.0\r\n\r\n")).toContain(
      "403 Forbidden",
    );
    expect(await list(at, [])).toContain("400 Bad Request");
  });

  it("holds the inspector's sockets to the same hosts, and still opens them for DevTools", async () => {
    const { at } = await discover();
    const path = `${INSPECTOR}?token=${TOKEN}`;
    for (const host of ["10.0.2.2:9222", "app.localhost"])
      expect(await status(at, path, { host })).toBe(403);
    const origin = "devtools://devtools";
    expect(await status(at, path, { host: "localhost:9333", origin })).toBe(
      101,
    );
  });
});
