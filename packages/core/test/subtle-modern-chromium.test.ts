import { render } from "@nativium/svelte/headless";
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
await page.route("http://localhost/", async (route) =>
  route.fulfill({
    body: "<!doctype html><html><body></body></html>",
    contentType: "text/html",
  }),
);
await page.goto("http://localhost/");

const evaluate = Reflect.get(globalThis, "eval") as (source: string) => unknown;

afterAll(async () => {
  await browser.close();
});

async function compare(name: string): Promise<void> {
  const source = readFileSync(
    new URL(`fixtures/subtle/${name}.js`, import.meta.url),
    "utf8",
  );
  const expected: unknown = await page.evaluate(source);
  const app = render(Counter);
  try {
    expect(JSON.parse(String(await evaluate(source)))).toEqual(
      JSON.parse(String(expected)),
    );
  } finally {
    await app.destroy();
  }
}

it("runs ML-KEM, ML-DSA, ChaCha20-Poly1305, and getPublicKey like Chromium", async () => {
  await compare("modern");
});

it("answers SubtleCrypto.supports like Chromium", async () => {
  await compare("supports");
});
