import type { Buffer } from "node:buffer";
import type { ChildProcess } from "node:child_process";
import {
  Controller,
  HeadlessHost,
  hubURL,
  withToken,
} from "@nativium/core/internal/dev";
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { expect, it, vi } from "vitest";
import { lanAddress, onHost } from "#phones";
import { liveServers } from "nativium/internal/servers";
import { copyApp, env, releaseBuild, releaseCopy } from "./release.ts";
import { testOnVm } from "./vm.ts";

const CLI = fileURLToPath(new URL("../../src/cli.ts", import.meta.url));
const VITE = path.join(
  path.dirname(fileURLToPath(import.meta.resolve("vite/package.json"))),
  "bin/vite.js",
);

const FIND = `((selector) => {
  const search = (root) => {
    const found = root.querySelector(selector);
    if (found != null) return found;
    for (const element of root.querySelectorAll("*")) {
      const inner = element.shadowRoot == null ? null : search(element.shadowRoot);
      if (inner != null) return inner;
    }
    return null;
  };
  return search(document);
})`;

export function text(selector: string): string {
  return String.raw`${FIND}(${JSON.stringify(selector)})?.textContent.replaceAll(/\s+/g, " ").trim() ?? null`;
}

export function tap(selector: string): string {
  return `${FIND}(${JSON.stringify(selector)}).click()`;
}

function type(selector: string, value: string): string {
  return `(() => {
    const input = ${FIND}(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, data: ${JSON.stringify(value)}, inputType: "insertText" }));
  })()`;
}

export const HEADING_COLOR =
  'getComputedStyle(document.querySelector("h1")).color';

export const UNREACHABLE = "http://127.0.0.1:9/";
export const SETTLE = { timeout: 30_000, interval: 50 };

const STORED =
  '(() => { try { localStorage.getItem("a"); return "read"; } catch (error) { return error.name; } })()';
const ITEMS = `${FIND}("ul").querySelectorAll("li").length`;

async function serve(
  bundle: string,
): Promise<{ close: () => void; port: number }> {
  const server = createServer((request, response) => {
    const file = path.join(
      bundle,
      new URL(request.url ?? "/", "http://localhost").pathname,
    );
    if (existsSync(file) && statSync(file).isFile()) {
      response.end(readFileSync(file));
      return;
    }
    response.statusCode = 404;
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address();
  return {
    close: () => server.close(),
    port: typeof address === "object" && address != null ? address.port : 0,
  };
}

export async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode != null || child.signalCode != null) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGINT");
  await exited;
}

export function devServer(
  root: string,
  args: Array<string>,
  variables: Record<string, string> = {},
): { child: ChildProcess; output: Array<string>; started: Promise<string> } {
  const output: Array<string> = [];
  const child = spawn(process.execPath, [CLI, "dev", ...args, "--port", "0"], {
    cwd: root,
    env: { ...env, ...variables },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk: Buffer) => {
      output.push(chunk.toString());
    });
  const started = vi.waitFor(
    () => {
      expect(child.exitCode, output.join("")).toBeNull();
      const url = liveServers(root).find(
        (server) => server.pid === child.pid,
      )?.url;
      expect(url).toBeDefined();
      return url ?? "";
    },
    { timeout: 120_000, interval: 100 },
  );
  return { child, output, started };
}

const ANNOUNCE = `data:text/javascript,${encodeURIComponent(
  'import { Server } from "node:net"; const { listen } = Server.prototype; Server.prototype.listen = function (...args) { this.once("listening", () => { const address = this.address(); if (typeof address === "object" && address != null) console.log("Listening on http://127.0.0.1:" + address.port + "/"); }); return listen.apply(this, args); };',
)}`;

export function webServer(
  root: string,
  args: Array<string>,
  {
    script = VITE,
    variables = {},
    isAnnounced = false,
  }: {
    script?: string;
    variables?: Record<string, string>;
    isAnnounced?: boolean;
  } = {},
): { child: ChildProcess; output: Array<string>; started: Promise<string> } {
  const output: Array<string> = [];
  const announce = isAnnounced ? ["--import", ANNOUNCE] : [];
  const shared = script === VITE ? ["--bypass-lock"] : [];
  const command = [...announce, script, ...args, ...shared];
  const child = spawn(process.execPath, command, {
    cwd: root,
    env: { ...env, ...variables },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk: Buffer) => {
      output.push(chunk.toString());
    });
  const started = vi.waitFor(
    () => {
      expect(child.exitCode, output.join("")).toBeNull();
      const url =
        /(?:Local:?|[Ll]istening on|running at)\s+(http:\/\/\S+)/.exec(
          stripVTControlCharacters(output.join("")),
        )?.[1];
      expect(url).toBeDefined();
      return url ?? "";
    },
    { timeout: 120_000, interval: 100 },
  );
  return { child, output, started };
}

export async function releaseBundle(
  root: string,
  into: string,
): Promise<{ app: string; bundle: string }> {
  const app = path.join(await releaseBuild(root), "app");
  const bundle = await releaseCopy(root, into);
  return { app, bundle };
}

function newerStores(folder: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const name of ["storage", "cache", "data"]) {
    const file = path.join(folder, `${name}.sqlite`);
    const database = new DatabaseSync(file);
    database.exec("PRAGMA user_version = 2");
    database.close();
    files[name] = file;
  }
  return files;
}

export async function rendersWithoutOrigin(
  bundle: string,
  title: string,
  color: string | null = null,
): Promise<void> {
  const folder = mkdtempSync(path.join(tmpdir(), "nativium-newer-"));
  const newer = newerStores(folder);
  const contents = (): Array<string> =>
    Object.values(newer).map((file) => readFileSync(file, "base64"));
  const before = contents();
  try {
    for (const stores of [{}, newer]) {
      const host = new HeadlessHost(UNREACHABLE, {
        script: path.join(bundle, "main.js"),
        ...stores,
      });
      try {
        await host.start();
        await vi.waitFor(
          () => {
            expect(host.evaluate(text("h1"))).toBe(title);
            expect(host.evaluate(ITEMS)).toBe(2);
            if (color != null) expect(host.evaluate(HEADING_COLOR)).toBe(color);
          },
          { timeout: 60_000, interval: 25 },
        );
        expect(host.evaluate(STORED)).toBe(
          stores === newer ? "NotSupportedError" : "read",
        );
      } finally {
        host.close();
      }
    }
    expect(contents()).toEqual(before);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export function testFramework(
  name: string,
  title: string,
  color: string | null = null,
): void {
  const root = fileURLToPath(
    new URL(`../../../../frameworks/${name}`, import.meta.url),
  );
  testOnVm(`frameworks/${name}`);

  it(`runs ${title} in development`, async () => {
    const { child, output, started } = devServer(root, ["headless"]);
    let controller: Controller | null = null;
    try {
      const url = await started;
      const entry = /<script type="module" src="([^"]+)"/.exec(
        readFileSync(path.join(root, "index.html"), "utf8"),
      )?.[1];
      const browser = fetch(new URL(entry ?? "/", url));
      const connected = await Controller.connect(url);
      controller = connected;
      const run = async (code: string): Promise<unknown> =>
        connected.drive("eval", [code], "headless");
      await vi.waitFor(
        async () => {
          expect(await run(text("h1")), output.join("")).toBe(title);
        },
        { timeout: 120_000, interval: 100 },
      );
      if (color != null) expect(await run(HEADING_COLOR)).toBe(color);
      expect(await run(text(".count"))).toBe("Count: 0");
      for (const expected of ["Count: 1", "Count: 2"]) {
        await connected.drive("tap", [".count"], "headless");
        await vi.waitFor(async () => {
          expect(await run(text(".count"))).toBe(expected);
        }, SETTLE);
      }
      expect(await run(ITEMS)).toBe(2);
      await connected.drive("type", [".name", "Ada"], "headless");
      await vi.waitFor(async () => {
        expect(await run(text(".echo"))).toBe("Hello, Ada");
      }, SETTLE);
      const { status } = await browser;
      expect(status).toBe(200);
    } catch (error) {
      throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
    } finally {
      controller?.close();
      await stop(child);
    }
  }, 300_000);

  it(`runs ${title} in a release build`, async () => {
    const out = mkdtempSync(path.join(tmpdir(), `nativium-${name}-`));
    const { bundle } = await releaseBundle(root, out);
    const server = await serve(bundle);
    const host = new HeadlessHost(`http://localhost:${server.port}/`, {
      script: path.join(bundle, "main.js"),
    });
    try {
      await host.start();
      await vi.waitFor(
        () => {
          expect(host.evaluate(text("h1"))).toBe(title);
        },
        { timeout: 60_000, interval: 25 },
      );
      if (color != null) expect(host.evaluate(HEADING_COLOR)).toBe(color);
      expect(host.evaluate(text(".count"))).toBe("Count: 0");
      for (const expected of ["Count: 1", "Count: 2"]) {
        host.evaluate(tap(".count"));
        await vi.waitFor(() => {
          expect(host.evaluate(text(".count"))).toBe(expected);
        }, SETTLE);
      }
      expect(host.evaluate(ITEMS)).toBe(2);
      host.evaluate(type(".name", "Ada"));
      await vi.waitFor(() => {
        expect(host.evaluate(text(".echo"))).toBe("Hello, Ada");
      }, SETTLE);
    } finally {
      host.close();
      server.close();
      rmSync(out, { recursive: true, force: true });
    }
  }, 300_000);
}

async function statusOf(url: string): Promise<number> {
  const { status } = await fetch(url);
  return status;
}

async function opened(url: string): Promise<WebSocket> {
  const socket = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve());
    socket.addEventListener("error", () => reject(new Error("refused")));
  });
  return socket;
}

async function inspects(url: string): Promise<unknown> {
  const response = await fetch(withToken(new URL("/json/list", url).href));
  const [target] = (await response.json()) as Array<{
    webSocketDebuggerUrl: string;
  }>;
  const socket = await opened(target?.webSocketDebuggerUrl ?? "");
  const reply = new Promise((resolve) => {
    socket.addEventListener("message", ({ data }) => {
      resolve(JSON.parse(String(data)));
    });
    socket.addEventListener("close", () => resolve("closed"));
  });
  const expression = "6 * 7";
  socket.send(
    JSON.stringify({
      id: 1,
      method: "Runtime.evaluate",
      params: { expression },
    }),
  );
  const answer = await reply;
  socket.close();
  return answer;
}

async function upgrade(url: string, target: string): Promise<void> {
  const { port, host } = new URL(url);
  await new Promise<void>((resolve, reject) => {
    const socket = connect(Number(port), "127.0.0.1", () => {
      socket.write(
        `GET ${target} HTTP/1.1\r\nHost: ${host}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`,
      );
    });
    socket.setTimeout(1000, () => socket.destroy());
    socket.on("error", reject);
    socket.on("close", () => resolve());
    socket.resume();
  });
}

async function discoveryPorts(url: string): Promise<Array<number>> {
  const { port } = new URL(url);
  const found: Array<number> = [];
  for (let at = 9222; at < 9232; at++) {
    try {
      const response = await fetch(`http://127.0.0.1:${at}/json/list`);
      const targets = await response.text();
      if (targets.includes(`"http://localhost:${port}/"`)) found.push(at);
    } catch {}
  }
  return found;
}

export function testRestart(name: string, title: string, file: string): void {
  it(`runs an app under ${title} again after each edit of ${file}, which restarts Vite`, async () => {
    const root = fileURLToPath(
      new URL(`../../../../frameworks/${name}`, import.meta.url),
    );
    const scratch = fileURLToPath(new URL("../.scratch", import.meta.url));
    mkdirSync(scratch, { recursive: true });
    const app = mkdtempSync(path.join(scratch, `${name}-`));
    copyApp(root, path.join(app, name));
    const { child, output, started } = devServer(path.join(app, name), []);
    const hosts: Array<HeadlessHost> = [];
    try {
      const url = await started;
      const count = (line: string): number =>
        output.join("").split(line).length - 1;
      for (const edits of [0, 1, 2]) {
        if (edits > 0) {
          const before = count("server restarted");
          writeFileSync(path.join(app, name, file), `RESTART=${edits}\n`);
          await vi.waitFor(() => {
            const restarts = count("server restarted");
            expect(restarts).toBeGreaterThan(before);
            expect(restarts).toBe(count("restarting server"));
            expect(count("headless disconnected")).toBe(edits);
          }, SETTLE);
        }
        const host = new HeadlessHost(url);
        hosts.push(host);
        await host.start();
        await vi.waitFor(() => {
          expect(host.evaluate(text("h1"))).toBe(title);
        }, SETTLE);
        await vi.waitFor(async () => {
          expect(await discoveryPorts(url)).toHaveLength(1);
        }, SETTLE);
      }
    } catch (error) {
      throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
    } finally {
      for (const host of hosts) host.close();
      await stop(child);
      rmSync(app, { recursive: true, force: true });
    }
  }, 300_000);
}

export function testNetwork(name: string, title: string): void {
  const root = fileURLToPath(
    new URL(`../../../../frameworks/${name}`, import.meta.url),
  );
  const network = lanAddress() ?? "";

  it(`keeps ${title}'s dev server on this computer without --lan, running after a broken address, and open to DevTools`, async () => {
    const { child, output, started } = devServer(root, ["headless"]);
    try {
      const url = await started;
      await vi.waitFor(async () => {
        expect(await statusOf(onHost(url, "127.0.0.1"))).toBe(200);
      }, SETTLE);
      await expect(fetch(onHost(url, network))).rejects.toThrow("fetch failed");
      for (const target of ["//", "/__nativium/inspector/%"])
        await upgrade(url, target);
      expect(await statusOf(url), output.join("")).toBe(200);
      expect(child.exitCode, output.join("")).toBeNull();
      expect(await inspects(url)).toMatchObject({
        id: 1,
        result: { result: { value: 42 } },
      });
    } catch (error) {
      throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
    } finally {
      await stop(child);
    }
  }, 300_000);

  it(`opens ${title}'s dev server to the network with --lan, and prints what connects from there`, async () => {
    const { child, output, started } = devServer(root, ["headless", "--lan"]);
    try {
      const url = onHost(await started, network);
      await vi.waitFor(async () => {
        expect(await statusOf(url)).toBe(200);
      }, SETTLE);
      const socket = await opened(hubURL(url));
      const device = { name: "tester", platform: "android" };
      socket.send(JSON.stringify({ channel: "hello", role: "device", device }));
      await vi.waitFor(() => {
        expect(output.join("")).toContain(`tester connected from ${network}`);
      }, SETTLE);
      socket.close();
    } catch (error) {
      throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
    } finally {
      await stop(child);
    }
  }, 300_000);
}

export async function walkRoutes(
  title: string,
  run: (code: string) => unknown,
  act: (selector: string) => unknown,
): Promise<void> {
  const read = async (selector: string): Promise<unknown> =>
    run(text(selector));
  await vi.waitFor(
    async () => {
      expect(await read("h1")).toBe(title);
    },
    { timeout: 120_000, interval: 50 },
  );
  await vi.waitFor(async () => {
    expect(await run('document.querySelectorAll("li").length')).toBe(2);
  }, SETTLE);
  expect(await read(".count")).toBe("Count: 0");
  await act(".count");
  await vi.waitFor(async () => {
    expect(await read(".count")).toBe("Count: 1");
  }, SETTLE);
  const navigated = { timeout: 60_000, interval: 50 };
  await act(".about");
  await vi.waitFor(async () => {
    expect(await read(".message")).toBe("From the server");
  }, navigated);
  expect(await run("location.pathname")).toBe("/about");
  await act(".home");
  await vi.waitFor(async () => {
    expect(await read("h1")).toBe(title);
  }, navigated);
  await vi.waitFor(async () => {
    expect(await run('document.querySelectorAll("li").length')).toBe(2);
  }, navigated);
}
