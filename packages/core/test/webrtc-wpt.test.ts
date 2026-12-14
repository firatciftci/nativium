import { appendFileSync } from "node:fs";
import process from "node:process";
import vm from "node:vm";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import { canvasRun } from "#headless-canvas";
import { headlessWebRTC } from "#headless-gl";
import { headlessTracks } from "#headless-tracks";
import { connectCanvas } from "#web/canvas-commands";
import { DOMException } from "#web/events";
import * as mediastream from "#web/parts/mediastream";
import * as webrtc from "#web/parts/webrtc";
import type { WptResult } from "./wasm-wpt.ts";
import { wptDifferences } from "./wasm-wpt.ts";
import {
  hasWebRTCWpt,
  WEBRTC_SUBSET,
  webrtcBundle,
  webrtcCases,
} from "./webrtc-wpt.ts";

installWindow();
Reflect.set(globalThis, "__nativium", {
  webrtc: headlessWebRTC,
  tracks: headlessTracks,
});
connectCanvas(canvasRun);
Reflect.set(globalThis, "DOMException", DOMException);
const globals = Object.entries({ ...webrtc, ...mediastream });
for (const [name, value] of globals)
  if (/^[A-Z]/.test(name)) Reflect.set(globalThis, name, value);

const report = process.env.SN_WPT_REPORT;
const isReady = hasWebRTCWpt() && headlessWebRTC() != null;
const only = process.env.SN_WPT_ONLY ?? "";
const cases = isReady
  ? (report == null ? WEBRTC_SUBSET : webrtcCases()).filter((name) =>
      name.includes(only),
    )
  : ["(no checkout; run pnpm webrtc:wpt)"];
const { args, context: PHONE } = inject("phone");
const server = await chromium.launchServer({
  args: [...args, "--disable-features=WebRtcHideLocalIpsWithMdns"],
});
const browser = await chromium.connect(server.wsEndpoint());
const page = await browser.newPage(PHONE);
await page.route("https://localhost/", async (route) =>
  route.fulfill({
    body: "<!doctype html><html><body></body></html>",
    contentType: "text/html",
  }),
);
await page.goto("https://localhost/");

afterAll(async () => {
  await server.kill();
});

it.skipIf(!isReady).for(cases)(
  "wPT %s matches Chromium",
  { timeout: 60_000 },
  async (name) => {
    const bundle = webrtcBundle(name);
    const expected = await page.evaluate<WptResult>(bundle);
    const actual = (await vm.runInThisContext(bundle)) as WptResult;
    const differences = wptDifferences(actual, expected);
    if (report != null)
      appendFileSync(
        report,
        `${JSON.stringify({ name, total: expected.tests.length, differences })}\n`,
      );
    else expect(differences).toEqual([]);
  },
);
