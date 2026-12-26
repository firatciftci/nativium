import vm from "node:vm";
import { afterAll, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import { headlessWebRTC } from "#headless-gl";
import { subtle } from "#headless-subtle";
import { headlessTracks } from "#headless-tracks";
import { ConstructedDOMException } from "#web/events";
import * as mediastream from "#web/mediastream";
import * as capture from "#web/parts/capture";
import * as webrtc from "#web/parts/webrtc";
import { backends } from "#web/subtle-backend";
import { webrtcBrowser, webrtcPage } from "./webrtc-wpt.ts";

installWindow();
backends.current = subtle;
Reflect.set(globalThis, "__nativium", {
  webrtc: headlessWebRTC,
  tracks: headlessTracks,
});
const globals = Object.entries({
  DOMException: ConstructedDOMException,
  ...webrtc,
  ...mediastream,
  ...capture,
});
for (const [name, value] of globals)
  if (/^[A-Z]/.test(name)) Reflect.set(globalThis, name, value);

const { args, context } = inject("phone");
const browser = await webrtcBrowser(args);

afterAll(async () => {
  await browser.close();
});

const SCRIPT = `(async () => {
  const hosts = async () => {
    const pc1 = new RTCPeerConnection();
    const found = new Set();
    const done = new Promise((resolve) => {
      pc1.onicecandidate = (event) => {
        if (event.candidate == null) resolve();
        else if (event.candidate.type === "host") found.add(event.candidate.address);
      };
    });
    pc1.createDataChannel("");
    await pc1.setLocalDescription();
    await done;
    pc1.close();
    return found.size;
  };
  const before = await hosts();
  const stream = await navigator.mediaDevices.getUserMedia({ video: true });
  for (const track of stream.getTracks()) track.stop();
  return [before, await hosts()];
})()`;

it.skipIf(headlessWebRTC() == null)(
  "gathers on the default route only until the page has camera or microphone access, as Chromium does",
  { timeout: 60_000 },
  async () => {
    const page = await webrtcPage(browser, context);
    let expected: [number, number];
    try {
      expected = await page.evaluate<[number, number]>(SCRIPT);
    } finally {
      await page.close();
    }
    const actual = await (vm.runInThisContext(SCRIPT) as Promise<
      [number, number]
    >);
    expect(actual).toEqual(expected);
  },
);
