import { render } from "@nativium/svelte/headless";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { grantActivation } from "#web/events";
import Counter from "./fixtures/Counter.svelte";

const { args, context: PHONE, meta: PHONE_META } = inject("phone");

const ORIGIN = "https://app.test/";
const CLIP = path.resolve(
  import.meta.dirname,
  "../../../apps/lab/public/media/clip.mp4",
);
const STEPS = readFileSync(
  new URL("fixtures/picture-in-picture/steps.js", import.meta.url),
  "utf8",
);

const server = await chromium.launchServer({ args });
const browser = await chromium.connect(server.wsEndpoint());
const page = await browser.newPage(PHONE);
await page.route(`${ORIGIN}**`, async (route) => {
  if (new URL(route.request().url()).pathname === "/clip.mp4")
    return route.fulfill({
      body: readFileSync(CLIP),
      contentType: "video/mp4",
    });
  return route.fulfill({
    body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
    contentType: "text/html",
  });
});
await page.goto(ORIGIN);

const evaluate = Reflect.get(globalThis, "eval") as (source: string) => unknown;

afterAll(async () => {
  await server.close();
});

async function inChromium(): Promise<unknown> {
  await page.evaluate(`var SRC = "${ORIGIN}clip.mp4";\n${STEPS}`);
  const count = Number(await page.evaluate("steps.length"));
  for (let index = 0; index < count; index += 1) {
    await page.evaluate(
      `document.onclick = () => { steps[${index}]().then(() => console.log("step done")); }`,
    );
    const done = page.waitForEvent("console", {
      predicate: (message) => message.text() === "step done",
    });
    await page.mouse.click(5, 5);
    await done;
  }
  return JSON.parse(String(await page.evaluate("JSON.stringify(log)")));
}

async function inHeadless(): Promise<unknown> {
  const app = render(Counter, { url: ORIGIN });
  try {
    evaluate(
      `var SRC = ${JSON.stringify(pathToFileURL(CLIP).href)};\n${STEPS}`,
    );
    const steps = evaluate("steps") as Array<() => Promise<void>>;
    for (const step of steps) {
      grantActivation();
      await step();
    }
    return JSON.parse(String(evaluate("JSON.stringify(log)")));
  } finally {
    await app.destroy();
  }
}

it("enters and leaves picture in picture, and reports playback quality, as Chromium does", async () => {
  expect(await inHeadless()).toEqual(await inChromium());
}, 30_000);
