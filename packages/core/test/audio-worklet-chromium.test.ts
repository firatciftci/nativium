import { render } from "@nativium/svelte/headless";
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import * as webaudio from "#web/parts/webaudio";
import Counter from "./fixtures/Counter.svelte";

const { args, context: PHONE, meta: PHONE_META } = inject("phone");

const ORIGIN = "https://app.test/";
const server = await chromium.launchServer({ args });
const browser = await chromium.connect(server.wsEndpoint());
const page = await browser.newPage(PHONE);
await page.route(`${ORIGIN}**`, async (route) =>
  route.fulfill({
    body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
    contentType: "text/html",
  }),
);
await page.goto(ORIGIN);

const evaluate = Reflect.get(globalThis, "eval") as (source: string) => unknown;

afterAll(async () => {
  await server.kill();
});

const probe = readFileSync(
  new URL("fixtures/audio-worklet/probe.js", import.meta.url),
  "utf8",
);

it("runs audio worklets as Chromium does", async () => {
  const expected: unknown = JSON.parse(String(await page.evaluate(probe)));
  const app = render(Counter, { url: ORIGIN });
  for (const [name, value] of Object.entries(webaudio))
    Reflect.set(globalThis, name, value);
  try {
    expect(JSON.parse(String(await evaluate(probe)))).toEqual(expected);
  } finally {
    await app.destroy();
  }
}, 60_000);
