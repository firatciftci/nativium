import { HeadlessHost } from "@nativium/core/internal/dev";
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
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import type { App } from "nativium/internal/build";
import { bundleApp, compile } from "nativium/internal/build";
import { holdWatchdog } from "./frameworks/release.ts";

const root = fileURLToPath(
  new URL("fixtures/computed-worker", import.meta.url),
);
const library = path.join(root, "node_modules/computed-lib");
const WORKER = path.join("__nativium/deps/computed-lib@1.0.0/dist");

const FILES: Record<string, string> = {
  "package.json": JSON.stringify({
    name: "computed-lib",
    version: "1.0.0",
    type: "module",
    exports: { ".": "./dist/main.mjs" },
  }),
  "dist/main.mjs": `function workerURL() {
  const moduleURL = import.meta.url;
  if (!/^https?:/.test(moduleURL)) return "";
  const name = moduleURL.endsWith("-dev.mjs") ? "lib-worker-dev.mjs" : "lib-worker.mjs";
  const url = new URL(\`./\${name}\`, moduleURL);
  url.searchParams.set("v", "1.0.0");
  return url.href;
}
export function start(answer) {
  const worker = new Worker(workerURL(), { type: "module" });
  worker.onmessage = (event) => answer(event.data);
  worker.postMessage(20);
}
`,
  "dist/lib-worker.mjs": `import { twice } from "./lib-shared.mjs";
self.onmessage = (event) => postMessage(twice(event.data) + 2);
`,
  "dist/lib-worker-dev.mjs": `self.onmessage = () => postMessage("dev");
`,
  "dist/lib-shared.mjs": `export const twice = (value) => value * 2;
`,
};

const out = mkdtempSync(path.join(tmpdir(), "sn-computed-"));
const servers: Array<ReturnType<typeof createServer>> = [];
const built: { app: App | null } = { app: null };

async function serve(directory: string): Promise<string> {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const file = path.join(
      directory,
      url.pathname === "/" ? "index.html" : url.pathname,
    );
    if (existsSync(file) && statSync(file).isFile()) {
      response.setHeader(
        "content-type",
        /\.m?js$/.test(file) ? "text/javascript" : "text/html",
      );
      response.end(readFileSync(file));
      return;
    }
    response.statusCode = 404;
    response.end();
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address();
  return `http://localhost:${typeof address === "object" && address != null ? address.port : 0}/`;
}

beforeAll(async () => {
  holdWatchdog(120_000);
  for (const [name, source] of Object.entries(FILES)) {
    const file = path.join(library, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, source);
  }
  built.app = await bundleApp(root, { outDir: out, hasBytecode: false });
}, 120_000);

afterAll(() => {
  for (const server of servers) server.close();
  rmSync(out, { recursive: true, force: true });
  rmSync(path.join(root, "node_modules"), { recursive: true, force: true });
  rmSync(path.join(root, ".nativium"), { recursive: true, force: true });
  rmSync(path.join(root, "dist"), { recursive: true, force: true });
});

it("ships a dependency's worker whose URL it computes from import.meta.url on the web", async () => {
  const url = await serve(path.join(root, "dist/web"));
  const browser = await chromium.connect(inject("chromium"));
  try {
    const page = await browser.newPage();
    await page.goto(url);
    await page.waitForFunction(() => document.title !== "");
    expect(await page.title()).toBe("42");
  } finally {
    await browser.close();
  }
}, 30_000);

it("ships a dependency's worker whose URL it computes from import.meta.url in a native release", async () => {
  const bundle = built.app?.bundle ?? "";
  const workers = JSON.parse(
    readFileSync(path.join(bundle, "__nativium/workers.json"), "utf8"),
  ) as Array<string>;
  expect(workers).toContain(`${WORKER}/lib-worker.mjs`);
  const host = new HeadlessHost(await serve(bundle), {
    script: path.join(bundle, "main.js"),
  });
  try {
    await host.start();
    for (let attempt = 0; attempt < 400; attempt++) {
      if (host.evaluate("document.title") !== "") break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(host.evaluate("document.title")).toBe("42");
  } finally {
    host.close();
  }
  compile(bundle);
  expect(existsSync(path.join(bundle, WORKER, "lib-worker.hbc"))).toBe(true);
  expect(existsSync(path.join(bundle, WORKER, "lib-worker.mjs"))).toBe(false);
}, 60_000);
