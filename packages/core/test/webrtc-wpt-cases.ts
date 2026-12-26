import { appendFileSync } from "node:fs";
import process from "node:process";
import vm from "node:vm";
import { afterAll, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import { headlessAudio } from "#headless-audio";
import { canvasRun } from "#headless-canvas";
import { headlessWebRTC } from "#headless-gl";
import { subtle } from "#headless-subtle";
import { headlessTracks } from "#headless-tracks";
import { connectCanvas } from "#web/canvas-commands";
import { ConstructedDOMException, grantActivation } from "#web/events";
import { FileReader } from "#web/file-reader";
import { Blob, File } from "#web/form-data";
import * as mediastream from "#web/mediastream";
import * as capture from "#web/parts/capture";
import * as webaudio from "#web/parts/webaudio";
import * as webrtc from "#web/parts/webrtc";
import { backends } from "#web/subtle-backend";
import type { WptResult } from "./wasm-wpt.ts";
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
  WEBRTC_ORACLE_UNSTABLE,
  WEBRTC_SUBSET,
  webrtcBrowser,
  webrtcBundle,
  webrtcCases,
  webrtcPage,
} from "./webrtc-wpt.ts";
import { inPage } from "./wpt-page.ts";

installWindow();
backends.current = subtle;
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
    grantActivation();
    const [first, actual] = await Promise.all([
      reference(1),
      inPage(
        async () =>
          vm.runInThisContext(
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
    const differences = wptDifferences(
      actual,
      expected,
      WEBRTC_ORACLE_UNSTABLE,
    ).filter((line) => !isKnownDifference(line));
    if (report != null)
      appendFileSync(
        report,
        `${JSON.stringify({ name, total: expected.tests.length, differences })}\n`,
      );
    else expect(differences).toEqual([]);
  },
);
