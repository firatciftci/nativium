import type { AddressInfo } from "node:net";
import { HeadlessHost } from "@nativium/core/internal/dev";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer as createSite } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer, preview } from "vite";
import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  inject,
  it,
  vi,
} from "vitest";
import { bundleApp } from "nativium/internal/build";

type Notes = Record<string, unknown>;

const scratch = fileURLToPath(new URL(".scratch", import.meta.url));
mkdirSync(scratch, { recursive: true });
const root = mkdtempSync(path.join(scratch, "entry-nonce-"));
cpSync(new URL("fixtures/entry-nonce", import.meta.url), root, {
  recursive: true,
});
const POLICY = "script-src 'self' 'nonce-abc'";
const ENTRIES = ["nonced", "plain"];
const RAN = "entry ran, chunk ran";
const REFUSED = "entry TypeError, chunk TypeError";

const asked: Array<string> = [];
const other = createSite((request, response) => {
  asked.push(request.url ?? "");
  response.setHeader("access-control-allow-origin", "*");
  response.setHeader("content-type", "text/javascript");
  response.end("export default 1;");
});
await new Promise<void>((resolve) => {
  other.listen(0, "127.0.0.1", resolve);
});
const browser = await chromium.connect(inject("chromium"));

beforeEach(() => {
  const { port } = other.address() as AddressInfo;
  vi.stubEnv("POLICY", POLICY);
  vi.stubEnv("VITE_OTHER_SITE", `http://127.0.0.1:${port}`);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

afterAll(async () => {
  await browser.close();
  other.close();
  rmSync(root, { recursive: true, force: true });
});

async function noted(read: () => unknown): Promise<unknown> {
  return vi.waitFor(
    async () => {
      const value = await read();
      expect(value).toBeTypeOf("string");
      return value;
    },
    { timeout: 30_000, interval: 50 },
  );
}

async function inChromium(url: string): Promise<Notes> {
  const page = await browser.newPage();
  await page.goto(url);
  const notes: Notes = {};
  for (const entry of ENTRIES)
    notes[entry] = await noted(async () =>
      page.evaluate(`document.body.dataset.${entry}`),
    );
  await page.close();
  return notes;
}

async function inEngine(host: HeadlessHost, entry: string): Promise<unknown> {
  try {
    await host.start();
    return await noted(() => host.evaluate(`document.body.dataset.${entry}`));
  } finally {
    host.close();
  }
}

async function developed(): Promise<[Set<string>, Set<string>]> {
  let web = new Set<string>();
  const app = new Set<string>();
  for (const entry of ENTRIES) {
    vi.stubEnv("ENTRY", entry);
    const server = await createServer({
      root,
      server: { port: 0, host: "127.0.0.1" },
      logLevel: "error",
    });
    try {
      await server.listen();
      const url = server.resolvedUrls?.local[0] ?? "";
      asked.length = 0;
      await inChromium(url);
      web = new Set(asked.splice(0));
      await inEngine(new HeadlessHost(url), entry);
      for (const address of asked) app.add(address);
    } finally {
      await server.close();
    }
  }
  return [web, app];
}

async function released(): Promise<[Notes, Notes]> {
  let web: Notes = {};
  const app: Notes = {};
  for (const entry of ENTRIES) {
    vi.stubEnv("ENTRY", entry);
    const outDir = path.join(root, "dist", entry);
    const { bundle } = await bundleApp(root, { outDir, hasBytecode: false });
    const shown = await preview({
      root: outDir,
      configFile: false,
      build: { outDir: "web" },
      preview: {
        port: 0,
        host: "127.0.0.1",
        headers: { "Content-Security-Policy": POLICY },
      },
      logLevel: "error",
    });
    web = await inChromium(shown.resolvedUrls?.local[0] ?? "");
    await shown.close();
    const script = path.join(bundle, "main.js");
    app[entry] = await inEngine(
      new HeadlessHost("https://localhost/", { script }),
      entry,
    );
  }
  return [web, app];
}

it("gives the app's own import() the nonce of the script that starts the app, in development, as Chromium does", async () => {
  const [web, app] = await developed();
  expect(web).toEqual(new Set(["/nonced.js", "/nonced-chunk.js"]));
  expect(app).toEqual(web);
}, 240_000);

it("gives the app's own import() the nonce of the script that starts the app, in a release build, as Chromium does", async () => {
  const [plain, plainApp] = await released();
  expect(plain).toEqual({ nonced: REFUSED, plain: REFUSED });
  expect(plainApp).toEqual(plain);
  vi.stubEnv("CSP_NONCE", "abc");
  const [nonced, noncedApp] = await released();
  expect(nonced).toEqual({ nonced: RAN, plain: RAN });
  expect(noncedApp).toEqual(nonced);
}, 280_000);
