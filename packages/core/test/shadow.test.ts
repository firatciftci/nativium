import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, describe, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import { nativeHost } from "#renderer";
import Counter from "./fixtures/Counter.svelte";
import { shadowHelpers, shadowProbes } from "./fixtures/shadow-probes.ts";

const { context: PHONE, meta: PHONE_META } = inject("phone");

render(Counter);
const host = nativeHost();
if (host == null) throw new Error("the headless host is not connected");
const ORIGIN = "http://app.test/";
host.url = ORIGIN;
installWindow();

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(PHONE);
await page.route(`${ORIGIN}**`, async (route) =>
  route.fulfill({
    body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
    contentType: "text/html",
  }),
);
await page.goto(ORIGIN);

afterAll(async () => {
  await browser.close();
});

const prelude = Object.entries(shadowHelpers)
  .map(([name, helper]) => `const ${name} = ${helper.toString()};`)
  .join("\n");

describe("shadow DOM matches Chromium", () => {
  for (const [name, probe] of Object.entries(shadowProbes)) {
    it(name, async () => {
      const expected: unknown = await page.evaluate(
        `(() => { ${prelude} return ({ ${probe.toString()} })[${JSON.stringify(name)}](); })()`,
      );
      expect(await probe()).toEqual(expected);
    });
  }
});
