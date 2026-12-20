import type { Page } from "playwright-core";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { chromium } from "playwright-core";
import { devAppId } from "#cli/build";
import { phone, PHONE_ARGS } from "#oracle/phone";
import type { WptResult } from "../../packages/core/test/wasm-wpt.ts";
import type { Dev } from "../device.ts";
import {
  acceptCanvas,
  acceptVideo,
  answer,
  captureCamera,
  certificates,
  cropCamera,
  dtmf,
  exchange,
  loopback,
  offer,
  pairs,
  playVideo,
  receiveVideo,
  sendCanvas,
  sendVideo,
  stats,
  stopCanvas,
  stopVideo,
  transceivers,
  transports,
  validation,
} from "../../packages/core/test/fixtures/webrtc-probes.ts";
import { wptDifferences } from "../../packages/core/test/wasm-wpt.ts";
import {
  isKnownDifference,
  WEBRTC_ENCODED,
  WEBRTC_SUBSET,
  webrtcBrowser,
  webrtcBundle,
  webrtcPage,
} from "../../packages/core/test/webrtc-wpt.ts";
import { adb } from "../adb.ts";
import { startDev, suiteExit, target } from "../device.ts";
import { expectations } from "../expectations.ts";

const { platform, name: device, serial = "" } = target();
const root = path.resolve(import.meta.dirname, "..", "..");
const lab = path.join(root, "apps/lab");
const CHROME = "com.android.chrome";
const MEDIA = [
  "--use-fake-ui-for-media-stream",
  "--use-fake-device-for-media-stream",
];
const FLAGS = "/data/local/tmp/chrome-command-line";

function shell(...args: Array<string>): string {
  return adb(serial, ["shell", ...args]);
}

let dev: Dev | undefined;

async function drive(
  code: string,
  timeout = 0,
  op: "eval" | "autoplay" = "eval",
): Promise<unknown> {
  if (dev == null) throw new Error("the lab isn't running");
  const run = dev.drive(op, op === "eval" ? [code] : []);
  if (timeout === 0) return run;
  const timer = async (): Promise<never> => {
    await delay(timeout, undefined, { ref: false });
    throw new Error(`the drive took longer than ${timeout} ms`);
  };
  return Promise.race([run, timer()]);
}

async function call(
  fn: (...args: Array<string>) => unknown,
  ...args: Array<string>
): Promise<unknown> {
  return drive(
    `(${fn.toString()})(${args.map((arg) => JSON.stringify(arg)).join(", ")})`,
  );
}

async function androidChrome(): Promise<{
  page: Page;
  close: () => Promise<void>;
}> {
  shell(
    `echo '_ --disable-fre --no-default-browser-check --no-first-run --disable-features=WebRtcHideLocalIpsWithMdns ${MEDIA.join(" ")}' > ${FLAGS}`,
  );
  shell("am", "set-debug-app", "--persistent", CHROME);
  const forward = adb(serial, [
    "forward",
    "tcp:0",
    "localabstract:chrome_devtools_remote",
  ]).trim();
  shell("am", "force-stop", CHROME);
  const url = `${dev?.url ?? ""}@vite/client?peer=${Date.now()}`;
  shell(
    "am",
    "start",
    "-a",
    "android.intent.action.VIEW",
    "-d",
    `'${url}'`,
    CHROME,
  );
  const deadline = Date.now() + 90_000;
  for (;;) {
    try {
      const browser = await chromium.connectOverCDP(
        `http://127.0.0.1:${forward}`,
      );
      const page = browser
        .contexts()
        .flatMap((context) => context.pages())
        .find((each) => each.url() === url);
      if (page != null)
        return {
          page,
          close: async () => {
            await browser.close();
            shell("am", "force-stop", CHROME);
            shell("am", "clear-debug-app");
            shell("rm", "-f", FLAGS);
            adb(serial, ["forward", "--remove", `tcp:${forward}`]);
          },
        };
      await browser.close();
    } catch (error) {
      if (Date.now() > deadline) throw error;
    }
    await delay(1000);
  }
}

async function desktopChromium(): Promise<{
  page: Page;
  close: () => Promise<void>;
}> {
  const browser = await chromium.launch({
    args: ["--disable-features=WebRtcHideLocalIpsWithMdns", ...MEDIA],
  });
  const context = await browser.newContext({
    permissions: ["camera", "microphone"],
  });
  const page = await context.newPage();
  await page.route("http://localhost/peer", async (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  await page.goto("http://localhost/peer");
  return { page, close: async () => browser.close() };
}

dev = await startDev(lab, {
  launch: [platform],
  on: device,
  ready: 'typeof RTCPeerConnection === "function"',
  timeout: 600_000,
});
const verdicts: Array<[string, boolean]> = [];
const checks: Array<[string, boolean]> = [];
const expected = { replies: ["ping:echo", [2, 4, 6]], state: "connected" };
const isControl = process.env.NATIVIUM_DEVICE_CONTROL === "webrtc";
const units = process.argv.slice(2);
const isUnit = (unit: string): boolean =>
  units.length === 0 || units.includes(unit);
const known = expectations("webrtc", platform);
let stopped = "";
try {
  const reference = await desktopChromium();
  let peer = reference;
  try {
    let matched = 0;
    const wpt = await webrtcBrowser(PHONE_ARGS);
    await drive("__nativium.tracks.isFakeCapture = true");
    await drive("", 0, "autoplay");
    await drive("globalThis.__open = window.open; window.open = () => null");
    const files = [...WEBRTC_SUBSET, ...WEBRTC_ENCODED].filter(
      (file, index) =>
        !isControl &&
        isUnit(`wpt-${(index % 2) + 1}`) &&
        file.includes(process.env.SN_WPT_ONLY ?? ""),
    );
    const stop = Date.now() + 12 * 60_000;
    for (const [index, name] of files.entries()) {
      if (Date.now() > stop) {
        process.stdout.write(
          `wpt stopped after 12 minutes with ${files.length - index} files not run, from ${name}\n`,
        );
        break;
      }
      const bundle = webrtcBundle(name, undefined, 50_000);
      const reference = async (): Promise<WptResult> => {
        const page = await webrtcPage(wpt, phone());
        try {
          return await page.evaluate<WptResult>(bundle);
        } finally {
          await page.close();
        }
      };
      const device = async (): Promise<WptResult> => {
        try {
          return (await drive(bundle, 90_000)) as WptResult;
        } catch {
          return { status: "timeout", tests: [] };
        }
      };
      const [theirs, ours] = await Promise.all([reference(), device()]);
      const differences = wptDifferences(ours, theirs).filter(
        (line) => !isKnownDifference(line),
      );
      const counted = known.judge(name, differences);
      if (counted.length === 0) matched += 1;
      const shown = [
        ...differences,
        ...counted.filter((line) => !differences.includes(line)),
      ];
      if (shown.length > 0)
        process.stdout.write(`${name}\n  ${shown.join("\n  ")}\n`);
    }
    await wpt.close();
    if (files.length > 0)
      verdicts.push([
        `wpt ${matched}/${files.length}`,
        matched === files.length,
      ]);
    await drive("__nativium.tracks.isFakeCapture = false");
    await drive("window.open = globalThis.__open");
    if (isUnit("calls"))
      try {
        if (platform === "android")
          for (const permission of ["CAMERA", "RECORD_AUDIO"])
            shell(
              "pm",
              "grant",
              devAppId(lab, platform),
              `android.permission.${permission}`,
            );
        const camera = (await call(
          captureCamera,
          platform === "android" ? "ask" : "query",
        )) as {
          kinds: Array<string>;
          state: string;
          size?: Array<number>;
          shades?: number;
          labels?: Array<string>;
        };
        process.stdout.write(
          `camera capture\n  ours ${JSON.stringify(camera)}\n`,
        );
        const isCamera =
          platform === "android"
            ? camera.state === "granted" &&
              (camera.size?.[0] ?? 0) > 0 &&
              (camera.shades ?? 0) > 1 &&
              (camera.labels ?? []).every((label) => label !== "")
            : camera.state === "prompt";
        checks.push(["camera capture", isCamera]);
        if (platform === "android") {
          const crop = await call(cropCamera);
          process.stdout.write(`camera crop\n  ours ${JSON.stringify(crop)}\n`);
          checks.push([
            "camera crop",
            isDeepStrictEqual(crop, {
              cropped: [300, 300, "crop-and-scale", 300, 300],
              applied: [200, 200, "crop-and-scale", 200, 200],
            }),
          ]);
        }
        if (platform === "android") peer = await androidChrome();
        const browsers = new Set([reference, peer]);
        for (const { page } of browsers)
          await page.evaluate(async () => {
            await navigator.mediaDevices.getUserMedia({ video: true });
          });
        for (const [name, probe] of [
          ["loopback", loopback],
          ["validation", validation],
          ["transceivers", transceivers],
          ["stats", stats],
          ["dtmf", dtmf],
          ["certificates", certificates],
          ["transports", transports],
        ] as Array<[string, () => Promise<unknown>]>) {
          const ours = await call(probe);
          const theirs = await reference.page.evaluate(probe);
          const isSame = JSON.stringify(ours) === JSON.stringify(theirs);
          if (!isSame)
            process.stdout.write(
              `${name}\n  ours ${JSON.stringify(ours)}\n  chromium ${JSON.stringify(theirs)}\n`,
            );
          checks.push([name, isSame]);
        }
        if (isControl)
          await drive(
            'const send = RTCDataChannel.prototype.send; RTCDataChannel.prototype.send = function (data) { return send.call(this, typeof data === "string" ? data + ":planted" : data); }',
          );
        const remote = await peer.page.evaluate(
          answer,
          (await call(offer)) as string,
        );
        const echoed = await call(exchange, remote);
        const isEchoed = isDeepStrictEqual(echoed, expected);
        if (isControl && !isEchoed)
          process.stdout.write(
            `control detected: the data channel's messages changed on the way: ${JSON.stringify(echoed)}\n`,
          );
        if (!isEchoed)
          process.stdout.write(
            `chromium peer\n  ours ${JSON.stringify(echoed)}\n  chromium ${JSON.stringify(await peer.page.evaluate(pairs))}\n`,
          );
        checks.push(["chromium peer", isEchoed]);
        const sent = await peer.page.evaluate(sendVideo);
        await peer.page.evaluate(
          acceptVideo,
          (await call(receiveVideo, sent)) as string,
        );
        const played = await call(playVideo);
        await peer.page.evaluate(stopVideo);
        const isPlayed = isDeepStrictEqual(played, {
          events: ["loadedmetadata", "playing"],
          size: [80, 60],
          state: [4, false, null],
          isRed: true,
          isBlue: false,
        });
        if (!isPlayed)
          process.stdout.write(
            `video playback\n  ours ${JSON.stringify(played)}\n`,
          );
        checks.push(["video playback", isPlayed]);
        const captured = (await call(sendCanvas)) as string;
        await call(
          acceptCanvas,
          await peer.page.evaluate(receiveVideo, captured),
        );
        const shown = await peer.page.evaluate(playVideo);
        await call(stopCanvas);
        const isCaptured = isDeepStrictEqual(shown, {
          events: ["loadedmetadata", "playing"],
          size: [80, 60],
          state: [4, false, Infinity],
          isRed: false,
          isBlue: true,
        });
        if (!isCaptured)
          process.stdout.write(
            `canvas capture\n  chromium ${JSON.stringify(shown)}\n`,
          );
        checks.push(["canvas capture", isCaptured]);
      } catch (error) {
        stopped = error instanceof Error ? error.message : String(error);
      }
  } finally {
    await reference.close();
    if (peer !== reference) await peer.close();
  }
} finally {
  await dev.close();
}
if (isUnit("calls")) {
  const lines = [
    ...checks
      .filter(([, isPassing]) => !isPassing)
      .map(([name]) => `${name} differs`),
    ...(stopped === "" ? [] : [`stopped: ${stopped}`]),
  ];
  const counted = known.judge("calls", lines);
  for (const line of counted)
    if (!lines.includes(line)) process.stdout.write(`calls: ${line}\n`);
  if (stopped !== "") process.stdout.write(`calls stopped: ${stopped}\n`);
  verdicts.push(["calls", counted.length === 0]);
}
for (const line of known.noted) process.stdout.write(`${line}\n`);
for (const [name, isPassing] of checks)
  process.stdout.write(
    `calls check ${name}: ${isPassing ? "matches" : "differs"}\n`,
  );
for (const [name, isPassing] of verdicts)
  process.stdout.write(`${isPassing ? "pass" : "FAIL"} ${device} ${name}\n`);
process.exitCode = suiteExit(verdicts);
