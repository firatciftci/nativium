import type { AddressInfo } from "node:net";
import { appendFileSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import process from "node:process";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import * as mediastream from "#web/mediastream";
import * as webaudio from "#web/parts/webaudio";
import { launch } from "@nativium/core/headless";
import type { WptResult } from "./wasm-wpt.ts";
import Counter from "./fixtures/Counter.ts";
import { wptDifferences } from "./wasm-wpt.ts";
import {
  hasWebAudioWpt,
  WEBAUDIO_ORACLE_UNSTABLE,
  WEBAUDIO_SUBSET,
  WEBAUDIO_WPT_ROOT,
  webaudioCases,
} from "./webaudio-wpt.ts";
import { webrtcBundle } from "./webrtc-wpt.ts";
import { inPage } from "./wpt-page.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".wav": "audio/wav",
  ".json": "application/json",
};

const server = createServer((request, response) => {
  const requested = new URL(request.url ?? "/", "http://localhost");
  if (requested.search === "?blank") {
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<!doctype html><html><body></body></html>");
    return;
  }
  const { pathname } = requested;
  const file = path.join(WEBAUDIO_WPT_ROOT, decodeURIComponent(pathname));
  try {
    const body = readFileSync(file);
    response.writeHead(200, {
      "content-type": TYPES[path.extname(file)] ?? "application/octet-stream",
    });
    response.end(body);
  } catch {
    response.writeHead(404);
    response.end();
  }
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const report = process.env.SN_WPT_REPORT;
const isReady = hasWebAudioWpt();
const only = process.env.SN_WPT_ONLY ?? "";
const cases = isReady
  ? (report == null ? WEBAUDIO_SUBSET : webaudioCases()).filter((name) =>
      name.includes(only),
    )
  : ["(no checkout; run pnpm webaudio:wpt)"];
const { args, context } = inject("phone");
const browser = await chromium.launch({
  args: [...args, "--autoplay-policy=no-user-gesture-required"],
});
const evaluate = Reflect.get(globalThis, "eval") as (source: string) => unknown;

afterAll(async () => {
  await browser.close();
  server.close();
});

it.skipIf(!isReady).for(cases)(
  "wPT %s matches Chromium",
  { timeout: 150_000 },
  async (name) => {
    const bundle = webrtcBundle(name, WEBAUDIO_WPT_ROOT);
    const url = `${origin}/${name}`;
    const page = await browser.newPage(context);
    await page.goto(`${url}?blank`);
    const expected = await page.evaluate<WptResult>(bundle);
    await page.close();
    const app = launch(Counter, { url });
    const globals = Object.entries({ ...mediastream, ...webaudio });
    for (const [key, value] of globals)
      if (/^[A-Z]/u.test(key)) Reflect.set(globalThis, key, value);
    let actual: WptResult;
    try {
      actual = await inPage(async () => evaluate(bundle) as Promise<WptResult>);
    } finally {
      await app.destroy();
    }
    const differences = wptDifferences(
      actual,
      expected,
      WEBAUDIO_ORACLE_UNSTABLE,
    );
    if (report != null)
      appendFileSync(
        report,
        `${JSON.stringify({ name, total: expected.tests.length, differences })}\n`,
      );
    else expect(differences).toEqual([]);
  },
);
