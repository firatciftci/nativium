import { HeadlessHost } from "@nativium/core/internal/dev";
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { releaseCopy } from "./frameworks/release.ts";

const counter = fileURLToPath(
  new URL("../../../apps/counter", import.meta.url),
);
const SOURCE = readFileSync(
  new URL(
    "../../core/test/fixtures/navigation/transitions.js",
    import.meta.url,
  ),
  "utf8",
);
const COLLECT = `JSON.stringify([sessionStorage.getItem("step"), ...[1, 2, 3].map((n) => JSON.parse(sessionStorage.getItem("events" + n) ?? "[]"))])`;

async function until(read: () => Promise<unknown>): Promise<unknown> {
  for (let attempt = 0; attempt < 400; attempt++) {
    try {
      const value = JSON.parse(String(await read())) as Array<unknown>;
      if (value[0] === "3" && JSON.stringify(value[2]).includes("finished")) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        return JSON.parse(String(await read()));
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("timed out");
}

const out = mkdtempSync(path.join(tmpdir(), "sn-bundle-"));
const built = { bundle: "" };

beforeAll(async () => {
  built.bundle = await releaseCopy(counter, out);
  appendFileSync(path.join(built.bundle, "main.js"), `\n${SOURCE}`);
}, 300_000);

afterAll(() => {
  rmSync(out, { recursive: true, force: true });
});

it("carries view transitions across document navigations with pageswap and pagereveal like Chromium", async () => {
  const browser = await chromium.connect(inject("chromium"));
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.route("http://localhost/**", async (route) =>
    route.fulfill({
      body: `<!doctype html><html><body><script>${SOURCE}</script></body></html>`,
      contentType: "text/html",
    }),
  );
  await page.goto("http://localhost/");
  const expected = await until(async () => page.evaluate(COLLECT));
  await browser.close();
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const file = path.join(built.bundle, url.pathname);
    if (existsSync(file) && statSync(file).isFile()) {
      response.end(readFileSync(file));
      return;
    }
    response.statusCode = 404;
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as { port: number };
  const host = new HeadlessHost(`http://localhost:${port}/`, {
    script: path.join(built.bundle, "main.js"),
  });
  try {
    await host.start();
    expect(await until(async () => host.evaluate(COLLECT))).toEqual(expected);
  } finally {
    host.close();
    server.close();
  }
}, 30_000);
