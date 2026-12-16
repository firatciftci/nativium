import { render } from "@nativium/svelte/headless";
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";
import { capabilityAnswers } from "./fixtures/media-capabilities-probes.ts";
import { splitFragments } from "./fixtures/mse-split.ts";

const { args, context: PHONE, meta: PHONE_META } = inject("phone");

const ORIGIN = "https://app.test/";
const server = await chromium.launchServer({
  args: [...args, "--autoplay-policy=no-user-gesture-required"],
});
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
  await server.close();
});

function fixture(file: string): string {
  return readFileSync(
    new URL(`fixtures/mse-worker/${file}`, import.meta.url),
    "utf8",
  )
    .trim()
    .replace(/;$/u, "");
}

const fixtures = {
  video: splitFragments(new URL("fixtures/mse/video.mp4", import.meta.url)),
  audio: splitFragments(new URL("fixtures/mse/audio.mp4", import.meta.url)),
};

async function compare(
  source: string,
  shape: (value: unknown) => unknown = (value) => value,
): Promise<void> {
  const expected = shape(JSON.parse(String(await page.evaluate(source))));
  const app = render(Counter, { url: ORIGIN });
  try {
    expect(shape(JSON.parse(String(await evaluate(source))))).toEqual(expected);
  } finally {
    await app.destroy();
  }
}

const NOT_YET = new Set(["source webm", "source mp3", "source hevc"]);

function softwareDecoding(value: unknown): unknown {
  return (value as Array<Array<unknown>>)
    .filter((line) => !NOT_YET.has(String(line[0])))
    .map((line) =>
      typeof line[1] === "boolean"
        ? [line[0], line[1], line[2], line[4]]
        : line,
    );
}

it("answers MediaCapabilities queries in a dedicated worker as Chromium does", async () => {
  const body = `(${capabilityAnswers.toString()})().then((log) => postMessage(JSON.stringify(log)));`;
  Reflect.set(globalThis, "RTCPeerConnection", class {});
  try {
    await compare(
      `(async () => {
  const worker = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(body)}], { type: "text/javascript" })));
  const result = await new Promise((resolve) => {
    worker.onmessage = (event) => resolve(event.data);
    setTimeout(() => resolve("null"), 5000);
  });
  worker.terminate();
  return result;
})()`,
      softwareDecoding,
    );
  } finally {
    Reflect.deleteProperty(globalThis, "RTCPeerConnection");
  }
}, 30_000);

it("runs Media Source Extensions in a dedicated worker through a MediaSourceHandle as Chromium does", async () => {
  await compare(
    `(${fixture("page.js")})(${JSON.stringify(fixture("worker.js"))}, ${JSON.stringify(fixtures)})`,
  );
}, 30_000);
