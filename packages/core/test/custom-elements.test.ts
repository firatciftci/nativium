import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, describe, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import { nativeHost } from "#renderer";
import { FormData } from "#web/form-data";
import Counter from "./fixtures/Counter.svelte";
import {
  customElementHelpers,
  customElementProbes,
} from "./fixtures/custom-element-probes.ts";

const { context: PHONE, meta: PHONE_META } = inject("phone");

render(Counter);
const host = nativeHost();
if (host == null) throw new Error("the headless host is not connected");
const ORIGIN = "http://app.test/";
host.url = ORIGIN;
installWindow();
Reflect.set(globalThis, "FormData", FormData);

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

const prelude = Object.entries(customElementHelpers)
  .map(([name, helper]) => `const ${name} = ${helper.toString()};`)
  .join("\n");

describe("custom elements match Chromium", () => {
  for (const [name, probe] of Object.entries(customElementProbes)) {
    it(name, async () => {
      const expected: unknown = await page.evaluate(
        `(() => { ${prelude} return ({ ${probe.toString()} })[${JSON.stringify(name)}](); })()`,
      );
      expect(await probe()).toEqual(expected);
    });
  }
});
