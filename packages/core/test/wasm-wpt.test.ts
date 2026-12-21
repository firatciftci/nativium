import vm from "node:vm";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";
import type { WptResult } from "./wasm-wpt.ts";
import { sharedChromium } from "./fixtures/chromium.ts";
import Counter from "./fixtures/Counter.ts";
import { hasWpt, wptBundle, wptCases, wptDifferences } from "./wasm-wpt.ts";

const DIFFERENT_PRIVATE_FIELDS = new Set([
  "gc/exported-object.tentative.any.js",
]);
const cases = hasWpt() ? wptCases() : ["(no checkout; run pnpm wasm:wpt)"];
const browser = await sharedChromium({
  args: inject("phone").args,
  channel: "chromium",
});
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
await page.route("http://localhost/", async (route) =>
  route.fulfill({
    body: "<!doctype html><html><body></body></html>",
    contentType: "text/html",
  }),
);
await page.goto("http://localhost/");

afterAll(async () => {
  await browser.close();
});

it.skipIf(!hasWpt()).for(cases)(
  "wPT wasm/jsapi/%s matches Chromium",
  { timeout: 120_000 },
  async (name) => {
    const bundle = wptBundle(name);
    const expected = await page.evaluate<WptResult>(bundle);
    const app = launch(Counter);
    try {
      const actual = (await vm.runInThisContext(bundle)) as WptResult;
      const differences = wptDifferences(actual, expected);
      if (DIFFERENT_PRIVATE_FIELDS.has(name))
        expect(differences).not.toEqual([]);
      else expect(differences).toEqual([]);
    } finally {
      await app.destroy();
    }
  },
);
