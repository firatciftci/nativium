import { render } from "@nativium/svelte/headless";
import { Buffer } from "node:buffer";
import vm from "node:vm";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import type { Scenario } from "./fixtures/wasm-probes.ts";
import Counter from "./fixtures/Counter.svelte";
import { ATOMICS_MODULE } from "./fixtures/wasm-packages/atomics.ts";
import { assemble, SCENARIOS } from "./fixtures/wasm-probes.ts";

const modules = await assemble();
const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
await page.route("http://localhost/", async (route) =>
  route.fulfill({
    body: "<!doctype html><html><body></body></html>",
    contentType: "text/html",
  }),
);
await page.goto("http://localhost/");
const isolated = await browser.newPage({
  viewport: { width: 390, height: 844 },
});
await isolated.route("http://localhost/", async (route) =>
  route.fulfill({
    body: "<!doctype html><html><body></body></html>",
    contentType: "text/html",
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  }),
);
await isolated.goto("http://localhost/");

afterAll(async () => {
  await browser.close();
});

async function compare(
  scenario: Scenario,
  isCrossOriginIsolated = false,
): Promise<void> {
  const expected = await (isCrossOriginIsolated ? isolated : page).evaluate(
    scenario,
    modules,
  );
  const app = render(Counter, { crossOriginIsolated: isCrossOriginIsolated });
  try {
    const actual = await scenario(modules);
    const source = vm.runInNewContext("Function.prototype.toString") as (
      this: unknown,
    ) => string;
    expect(source.call(WebAssembly.Module)).not.toContain("[native code]");
    expect(actual).toEqual(expected);
  } finally {
    await app.destroy();
  }
}

for (const { title, run, isolation } of Object.values(SCENARIOS))
  it(
    title,
    async () => {
      for (const isCrossOriginIsolated of isolation)
        await compare(run, isCrossOriginIsolated);
    },
    30_000,
  );

it("inlines the atomics module that the probes assemble", () => {
  expect(ATOMICS_MODULE).toBe(
    Buffer.from(modules.atomics ?? []).toString("base64"),
  );
});
