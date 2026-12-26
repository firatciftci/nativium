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
  new URL("../../core/test/fixtures/navigation/documents.js", import.meta.url),
  "utf8",
);
const COLLECT = `JSON.stringify([sessionStorage.getItem("log"), ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => sessionStorage.getItem("events" + n))])`;
const STEPS = 8;

async function until(read: () => Promise<unknown>): Promise<unknown> {
  for (let attempt = 0; attempt < 400; attempt++) {
    try {
      const value = await read();
      const log = JSON.parse(String(value)) as Array<string | null>;
      if ((JSON.parse(log[0] ?? "[]") as Array<unknown>).length === STEPS)
        return JSON.parse(String(value));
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

it("activates documents after reloads, traversals, pushes, and replaces like Chromium", async () => {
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
