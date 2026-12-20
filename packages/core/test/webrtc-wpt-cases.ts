import { appendFileSync } from "node:fs";
import process from "node:process";
import vm from "node:vm";
import { afterAll, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import { headlessAudio } from "#headless-audio";
import { canvasRun } from "#headless-canvas";
import { headlessWebRTC } from "#headless-gl";
import { headlessTracks } from "#headless-tracks";
import { connectCanvas } from "#web/canvas-commands";
import { ConstructedDOMException, grantActivation } from "#web/events";
import { FileReader } from "#web/file-reader";
import { Blob, File } from "#web/form-data";
import * as mediastream from "#web/mediastream";
import * as capture from "#web/parts/capture";
import * as webaudio from "#web/parts/webaudio";
import * as webrtc from "#web/parts/webrtc";
import type { WptResult } from "./wasm-wpt.ts";
import { shardOf } from "./shard.ts";
import { wptDifferences } from "./wasm-wpt.ts";
import {
  hasWebRTCWpt,
  isKnownDifference,
  isOracleUnstable,
  isOracleUnstableDifference,
  WEBRTC_SUBSET,
  webrtcBrowser,
  webrtcBundle,
  webrtcCases,
  webrtcPage,
} from "./webrtc-wpt.ts";
import { inPage } from "./wpt-page.ts";

installWindow();
Reflect.set(globalThis, "__nativium", {
  webrtc: headlessWebRTC,
  tracks: headlessTracks,
  audio: headlessAudio,
});
connectCanvas(canvasRun);
const globals = Object.entries({
  DOMException: ConstructedDOMException,
  Blob,
  File,
  FileReader,
  ...webrtc,
  ...mediastream,
  ...capture,
  ...webaudio,
});
for (const [name, value] of globals)
  if (/^[A-Z]/.test(name)) Reflect.set(globalThis, name, value);

const report = process.env.SN_WPT_REPORT;
const isReady = hasWebRTCWpt() && headlessWebRTC() != null;
const only = process.env.SN_WPT_ONLY ?? "";
const isMine = shardOf(6);
const cases = isReady
  ? (report == null ? WEBRTC_SUBSET : webrtcCases()).filter(
      (name, index) => isMine(index) && name.includes(only),
    )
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
    const bundle = webrtcBundle(name);
    const page = await webrtcPage(browser, context);
    const inChromium = page.evaluate<WptResult>(bundle);
    grantActivation();
    let results: [WptResult, WptResult];
    try {
      results = await Promise.all([
        inChromium,
        inPage(async () => vm.runInThisContext(bundle) as Promise<WptResult>),
      ]);
    } finally {
      await page.close();
    }
    const [expected, actual] = results;
    const differences = [
      ...wptDifferences(actual, expected).filter(
        (line) => !isKnownDifference(line) && !isOracleUnstableDifference(line),
      ),
      ...[
        ...new Set([...expected.tests, ...actual.tests].map(([test]) => test)),
      ]
        .filter(
          (test) =>
            isOracleUnstable(test) &&
            actual.tests.find(([mine]) => mine === test)?.[1] !== 0,
        )
        .map((test) => {
          const mine = actual.tests.find(([name]) => name === test);
          const detail =
            mine == null ? "missing" : (mine[2] ?? `status ${mine[1]}`);
          return `${test}: the engine must pass, and only Chromium's result is oracle-unstable (${detail})`;
        }),
    ];
    if (report != null)
      appendFileSync(
        report,
        `${JSON.stringify({ name, total: expected.tests.length, differences })}\n`,
      );
    else expect(differences).toEqual([]);
  },
);
