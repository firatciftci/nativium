import type { Browser, Page } from "playwright-core";
import { render } from "@nativium/svelte/headless";
import process from "node:process";
import { runInThisContext } from "node:vm";
import { chromium } from "playwright-core";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import * as webgl from "#web/parts/webgl";
import Canvas from "./fixtures/canvas/Canvas.svelte";
import { khronosCase, khronosPages } from "./khronos.ts";

const ORIGIN = "https://app.test/";
const ROOT = process.env.SN_KHRONOS;
const session: { browser: Browser | null; page: Page | null } = {
  browser: null,
  page: null,
};

type Results = Array<[number, string]>;

function failures(results: Results): Array<string> {
  return results
    .filter(([isPassing]) => isPassing === 0)
    .map(([, text]) => text);
}

describe.runIf(ROOT != null)(
  "khronos WebGL conformance against Chromium",
  () => {
    beforeAll(async () => {
      installWindow();
      for (const [name, value] of Object.entries(webgl))
        if (name.startsWith("WebGL")) Reflect.set(globalThis, name, value);
      render(Canvas);
      const browser = await chromium.connect(inject("chromium"));
      const page = await browser.newPage(inject("phone").context);
      await page.route(`${ORIGIN}**`, async (route) =>
        route.fulfill({
          body: "<!doctype html><html><body></body></html>",
          contentType: "text/html",
          headers: {
            "Cross-Origin-Opener-Policy": "same-origin",
            "Cross-Origin-Embedder-Policy": "require-corp",
          },
        }),
      );
      session.browser = browser;
      session.page = page;
    });

    afterAll(async () => {
      await session.browser?.close();
    });

    it.for<string>(ROOT == null ? [] : khronosPages(ROOT))(
      "%s",
      { timeout: 180_000 },
      async (name, { skip }) => {
        const { page } = session;
        if (page == null) throw new Error("Chromium did not start");
        const source = khronosCase(ROOT ?? "", name);
        await page.goto(ORIGIN);
        const expected = JSON.parse(await page.evaluate(source)) as Results;
        if (failures(expected).includes("timed out"))
          skip("the page times out in Chromium");
        const actual = JSON.parse(
          await (runInThisContext(source) as Promise<string>),
        ) as Results;
        expect({ count: actual.length, failures: failures(actual) }).toEqual({
          count: expected.length,
          failures: failures(expected),
        });
      },
    );
  },
);
