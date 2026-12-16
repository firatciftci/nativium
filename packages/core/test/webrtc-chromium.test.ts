import { chromium } from "playwright-core";
import { afterAll, describe, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import { headlessWebRTC } from "#headless-gl";
import * as webrtc from "#web/parts/webrtc";
import {
  answer,
  certificates,
  exchange,
  loopback,
  offer,
  validation,
} from "./fixtures/webrtc-probes.ts";

installWindow();
Reflect.set(globalThis, "__nativium", { webrtc: headlessWebRTC });
for (const [name, value] of Object.entries(webrtc))
  Reflect.set(globalThis, name, value);

const { args, context: PHONE } = inject("phone");
const server = await chromium.launchServer({
  args: [...args, "--disable-features=WebRtcHideLocalIpsWithMdns"],
});
const browser = await chromium.connect(server.wsEndpoint());
const page = await browser.newPage(PHONE);
await page.goto("about:blank");

afterAll(async () => {
  await server.close();
});

const isAvailable = headlessWebRTC() != null;

describe.runIf(isAvailable)("webRTC against Chromium", () => {
  it("connects two peers over a data channel as Chromium does", async () => {
    const expected = await page.evaluate(loopback);
    expect(await loopback()).toEqual(expected);
  }, 30_000);

  it("validates arguments with Chromium's errors", async () => {
    const expected = await page.evaluate(validation);
    expect(await validation()).toEqual(expected);
  }, 30_000);

  it("generates and uses certificates as Chromium does", async () => {
    const expected = await page.evaluate(certificates);
    expect(await certificates()).toEqual(expected);
  }, 30_000);

  it("talks to a Chromium peer", async () => {
    const remote = await page.evaluate(answer, await offer());
    expect(await exchange(remote)).toEqual({
      replies: ["ping:echo", [2, 4, 6]],
      state: "connected",
    });
  }, 30_000);
});
