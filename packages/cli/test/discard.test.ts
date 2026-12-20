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
const SOURCE = `
const filler = document.createElement("div");
filler.style.height = "5000px";
document.body.append(filler);
`;
const PREPARE = `history.pushState(null, "", "/notes?page=2"); sessionStorage.setItem("draft", "kept"); scrollTo(0, 700); scrollY`;
const READ = `JSON.stringify([document.wasDiscarded, location.pathname + location.search, sessionStorage.getItem("draft"), navigation.activation?.navigationType, scrollY])`;

async function settled(read: () => Promise<unknown>): Promise<Array<unknown>> {
  let state: Array<unknown> = [];
  for (let attempt = 0; attempt < 200; attempt++) {
    try {
      state = JSON.parse(String(await read())) as Array<unknown>;
      if (state[4] === 700) return state;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return state;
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

it("restores the URL, session storage, and scroll position after the system discards the app", async () => {
  const browser = await chromium.connect(inject("chromium"));
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.route("http://localhost/**", async (route) =>
    route.fulfill({
      body: `<!doctype html><html><body><script>${SOURCE}</script></body></html>`,
      contentType: "text/html",
    }),
  );
  await page.goto("http://localhost/");
  await page.evaluate(PREPARE);
  await page.reload();
  const reloaded = await settled(async () => page.evaluate(READ));
  await browser.close();
  expect(reloaded).toEqual([false, "/notes?page=2", "kept", "reload", 700]);

  const { bundle } = built;
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const file = path.join(bundle, url.pathname);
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
    script: path.join(bundle, "main.js"),
  });
  try {
    await host.start();
    expect(host.evaluate(PREPARE)).toBe(700);
    host.evaluate("__nativium.visibility(true)");
    await host.discard();
    expect(await settled(async () => host.evaluate(READ))).toEqual([
      true,
      ...reloaded.slice(1),
    ]);
  } finally {
    host.close();
    server.close();
  }
}, 30_000);
