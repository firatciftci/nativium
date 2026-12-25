import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import * as events from "#web/events";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";
import { installSettle } from "./fixtures/navigation-settle.ts";

const browser = await chromium.connect(inject("chromium"));
Reflect.set(globalThis, "AbortController", events.AbortController);
Reflect.set(globalThis, "AbortSignal", events.AbortSignal);

const evaluate = Reflect.get(globalThis, "eval") as (source: string) => unknown;

afterAll(async () => {
  await browser.close();
});

async function compare(name: string): Promise<void> {
  const source = readFileSync(
    new URL(`fixtures/navigation/${name}.js`, import.meta.url),
    "utf8",
  );
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.route("http://localhost/**", async (route) =>
    route.fulfill({
      body: "<!doctype html><html><body></body></html>",
      contentType: "text/html",
    }),
  );
  await page.goto("http://localhost/");
  await page.evaluate(installSettle);
  const expected: unknown = await page.evaluate(source);
  await page.close();
  const app = launch(Counter, { url: "http://localhost/" });
  try {
    installSettle();
    expect(JSON.parse(String(await evaluate(source)))).toEqual(
      JSON.parse(String(expected)),
    );
  } finally {
    await app.destroy();
  }
}

it("fires navigate, currententrychange, navigatesuccess, and navigateerror like Chromium", async () => {
  await compare("events");
});

it("keeps navigation API state and classic history state like Chromium", async () => {
  await compare("state");
});

it("handles interception, precommit handlers, and errors like Chromium", async () => {
  await compare("edges");
});

it("gives each frame window its own navigation object like Chromium", async () => {
  await compare("frames");
});
