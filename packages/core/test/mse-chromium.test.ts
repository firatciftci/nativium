import { chromium } from "playwright-core";
import { afterAll, describe, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import { installObjectURLs } from "#web/blob-url";
import { allowAutoplay, ConstructedDOMException } from "#web/events";
import { exposeInterfaces } from "#web/idl";
import { msePlayback, mseSurface, mseTypes } from "./fixtures/mse-probes.ts";
import { splitFragments } from "./fixtures/mse-split.ts";

installWindow();
installObjectURLs(URL);
Reflect.set(globalThis, "DOMException", ConstructedDOMException);
exposeInterfaces();
allowAutoplay(true);

const NOT_YET = new Set(["canConstructInDedicatedWorker"]);

function known(log: Array<unknown>): Array<unknown> {
  return log.filter(
    (line) => !(Array.isArray(line) && NOT_YET.has(String(line[0]))),
  );
}

const fixtures = {
  video: splitFragments(new URL("fixtures/mse/video.mp4", import.meta.url)),
  audio: splitFragments(new URL("fixtures/mse/audio.mp4", import.meta.url)),
};

const { args, context: PHONE } = inject("phone");
const server = await chromium.launchServer({
  args: [...args, "--autoplay-policy=no-user-gesture-required"],
});
const browser = await chromium.connect(server.wsEndpoint());
const context = await browser.newContext(PHONE);
const page = await context.newPage();
await page.route("http://localhost/mse", async (route) =>
  route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
);
await page.goto("http://localhost/mse");

afterAll(async () => {
  await server.close();
});

describe("media Source Extensions against Chromium", () => {
  it("answers isTypeSupported as Chromium does for H.264 and AAC", async () => {
    expect(mseTypes()).toEqual(await page.evaluate(mseTypes));
  });

  it("validates arguments and state as Chromium does", async () => {
    expect(known(await mseSurface())).toEqual(
      known(await page.evaluate(mseSurface)),
    );
  });

  it("buffers fragmented MP4 and fires events as Chromium does", async () => {
    expect(await msePlayback(fixtures)).toEqual(
      await page.evaluate(msePlayback, fixtures),
    );
  });
});
