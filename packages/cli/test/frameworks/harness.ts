import type { Buffer } from "node:buffer";
import type { ChildProcess } from "node:child_process";
import { Controller, HeadlessHost } from "@nativium/core/internal/dev";
import { execFile, spawn } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import process, { env } from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, it, vi } from "vitest";
import { findServer } from "nativium/internal/servers";

const CLI = fileURLToPath(new URL("../../src/cli.ts", import.meta.url));
const BUNDLE = fileURLToPath(new URL("bundle.ts", import.meta.url));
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

const UNREACHABLE = "http://127.0.0.1:9/";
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

export const ENV = Object.fromEntries(
  Object.entries(env).filter(
    ([key]) =>
      !key.startsWith("VITEST") && key !== "NODE_ENV" && key !== "TEST",
  ),
);

export async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode != null) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGINT");
  await exited;
}

export function devServer(
  root: string,
  args: Array<string>,
): { child: ChildProcess; output: Array<string>; started: Promise<string> } {
  const output: Array<string> = [];
  const child = spawn(process.execPath, [CLI, "dev", ...args, "--port", "0"], {
    cwd: root,
    env: ENV,
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk: Buffer) => {
      output.push(chunk.toString());
    });
  const started = vi.waitFor(
    () => {
      expect(child.exitCode, output.join("")).toBeNull();
      return findServer(root).url;
    },
    { timeout: 120_000, interval: 100 },
  );
  return { child, output, started };
}

export function webServer(
  root: string,
  args: Array<string>,
  {
    script = VITE,
    variables = {},
  }: { script?: string; variables?: Record<string, string> } = {},
): { child: ChildProcess; output: Array<string>; started: Promise<string> } {
  const output: Array<string> = [];
  const child = spawn(process.execPath, [script, ...args], {
    cwd: root,
    env: { ...ENV, ...variables },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk: Buffer) => {
      output.push(chunk.toString());
    });
  const started = vi.waitFor(
    () => {
      expect(child.exitCode, output.join("")).toBeNull();
      const url = /(?:Local:|Listening on|running at)\s+(http:\/\/\S+)/.exec(
        output.join(""),
      )?.[1];
      expect(url).toBeDefined();
      return url ?? "";
    },
    { timeout: 120_000, interval: 100 },
  );
  return { child, output, started };
}

export async function bundleApp(root: string, out: string): Promise<string> {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [BUNDLE, root, out],
    { cwd: root, env: ENV, maxBuffer: 64 * 1024 * 1024 },
  );
  return JSON.parse(stdout.trim().split("\n").at(-1) ?? "") as string;
}

export async function rendersWithoutOrigin(
  bundle: string,
  title: string,
): Promise<void> {
  const host = new HeadlessHost(UNREACHABLE, {
    script: path.join(bundle, "main.js"),
  });
  try {
    await host.start();
    await vi.waitFor(
      () => {
        expect(host.evaluate(text("h1"))).toBe(title);
        expect(host.evaluate(ITEMS)).toBe(2);
      },
      { timeout: 60_000, interval: 25 },
    );
  } finally {
    host.close();
  }
}

export function testFramework(name: string, title: string): void {
  const root = fileURLToPath(
    new URL(`../../../../frameworks/${name}`, import.meta.url),
  );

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
      expect(await run(text(".count"))).toBe("Count: 0");
      for (const expected of ["Count: 1", "Count: 2"]) {
        await connected.drive("tap", [".count"], "headless");
        await vi.waitFor(async () => {
          expect(await run(text(".count"))).toBe(expected);
        });
      }
      expect(await run(ITEMS)).toBe(2);
      await connected.drive("type", [".name", "Ada"], "headless");
      await vi.waitFor(async () => {
        expect(await run(text(".echo"))).toBe("Hello, Ada");
      });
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
    const bundle = await bundleApp(root, out);
    const server = await serve(bundle);
    const host = new HeadlessHost(`http://localhost:${server.port}/`, {
      script: path.join(bundle, "main.js"),
    });
    try {
      expect(existsSync(path.join(bundle, "main.hbc"))).toBe(true);
      await host.start();
      await vi.waitFor(
        () => {
          expect(host.evaluate(text("h1"))).toBe(title);
        },
        { timeout: 60_000, interval: 25 },
      );
      expect(host.evaluate(text(".count"))).toBe("Count: 0");
      for (const expected of ["Count: 1", "Count: 2"]) {
        host.evaluate(tap(".count"));
        await vi.waitFor(() => {
          expect(host.evaluate(text(".count"))).toBe(expected);
        });
      }
      expect(host.evaluate(ITEMS)).toBe(2);
      host.evaluate(type(".name", "Ada"));
      await vi.waitFor(() => {
        expect(host.evaluate(text(".echo"))).toBe("Hello, Ada");
      });
    } finally {
      host.close();
      server.close();
      rmSync(out, { recursive: true, force: true });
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
  });
  expect(await read(".count")).toBe("Count: 0");
  await act(".count");
  await vi.waitFor(async () => {
    expect(await read(".count")).toBe("Count: 1");
  });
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
