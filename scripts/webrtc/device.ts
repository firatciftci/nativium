import type { ChildProcess } from "node:child_process";
import type { Page } from "playwright-core";
import { execFileSync, spawn } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { chromium } from "playwright-core";
import { phone, PHONE_ARGS } from "#oracle/phone";
import type { WptResult } from "../../packages/core/test/wasm-wpt.ts";
import { DEV_APP } from "../../packages/cli/src/hosts.ts";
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
import { adbPath, emulator } from "../adb.ts";

const serial =
  process.env.ANDROID_SERIAL == null
    ? undefined
    : emulator(process.env.ANDROID_SERIAL);
const device = process.env.SN_DEVICE;
if (device == null || (serial == null && process.env.SN_SIMULATOR_UDID == null))
  throw new Error(
    "run this under heavy.ts with --device so that SN_DEVICE and ANDROID_SERIAL or SN_SIMULATOR_UDID name the device",
  );
const platform = serial == null ? "ios" : "android";
const root = path.resolve(import.meta.dirname, "..", "..");
const CLI = path.join(root, "packages/cli/src/cli.ts");
const lab = path.join(root, "apps/lab");
const PORT = platform === "ios" ? 5390 : 5391;
const adb = adbPath();
const CHROME = "com.android.chrome";
const MEDIA = [
  "--use-fake-ui-for-media-stream",
  "--use-fake-device-for-media-stream",
];
const FLAGS = "/data/local/tmp/chrome-command-line";

function shell(...args: Array<string>): string {
  return execFileSync(adb, ["-s", serial ?? "", "shell", ...args], {
    encoding: "utf8",
  });
}

function drive(code: string, timeout = 0, command = "eval"): unknown {
  const output = execFileSync(
    process.execPath,
    [CLI, "drive", command, code, "--on", device ?? "", "--port", String(PORT)],
    { cwd: lab, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout },
  );
  return JSON.parse(output) as unknown;
}

function call(
  fn: (...args: Array<string>) => unknown,
  ...args: Array<string>
): unknown {
  return drive(
    `(${fn.toString()})(${args.map((arg) => JSON.stringify(arg)).join(", ")})`,
  );
}

async function server(): Promise<ChildProcess> {
  const child = spawn(
    process.execPath,
    [CLI, "dev", platform, "--on", device ?? "", "--port", String(PORT)],
    { cwd: lab, stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk: Uint8Array) => {
      output += String(chunk);
    });
  const deadline = Date.now() + 600_000;
  for (;;) {
    if (child.exitCode != null) throw new Error(`dev exited:\n${output}`);
    try {
      if (drive("typeof RTCPeerConnection") === "function") return child;
    } catch {}
    if (Date.now() > deadline)
      throw new Error(`the app didn't start:\n${output}`);
    await delay(2000);
  }
}

async function androidChrome(): Promise<{
  page: Page;
  close: () => Promise<void>;
}> {
  shell(
    `echo '_ --disable-fre --no-default-browser-check --no-first-run --disable-features=WebRtcHideLocalIpsWithMdns ${MEDIA.join(" ")}' > ${FLAGS}`,
  );
  shell("am", "set-debug-app", "--persistent", CHROME);
  const forward = execFileSync(
    adb,
    [
      "-s",
      serial ?? "",
      "forward",
      "tcp:0",
      "localabstract:chrome_devtools_remote",
    ],
    { encoding: "utf8" },
  ).trim();
  shell("am", "force-stop", CHROME);
  const url = `http://localhost:${PORT}/@vite/client?peer=${Date.now()}`;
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
            execFileSync(adb, [
              "-s",
              serial ?? "",
              "forward",
              "--remove",
              `tcp:${forward}`,
            ]);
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

execFileSync(
  process.execPath,
  [
    path.join(root, "scripts", `build-dev-${platform}.ts`),
    lab,
    "--device",
    device,
  ],
  { cwd: root, stdio: "inherit" },
);
const dev = await server();
const results: Array<[string, boolean]> = [];
const expected = { replies: ["ping:echo", [2, 4, 6]], state: "connected" };
try {
  const reference = await desktopChromium();
  let peer = reference;
  try {
    let matched = 0;
    const wpt = await webrtcBrowser(PHONE_ARGS);
    drive("__nativium.tracks.isFakeCapture = true");
    drive("", 0, "autoplay");
    drive("globalThis.__open = window.open; window.open = () => null");
    const files = [...WEBRTC_SUBSET, ...WEBRTC_ENCODED].filter((file) =>
      file.includes(process.env.SN_WPT_ONLY ?? ""),
    );
    for (const name of files) {
      const bundle = webrtcBundle(name, undefined, 50_000);
      const page = await webrtcPage(wpt, phone());
      const theirs = await page.evaluate<WptResult>(bundle);
      await page.close();
      let ours: WptResult = { status: "timeout", tests: [] };
      try {
        ours = drive(bundle, 90_000) as WptResult;
      } catch {}
      const differences = wptDifferences(ours, theirs).filter(
        (line) => !isKnownDifference(line),
      );
      if (differences.length === 0) matched += 1;
      else process.stdout.write(`${name}\n  ${differences.join("\n  ")}\n`);
    }
    await wpt.close();
    drive("__nativium.tracks.isFakeCapture = false");
    drive("window.open = globalThis.__open");
    if (platform === "android")
      for (const permission of ["CAMERA", "RECORD_AUDIO"])
        shell("pm", "grant", DEV_APP, `android.permission.${permission}`);
    const camera = call(
      captureCamera,
      platform === "android" ? "ask" : "query",
    ) as {
      kinds: Array<string>;
      state: string;
      size?: Array<number>;
      shades?: number;
      labels?: Array<string>;
    };
    process.stdout.write(`camera capture\n  ours ${JSON.stringify(camera)}\n`);
    const isCamera =
      platform === "android"
        ? camera.state === "granted" &&
          (camera.size?.[0] ?? 0) > 0 &&
          (camera.shades ?? 0) > 1 &&
          (camera.labels ?? []).every((label) => label !== "")
        : camera.state === "prompt";
    results.push(["camera capture", isCamera]);
    if (platform === "android") {
      const crop = call(cropCamera);
      process.stdout.write(`camera crop\n  ours ${JSON.stringify(crop)}\n`);
      results.push([
        "camera crop",
        isDeepStrictEqual(crop, {
          cropped: [300, 300, "crop-and-scale", 300, 300],
          applied: [200, 200, "crop-and-scale", 200, 200],
        }),
      ]);
    }
    if (platform === "android") peer = await androidChrome();
    results.push([`wpt ${matched}/${files.length}`, matched === files.length]);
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
      const ours = call(probe);
      const theirs = await reference.page.evaluate(probe);
      const isSame = JSON.stringify(ours) === JSON.stringify(theirs);
      if (!isSame)
        process.stdout.write(
          `${name}\n  ours ${JSON.stringify(ours)}\n  chromium ${JSON.stringify(theirs)}\n`,
        );
      results.push([name, isSame]);
    }
    const remote = await peer.page.evaluate(answer, call(offer) as string);
    const echoed = call(exchange, remote);
    const isEchoed = isDeepStrictEqual(echoed, expected);
    if (!isEchoed)
      process.stdout.write(
        `chromium peer\n  ours ${JSON.stringify(echoed)}\n  chromium ${JSON.stringify(await peer.page.evaluate(pairs))}\n`,
      );
    results.push(["chromium peer", isEchoed]);
    const sent = await peer.page.evaluate(sendVideo);
    await peer.page.evaluate(acceptVideo, call(receiveVideo, sent) as string);
    const played = call(playVideo);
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
    results.push(["video playback", isPlayed]);
    const captured = call(sendCanvas) as string;
    call(acceptCanvas, await peer.page.evaluate(receiveVideo, captured));
    const shown = await peer.page.evaluate(playVideo);
    call(stopCanvas);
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
    results.push(["canvas capture", isCaptured]);
  } finally {
    await reference.close();
    if (peer !== reference) await peer.close();
  }
} finally {
  dev.kill("SIGINT");
}
for (const [name, isPassing] of results)
  process.stdout.write(`${isPassing ? "pass" : "FAIL"} ${device} ${name}\n`);
process.exitCode = results.every(([, isPassing]) => isPassing) ? 0 : 1;
