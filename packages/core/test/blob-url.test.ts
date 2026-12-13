import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  inject,
  it,
} from "vitest";
import type { Headless } from "@nativium/core/headless";
import { blobProbes } from "./fixtures/blob-probes.ts";
import Counter from "./fixtures/Counter.svelte";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const ORIGIN = "http://app.test/";
const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(PHONE);
await page.route(`${ORIGIN}**`, async (route) =>
  route.fulfill({
    body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
    contentType: "text/html",
  }),
);
await page.goto(ORIGIN);

const session: { app: Headless | null } = { app: null };

beforeEach(() => {
  session.app = render(Counter);
});

afterEach(async () => {
  await session.app?.destroy();
});

afterAll(async () => {
  await browser.close();
});

async function inWorker(name: string, source: string): Promise<unknown> {
  const worker = new Worker(
    new URL("fixtures/workers/probe.ts", import.meta.url),
    { type: "module" },
  );
  const result = await new Promise((resolve) => {
    worker.addEventListener("message", (event) => {
      resolve(event.data);
    });
    worker.postMessage({ name, source });
  });
  worker.terminate();
  return result;
}

describe("blob URLs match Chromium", () => {
  for (const [name, probe] of Object.entries(blobProbes)) {
    it(name, async () => {
      const source = probe.toString();
      const expected: unknown = await page.evaluate(
        `({ ${source} })[${JSON.stringify(name)}]()`,
      );
      expect(await inWorker(name, source)).toEqual(expected);
    });
  }
});
