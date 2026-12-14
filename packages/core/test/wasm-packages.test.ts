import { render } from "@nativium/svelte/headless";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, expect, it } from "vitest";
import { sharedChromium } from "./fixtures/chromium.ts";
import Counter from "./fixtures/Counter.svelte";
import { ISOLATED, PACKAGES } from "./fixtures/wasm-packages/packages.ts";
import { webPage } from "./fixtures/wasm-packages/web.ts";

const root = path.resolve(import.meta.dirname, "../../..");
const browser = await sharedChromium();
const page = await webPage(browser);

afterAll(async () => {
  await browser.close();
});

async function load(url: string): Promise<ArrayBuffer> {
  const file = url.startsWith("/@fs/") ? url.slice(4) : path.join(root, url);
  const bytes = await readFile(file);
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  );
}

const runs = { ...PACKAGES, ...ISOLATED };

for (const [name, run] of Object.entries(runs))
  it(`runs ${name} as in Chromium`, { timeout: 300_000 }, async () => {
    const expected: unknown = await page.evaluate(
      async (key) =>
        (
          Reflect.get(globalThis, "wasmPackages") as (
            name: string,
          ) => Promise<unknown>
        )(key),
      name,
    );
    const app = render(Counter, { crossOriginIsolated: true });
    try {
      expect(await run(load)).toEqual(expected);
    } finally {
      await app.destroy();
    }
  });
