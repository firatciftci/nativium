import { HeadlessHost } from "@nativium/core/internal/dev";
import { nativium } from "@nativium/vite";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { afterAll, expect, it, vi } from "vitest";
import { bundleApp } from "nativium/internal/build";
import { bundleOnVm, hasVm } from "./frameworks/vm.ts";

const root = fileURLToPath(new URL("fixtures/css-export", import.meta.url));
const link = path.join(root, "node_modules/styled-export");
if (!existsSync(link)) {
  mkdirSync(path.dirname(link), { recursive: true });
  symlinkSync("../styled", link);
}

const PROBE = 'document.querySelector(".styled").title';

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
const out = mkdtempSync(path.join(tmpdir(), "sn-css-export-"));
const built = bundleApp(root, { outDir: out, hasBytecode: false });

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

it("applies a package's CSS imported through an extensionless subpath export, in development", async () => {
  const chromiumResult = await inChromium();
  expect(chromiumResult).toEqual(["rgb(18, 52, 86)", "12px"]);
  expect(await inHost(new HeadlessHost(url))).toEqual(chromiumResult);
}, 120_000);

it("bundles a package's CSS imported through an extensionless subpath export into a release build", async () => {
  const chromiumResult = await inChromium();
  const { bundle } = await built;
  expect(readFileSync(path.join(bundle, "main.js"), "utf8")).not.toContain(
    "__vite_style__",
  );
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

(hasVm ? it : it.skip)(
  "runs that release build on the Hermes VM with the sheet added",
  async () => {
    await built;
    const lines = await bundleOnVm(out);
    expect(
      lines.filter((line) => /^(?:Uncaught|console\.error)/.test(line)),
      lines.join("\n"),
    ).toEqual([]);
    expect(
      lines.filter((line) => line.includes(".styled")),
      lines.join("\n"),
    ).toEqual([expect.stringMatching(/^vm sheet .*\.styled\s*\{/)]);
  },
  300_000,
);
