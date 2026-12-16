import { chromium } from "playwright-core";
import { afterAll, describe, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import { ConstructedDOMException } from "#web/events";
import { exposeInterfaces } from "#web/idl";
import { capabilityAnswers } from "./fixtures/media-capabilities-probes.ts";

installWindow();
Reflect.set(globalThis, "DOMException", ConstructedDOMException);
exposeInterfaces();

const NOT_YET = new Set(["source webm", "source mp3", "key system"]);
const HARDWARE_ONLY = new Set(["source hevc"]);

function known(log: Array<unknown>): Array<unknown> {
  return log.filter(
    (line) =>
      !(
        Array.isArray(line) &&
        (NOT_YET.has(String(line[0])) || HARDWARE_ONLY.has(String(line[0])))
      ),
  );
}

const { args, context: PHONE } = inject("phone");
const server = await chromium.launchServer({ args });
const browser = await chromium.connect(server.wsEndpoint());
const context = await browser.newContext(PHONE);
const page = await context.newPage();
await page.route("http://localhost/capabilities", async (route) =>
  route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
);
await page.goto("http://localhost/capabilities");

afterAll(async () => {
  await server.close();
});

describe("media Capabilities against Chromium", () => {
  it("answers decodingInfo and encodingInfo as Chromium does", async () => {
    Reflect.set(globalThis, "RTCPeerConnection", class {});
    try {
      expect(known(await capabilityAnswers())).toEqual(
        known(await page.evaluate(capabilityAnswers)),
      );
    } finally {
      Reflect.deleteProperty(globalThis, "RTCPeerConnection");
    }
  });

  it("reports WebRTC codecs as unsupported when the build doesn't link WebRTC", async () => {
    const info = await navigator.mediaCapabilities.decodingInfo({
      type: "webrtc",
      audio: { contentType: "audio/opus" },
    });
    expect(info.supported).toBe(false);
  });
});
