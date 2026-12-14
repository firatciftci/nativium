import { HeadlessHost } from "@nativium/core/internal/dev";
import { nativium } from "@nativium/vite";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { afterAll, expect, it, vi } from "vitest";
import { bundleApp } from "nativium/internal/build";

const root = fileURLToPath(new URL("fixtures/head", import.meta.url));

const PROBE = `JSON.stringify({
  title: document.title,
  lang: document.documentElement.lang,
  base: document.baseURI.slice(location.origin.length),
  head: [...document.head.children]
    .filter((element) => element.getAttribute("src") !== "/@vite/client")
    .map((element) => [element.localName, ...[...element.attributes].map(({ name, value }) => name + "=" + value)]),
  sheets: [...document.styleSheets].map((sheet) => [
    sheet.ownerNode.localName,
    sheet.href == null ? null : sheet.href.slice(location.origin.length),
    [...sheet.cssRules].map((rule) => rule.cssText),
  ]),
  linked: getComputedStyle(document.querySelector(".linked")).color,
  styled: getComputedStyle(document.querySelector(".styled")).color,
  order: globalThis.headOrder ?? null,
  theme: document.querySelector('meta[name="theme-color"]')?.content ?? null,
})`;

vi.stubEnv("VITE_HEAD_TITLE", "Head");
const server = await createServer({
  root,
  configFile: false,
  mode: "development",
  logLevel: "error",
  plugins: [nativium({ entry: "/main.js" })],
  server: { port: 0 },
});
await server.listen();
const url = server.resolvedUrls?.local[0] ?? "";
const browser = await chromium.launch();
const out = mkdtempSync(path.join(tmpdir(), "sn-head-"));

afterAll(async () => {
  await browser.close();
  await server.close();
  rmSync(out, { recursive: true, force: true });
}, 60_000);

async function inChromium(): Promise<unknown> {
  const page = await browser.newPage();
  try {
    await page.goto(url);
    await page.waitForFunction("globalThis.ready === true");
    return JSON.parse(String(await page.evaluate(PROBE)));
  } finally {
    await page.close();
  }
}

async function inHost(host: HeadlessHost): Promise<unknown> {
  try {
    await host.start();
    await vi.waitFor(
      () => {
        expect(host.evaluate("globalThis.ready")).toBe(true);
      },
      { timeout: 60_000, interval: 25 },
    );
    return JSON.parse(String(host.evaluate(PROBE)));
  } finally {
    host.close();
  }
}

it("carries the head of index.html into the native document as Chromium parses it, in development", async () => {
  const chromiumResult = await inChromium();
  expect(chromiumResult).toMatchObject({
    title: "Head",
    linked: "rgb(18, 52, 86)",
    styled: "rgb(101, 67, 33)",
    order: ["1", 1, true, "Head", true],
    base: "/base/",
    theme: "#123456",
    sheets: [
      ["link", "/head.css", expect.any(Array)],
      ["style", null, expect.any(Array)],
    ],
  });
  expect(await inHost(new HeadlessHost(url))).toEqual(chromiumResult);
}, 120_000);

it("carries the head of index.html into a release build, its stylesheets bundled", async () => {
  const chromiumResult = await inChromium();
  const { bundle } = await bundleApp(root, { outDir: out });
  const files = createHttpServer((request, response) => {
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
  await new Promise<void>((resolve) => files.listen(0, resolve));
  const address = files.address();
  const port =
    typeof address === "object" && address != null ? address.port : 0;
  try {
    expect(
      await inHost(
        new HeadlessHost(`http://localhost:${port}/`, {
          script: path.join(bundle, "main.js"),
        }),
      ),
    ).toEqual(chromiumResult);
  } finally {
    files.close();
  }
}, 300_000);
