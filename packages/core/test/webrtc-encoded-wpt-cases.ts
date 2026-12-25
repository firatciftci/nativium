import { appendFileSync } from "node:fs";
import process from "node:process";
import { afterAll, expect, inject, it } from "vitest";
import { headlessWebRTC } from "#headless-gl";
import { headlessTracks } from "#headless-tracks";
import { grantActivation } from "#web/events";
import * as mediastream from "#web/mediastream";
import * as capture from "#web/parts/capture";
import * as webrtc from "#web/parts/webrtc";
import { launch } from "@nativium/core/headless";
import type { WptResult } from "./wasm-wpt.ts";
import Counter from "./fixtures/Counter.ts";
import {
  completeReference,
  oursLimit,
  referenceLimit,
  wptIncomplete,
} from "./oracle-reference.ts";
import { shardOf } from "./shard.ts";
import { wptDifferences } from "./wasm-wpt.ts";
import {
  hasWebRTCWpt,
  isKnownDifference,
  WEBRTC_ENCODED,
  webrtcBrowser,
  webrtcBundle,
  webrtcCases,
  webrtcPage,
} from "./webrtc-wpt.ts";
import { inPage } from "./wpt-page.ts";

const evaluate = Reflect.get(globalThis, "eval") as (source: string) => unknown;
const WORKER_ONLY = new Set(["RTCRtpScriptTransformer", "RTCTransformEvent"]);
const report = process.env.SN_WPT_REPORT;
const isReady = hasWebRTCWpt() && headlessWebRTC() != null;
const only = process.env.SN_WPT_ONLY ?? "";
const isMine = shardOf(3);
const cases = isReady
  ? (report == null
      ? WEBRTC_ENCODED
      : webrtcCases().filter((name) =>
          name.startsWith("webrtc-encoded-transform/"),
        )
    ).filter((name, index) => isMine(index) && name.includes(only))
  : ["(no checkout; run pnpm webrtc:wpt)"];
const { args, context } = inject("phone");
const browser = await webrtcBrowser(args);

afterAll(async () => {
  await browser.close();
});

it.skipIf(!isReady).for(cases)(
  "wPT %s matches Chromium",
  { timeout: 150_000 },
  async (name) => {
    const reference = async (attempt: number): Promise<WptResult> => {
      const page = await webrtcPage(browser, context);
      try {
        return await page.evaluate<WptResult>(
          webrtcBundle(name, undefined, referenceLimit(attempt)),
        );
      } finally {
        await page.close();
      }
    };
    const inChromium = reference(1);
    const app = launch(Counter, { url: "https://localhost/" });
    Reflect.set(globalThis, "__nativium", {
      webrtc: headlessWebRTC,
      tracks: headlessTracks,
    });
    Reflect.set(globalThis, "__nativium", {
      webrtc: headlessWebRTC,
      tracks: headlessTracks,
    });
    grantActivation();
    app.permissions.set("camera", "granted");
    app.permissions.set("microphone", "granted");
    const parts = Object.entries({ ...webrtc, ...mediastream, ...capture });
    for (const [key, value] of parts)
      if (/^[A-Z]/.test(key) && !WORKER_ONLY.has(key))
        Reflect.set(globalThis, key, value);
    try {
      const [first, actual] = await Promise.all([
        inChromium,
        inPage(
          async () =>
            evaluate(
              webrtcBundle(name, undefined, oursLimit()),
            ) as Promise<WptResult>,
        ),
      ]);
      const expected =
        actual.status === "timeout"
          ? first
          : await completeReference(
              first,
              async () => reference(2),
              wptIncomplete,
            );
      const differences = wptDifferences(actual, expected).filter(
        (line) => !isKnownDifference(line),
      );
      if (report != null)
        appendFileSync(
          report,
          `${JSON.stringify({ name, total: expected.tests.length, differences })}\n`,
        );
      else expect(differences).toEqual([]);
    } finally {
      await app.destroy();
    }
  },
);

const TRANSFER = `(async () => {
  const echo = "onmessage = (event) => { const c = event.data; postMessage([String(c), c.label, c.readyState, c.id, c.ordered, c.protocol, c.negotiated, c.maxRetransmits, c.binaryType, c.bufferedAmount, typeof RTCPeerConnection, typeof RTCDataChannel, typeof RTCRtpScriptTransformer, typeof RTCTransformEvent, typeof RTCEncodedVideoFrame, typeof RTCEncodedAudioFrame, 'onrtctransform' in self]); };";
  const worker = new Worker(URL.createObjectURL(new Blob([echo], { type: "text/javascript" })));
  const reply = () => new Promise((resolve) => { worker.onmessage = (event) => resolve(event.data); });
  const send = (channel) => { try { worker.postMessage(channel, [channel]); return "ok"; } catch (error) { return error.name + ": " + error.message; } };
  const pc = new RTCPeerConnection();
  const out = {};
  const first = pc.createDataChannel("a", { negotiated: true, id: 3, ordered: false, maxRetransmits: 2, protocol: "p" });
  out.first = send(first);
  out.received = await reply();
  out.left = [first.readyState, first.label, first.id];
  const late = pc.createDataChannel("b");
  await new Promise((resolve) => setTimeout(resolve, 0));
  out.late = send(late);
  const sent = pc.createDataChannel("c");
  try { sent.send("x"); } catch (error) { out.sendError = error.name; }
  out.sent = send(sent);
  const micro = pc.createDataChannel("d");
  await Promise.resolve();
  out.micro = send(micro);
  out.microReceived = await reply();
  pc.close();
  worker.terminate();
  return JSON.stringify(out);
})()`;

if (isMine(0))
  it.skipIf(!isReady)(
    "transfers an RTCDataChannel to a dedicated worker as Chromium does",
    { timeout: 30_000 },
    async () => {
      const page = await webrtcPage(browser, context);
      const expected = await page.evaluate<string>(TRANSFER);
      await page.close();
      const app = launch(Counter, { url: "https://localhost/" });
      Reflect.set(globalThis, "__nativium", {
        webrtc: headlessWebRTC,
        tracks: headlessTracks,
      });
      for (const [key, value] of Object.entries(webrtc))
        if (/^[A-Z]/.test(key) && !WORKER_ONLY.has(key))
          Reflect.set(globalThis, key, value);
      try {
        expect(JSON.parse(String(await evaluate(TRANSFER)))).toEqual(
          JSON.parse(expected),
        );
      } finally {
        await app.destroy();
      }
    },
  );
