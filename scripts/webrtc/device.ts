import type { Page } from "playwright-core";
import { execFileSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { chromium } from "playwright-core";
import { devAppId } from "#cli/build";
import { OP } from "#core/web/parts/webrtc/wire";
import { phone, PHONE_ARGS } from "#oracle/phone";
import type { WptResult } from "../../packages/core/test/wasm-wpt.ts";
import type { Dev } from "../device.ts";
import type { Camera, Check } from "./calls.ts";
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
  recordCamera,
  recordCanvas,
  sendCanvas,
  sendVideo,
  stats,
  stopCanvas,
  stopVideo,
  transceivers,
  transports,
  turnCamera,
  validation,
} from "../../packages/core/test/fixtures/webrtc-probes.ts";
import { wptDifferences } from "../../packages/core/test/wasm-wpt.ts";
import {
  isKnownDifference,
  WEBRTC_ENCODED,
  WEBRTC_ORACLE_UNSTABLE,
  WEBRTC_SUBSET,
  webrtcBrowser,
  webrtcBundle,
  webrtcPage,
} from "../../packages/core/test/webrtc-wpt.ts";
import { adb } from "../adb.ts";
import { isHangCounted, plantsMissed } from "../device-plants.ts";
import { ranUnits, startDev, suiteExit, target } from "../device.ts";
import { expectations } from "../expectations.ts";
import { InfraError } from "../infra.ts";
import {
  bundlesOf,
  check,
  countedChange,
  driveError,
  DriveTimeout,
  isOpenCamera,
  isPlantSeen,
  unlessGone,
  verdict,
} from "./calls.ts";

const { platform, name: device, serial = "" } = target();
const isEmulator = platform === "android" && serial.startsWith("emulator-");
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

const LOCAL_NETWORK_SDK = 37;

function sdk(): number {
  return Number(shell("getprop", "ro.build.version.sdk").trim());
}

const RECORDED: Array<[number, number]> = [
  [640, 480],
  [480, 640],
  [360, 640],
  [720, 1280],
  [300, 200],
  [321, 241],
];
const CALL_LIMIT = 60_000;
const PROBES: Array<[string, () => Promise<unknown>]> = [
  ["loopback", loopback],
  ["validation", validation],
  ["transceivers", transceivers],
  ["stats", stats],
  ["dtmf", dtmf],
  ["certificates", certificates],
  ["transports", transports],
];
let dev: Dev | undefined;

async function drive(
  code: string,
  timeout = 0,
  op: "eval" | "autoplay" = "eval",
): Promise<unknown> {
  if (dev == null) throw new Error("the lab isn't running");
  const run = dev.drive(op, op === "eval" ? [code] : []);
  const timer = async (): Promise<never> => {
    await delay(timeout, undefined, { ref: false });
    throw new DriveTimeout(`the drive took longer than ${timeout} ms`);
  };
  try {
    return await (timeout === 0 ? run : Promise.race([run, timer()]));
  } catch (error) {
    throw driveError(error);
  }
}

async function call(
  fn: (...args: Array<string>) => unknown,
  ...args: Array<string>
): Promise<unknown> {
  return drive(
    `(${fn.toString()})(${args.map((arg) => JSON.stringify(arg)).join(", ")})`,
    CALL_LIMIT,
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
if (platform === "android" && sdk() >= LOCAL_NETWORK_SDK)
  shell(
    "pm",
    "grant",
    devAppId(lab, platform),
    "android.permission.ACCESS_LOCAL_NETWORK",
  );
const verdicts: Array<[string, boolean]> = [];
const checks: Array<Check> = [];
const expected = { replies: ["ping:echo", [2, 4, 6]], state: "connected" };
const isControl = process.env.NATIVIUM_DEVICE_CONTROL === "webrtc";
const units = process.argv.slice(2);
const isUnit = (unit: string): boolean =>
  units.length === 0 || units.includes(unit);
const due: Array<string> = isControl
  ? []
  : ["reload", "calls"].filter((unit) => isUnit(unit));
const judged: Array<string> = [];
const known = expectations("webrtc", platform);
const isCounting = process.env.SN_WPT_RESOURCES === "1" && platform === "ios";

function appPid(): string {
  const listed = execFileSync(
    "xcrun",
    [
      "simctl",
      "spawn",
      process.env.SN_SIMULATOR_UDID ?? "",
      "launchctl",
      "list",
    ],
    { encoding: "utf8" },
  );
  return (
    listed
      .split("\n")
      .find((line) => line.includes(`UIKitApplication:${devAppId(lab, "ios")}`))
      ?.split("\t", 1)[0] ?? ""
  );
}

type Thread = { name: string; frames: Array<string> };

function sampleThreads(): Array<Thread> {
  const sampled = execFileSync("sample", [appPid(), "1"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  const threads: Array<Thread> = [];
  for (const line of sampled.split("\n")) {
    const header = /^ {4}\d+ Thread_\d+/.exec(line);
    if (header != null) {
      const name = line.slice(header[0].length).replace(/^:/, "").trim();
      threads.push({ name: name === "" ? "unnamed" : name, frames: [] });
      continue;
    }
    const frame = /^ {4}[+!:| ]*\d+ (\S.*?) {2}\(in ([^)]+)\)/.exec(line);
    const current = threads.at(-1);
    if (frame != null && current != null && current.frames.length < 7)
      current.frames.push(`${frame[1] ?? ""} (${frame[2] ?? ""})`);
  }
  return threads;
}

function census(label: string): string {
  const threads = sampleThreads();
  const groups = new Map<string, number>();
  for (const { name, frames } of threads) {
    const signature = `${name} | ${frames.slice(1).join(" > ")}`;
    groups.set(signature, (groups.get(signature) ?? 0) + 1);
  }
  const lines = [...groups].map(
    ([signature, count]) => `  ${count} x ${signature}`,
  );
  return `thread census ${label}: ${threads.length} threads\n${lines.join("\n")}\n`;
}

function count(program: string, args: Array<string>): number {
  return (
    execFileSync(program, args, { encoding: "utf8" }).trim().split("\n")
      .length - 1
  );
}

type Live = Record<"tracks" | "audio" | "recorders" | "peers", number>;

const LIVE = `(() => {
  const native = globalThis.__nativium;
  const webrtc = native.webrtc?.();
  return {
    tracks: native.tracks?.live() ?? 0,
    audio: native.audio?.()?.live() ?? 0,
    recorders: native.recorder?.()?.live() ?? 0,
    peers: webrtc == null ? 0 : webrtc.webrtcCall(${OP.livePeers}, new ArrayBuffer(8), new ArrayBuffer(8), null, 0, 0),
  };
})()`;

async function live(): Promise<Live> {
  return (await drive(LIVE, 30_000)) as Live;
}

async function resources(): Promise<string> {
  const pid = appPid();
  return `threads ${count("ps", ["-M", "-p", pid])}, sockets ${count("lsof", ["-a", "-p", pid, "-i"])}, open files ${count("lsof", ["-p", pid])}, native ${JSON.stringify(await live())}`;
}
const MEDIA_THREADS: Record<string, (thread: Thread) => boolean> = {
  capture: ({ frames }) =>
    frames.some((frame) => frame.includes("sn_fake_capture")),
  "audio units": ({ name }) => name.startsWith("AURemoteIO"),
  audio: ({ frames }) =>
    frames.some((frame) => frame.includes("(NativiumAudio)")),
  webrtc: ({ name, frames }) =>
    name.startsWith("nativium-webrtc") ||
    frames.some((frame) => frame.includes("(NativiumWebRTC)")),
};

function mediaThreads(): Record<string, number> {
  const threads = sampleThreads();
  return Object.fromEntries(
    Object.entries(MEDIA_THREADS).map(([kind, matches]) => [
      kind,
      threads.filter((thread) => matches(thread)).length,
    ]),
  );
}

const START_MEDIA = `(async () => {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
  const context = new AudioContext();
  const oscillator = context.createOscillator();
  oscillator.connect(context.destination);
  oscillator.start();
  const peer = new RTCPeerConnection();
  for (const track of stream.getTracks()) peer.addTrack(track, stream);
  await peer.setLocalDescription();
  globalThis.__started = { stream, context, peer };
  return "started";
})()`;

const FAKE_MEDIA =
  "__nativium.tracks.isFakeCapture = true; window.open = () => null";

const LAB_SETTLED =
  "globalThis.__reloading === undefined && typeof RTCPeerConnection === 'function' && / matches in /.test(document.querySelector('.worker-status')?.textContent ?? '')";

async function reload(setup = ""): Promise<void> {
  await drive(
    "globalThis.__reloading = true; setTimeout(() => location.reload(), 0); 'reloading'",
    10_000,
  );
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    try {
      if ((await drive(LAB_SETTLED, 5000)) === true) {
        if (setup !== "") await drive(setup);
        await drive("", 0, "autoplay");
        return;
      }
    } catch (error) {
      if (error instanceof InfraError) throw error;
    }
    await delay(250);
  }
  throw new Error("the lab didn't come back after a reload");
}

async function snapshot(
  label: string,
): Promise<[Live, Record<string, number>]> {
  const natives = await live();
  const threads = platform === "ios" ? mediaThreads() : {};
  process.stdout.write(
    `reload ${label}: ${JSON.stringify(natives)}${platform === "ios" ? ` ${JSON.stringify(threads)}` : ""}\n`,
  );
  return [natives, threads];
}

async function isCleanAfterReload(): Promise<boolean> {
  const [before] = await snapshot("before");
  const rounds: Array<[Live, Record<string, number>]> = [];
  for (const round of [1, 2, 3]) {
    await drive(START_MEDIA, 30_000);
    await delay(2000);
    await snapshot(`${round} with capture, an AudioContext, and a peer`);
    await reload(FAKE_MEDIA);
    await delay(3000);
    rounds.push(await snapshot(`${round} after the reload`));
  }
  if (platform === "ios") process.stdout.write(census("after three reloads"));
  const [, settled] = rounds[0] ?? [before, {}];
  return rounds.every(
    ([natives, threads]) =>
      isDeepStrictEqual(natives, before) && isDeepStrictEqual(threads, settled),
  );
}

const PLANTED = "webrtc/toJSON.html";
const PLANTED_HANG = `promise_test(async () => {
  const first = new RTCPeerConnection();
  const second = new RTCPeerConnection();
  first.createDataChannel("planted");
  await first.setLocalDescription();
  await second.setRemoteDescription(first.localDescription);
  await new Promise(() => {});
}, "planted hang");`;
const LEFT_OPEN = "the reload before this file left native resources alive";
const NEIGHBORS = [
  "webrtc/RTCPeerConnection-getTransceivers.html",
  "webrtc/RTCPeerConnection-iceGatheringState.html",
];
const PLANTED_MESSAGE =
  'const send = RTCDataChannel.prototype.send; RTCDataChannel.prototype.send = function (data) { return send.call(this, typeof data === "string" ? data + ":planted" : data); }';
const plants: Partial<Record<"hang" | "message", string | undefined>> = {};
const changed: Array<[string, string]> = [];
let stopped = "";

async function step(
  name: string,
  doesMatch: () => Promise<boolean>,
): Promise<void> {
  const checked = await check(name, doesMatch);
  checks.push(checked);
  if (checked.stopped != null) await reload();
}

try {
  const reference = await desktopChromium();
  let peer = reference;
  try {
    let matched = 0;
    const wpt = await webrtcBrowser(PHONE_ARGS);
    await drive(FAKE_MEDIA);
    await drive("", 0, "autoplay");
    if (!isControl && isUnit("reload")) {
      verdicts.push(["reload", await isCleanAfterReload()]);
      judged.push("reload");
    }
    const unitOfFile = new Map(
      [...WEBRTC_SUBSET, ...WEBRTC_ENCODED].map((file, index) => [
        file,
        `wpt-${(index % 3) + 1}`,
      ]),
    );
    const files = isControl
      ? [PLANTED, ...NEIGHBORS]
      : [...unitOfFile]
          .filter(
            ([file, unit]) =>
              isUnit(unit) &&
              new RegExp(process.env.SN_WPT_ONLY ?? "").test(file),
          )
          .map(([file]) => file);
    if (!isControl)
      due.push(...files.map((file) => unitOfFile.get(file) ?? ""));
    let isHung = false;
    const began = Date.now();
    let hung = { files: 0, seconds: 0 };
    const stop = Date.now() + 12 * 60_000;
    const start = files.length > 0 ? await live() : undefined;
    if (isCounting)
      process.stdout.write(
        `resources before the first file: ${await resources()}\n${census("before the first file")}`,
      );
    const endWpt =
      files.length > 0
        ? dev.excuse(
            "testharness.js reports a WPT file's uncaught errors, and the suite compares its report with Chromium's",
          )
        : () => {};
    for (const [index, name] of files.entries()) {
      if (Date.now() > stop) {
        process.stdout.write(
          `wpt stopped after 12 minutes with ${files.length - index} files not run, from ${name}\n`,
        );
        break;
      }
      const isPlanted = isControl && index === 0;
      await reload(FAKE_MEDIA);
      const left = await live();
      const leftOpen = isDeepStrictEqual(left, start)
        ? []
        : [
            `${LEFT_OPEN}: ${JSON.stringify(left)}, at the start ${JSON.stringify(start)}`,
          ];
      const bundles = bundlesOf(
        (limit, plant) => webrtcBundle(name, undefined, limit, plant),
        isPlanted ? PLANTED_HANG : "",
      );
      const reference = async (): Promise<WptResult> => {
        const page = await webrtcPage(wpt, phone());
        try {
          return await page.evaluate<WptResult>(bundles.chromium);
        } finally {
          await page.close();
        }
      };
      const device = async () =>
        unlessGone<WptResult>(
          async () => (await drive(bundles.device, 90_000)) as WptResult,
          async () => reload(FAKE_MEDIA),
          { status: "timeout", tests: [] },
        );
      const fileBegan = Date.now();
      const [theirs, { result: ours, failure }] = await Promise.all([
        reference(),
        device(),
      ]);
      const seconds = Math.round((Date.now() - fileBegan) / 1000);
      if (isCounting)
        process.stdout.write(
          `resources after ${name} (${String(ours.status)}): ${await resources()}\n`,
        );
      if (failure == null && ours.status === "timeout")
        hung = { files: hung.files + 1, seconds: hung.seconds + seconds };
      if (ours.status !== theirs.status && ours.message != null)
        process.stdout.write(
          `harness error in ${name}: ${ours.message.split("\n", 1)[0]}\n`,
        );
      const differences = [
        ...leftOpen,
        ...(failure == null
          ? wptDifferences(ours, theirs, WEBRTC_ORACLE_UNSTABLE).filter(
              (line) => !isKnownDifference(line),
            )
          : [failure]),
      ];
      if (isPlanted) {
        isHung = isHangCounted(ours.status, known.judge(name, differences));
        process.stdout.write(
          `${name} with a planted hang: ${String(ours.status)}\n`,
        );
        continue;
      }
      const counted = known.judge(name, differences);
      judged.push(unitOfFile.get(name) ?? "");
      if (counted.length === 0) matched += 1;
      const shown = [
        ...differences,
        ...counted.filter((line) => !differences.includes(line)),
      ];
      if (shown.length > 0)
        process.stdout.write(
          `${name} (${seconds} s)\n  ${shown.join("\n  ")}\n`,
        );
    }
    const total = Math.round((Date.now() - began) / 1000);
    if (isCounting && files.length > 0)
      process.stdout.write(census("after the last file"));
    process.stdout.write(
      `wpt time: ${files.length} files in ${total} s; ${hung.files} timed out, taking ${hung.seconds} s; the other ${files.length - hung.files} took ${total - hung.seconds} s\n`,
    );
    await wpt.close();
    if (isControl && isHung && matched === NEIGHBORS.length)
      plants.hang = `the planted hung file timed out and the ${matched} files after it still matched Chromium`;
    if (isControl && !(isHung && matched === NEIGHBORS.length))
      process.stdout.write(
        `control missed: the planted hung file ${isHung ? "timed out" : "had no timeout counted"}, and ${matched} of the ${NEIGHBORS.length} files after it matched Chromium\n`,
      );
    if (!isControl && files.length > 0)
      verdicts.push([
        `wpt ${matched}/${files.length}`,
        matched === files.length,
      ]);
    if (isUnit("calls"))
      try {
        await reload();
        endWpt();
        if (platform === "android")
          for (const permission of ["CAMERA", "RECORD_AUDIO"])
            shell(
              "pm",
              "grant",
              devAppId(lab, platform),
              `android.permission.${permission}`,
            );
        await step("camera capture", async () => {
          const camera = (await call(
            captureCamera,
            { ios: "", android: isEmulator ? "environment" : "user" }[platform],
          )) as Camera;
          process.stdout.write(
            `camera capture (a phone uses its front camera, since it lies on the back one)\n  ours ${JSON.stringify(camera)}\n`,
          );
          return platform === "android"
            ? isOpenCamera(camera)
            : camera.state === "prompt";
        });
        if (platform === "android")
          await step("camera crop", async () => {
            const crop = await call(cropCamera);
            process.stdout.write(
              `camera crop\n  ours ${JSON.stringify(crop)}\n`,
            );
            return isDeepStrictEqual(crop, {
              cropped: [300, 300, "crop-and-scale", 300, 300],
              applied: [200, 200, "crop-and-scale", 200, 200],
            });
          });
        for (const type of [
          "video/mp4;codecs=avc1",
          ...(platform === "android" ? ["video/webm;codecs=vp8"] : []),
        ])
          for (const [width, height] of RECORDED)
            await step(`${width}x${height} canvas in ${type}`, async () => {
              const { frames, ...played } = (await call(
                recordCanvas,
                String(width),
                String(height),
                type,
                isEmulator && type.includes("avc1") ? "0.75" : "0.97",
              )) as { frames?: number };
              process.stdout.write(
                `${width}x${height} canvas in ${type}\n  ours ${JSON.stringify({ frames, ...played })}\n`,
              );
              return (
                (frames ?? 0) >= 10 &&
                isDeepStrictEqual(played, {
                  end: "ended",
                  size: [width, height].map((side) => side - (side % 2)),
                  wrong: [],
                })
              );
            });
        if (platform === "android")
          for (const type of ["video/webm;codecs=vp8", "video/mp4;codecs=avc1"])
            await step(`portrait camera in ${type}`, async () => {
              const played = (await call(
                recordCamera,
                isEmulator ? "environment" : "user",
                type,
              )) as { end: string; frames: number };
              process.stdout.write(
                `portrait camera in ${type}\n  ours ${JSON.stringify(played)}\n`,
              );
              const { end, frames, ...sizes } = played;
              return (
                end === "ended" &&
                frames >= 20 &&
                isDeepStrictEqual(sizes, {
                  live: [480, 640],
                  recorded: [480, 640],
                })
              );
            });
        if (platform === "android")
          await step("camera while the display turns", async () => {
            const settings = ["accelerometer_rotation", "user_rotation"];
            const before = settings.map((name) =>
              shell("settings", "get", "system", name).trim(),
            );
            try {
              const turned = await call(
                turnCamera,
                isEmulator ? "environment" : "user",
              );
              process.stdout.write(
                `camera while the display turns\n  ours ${JSON.stringify(turned)}\n`,
              );
              return isDeepStrictEqual(turned, {
                portrait: { video: [480, 640], track: [480, 640] },
                landscape: { video: [640, 480], track: [640, 480] },
              });
            } finally {
              for (const name of settings)
                shell("settings", "put", "system", name, "0");
              await delay(2000);
              for (const [index, name] of settings.entries())
                shell("settings", "put", "system", name, before[index] ?? "0");
            }
          });
        if (isEmulator) peer = await androidChrome();
        const browsers = new Set([reference, peer]);
        for (const { page } of browsers)
          await page.evaluate(async () => {
            await navigator.mediaDevices.getUserMedia({ video: true });
          });
        for (const [name, probe] of PROBES)
          await step(name, async () => {
            const ours = await call(probe);
            const theirs = await reference.page.evaluate(probe);
            const isSame = JSON.stringify(ours) === JSON.stringify(theirs);
            if (!isSame)
              process.stdout.write(
                `${name}\n  ours ${JSON.stringify(ours)}\n  chromium ${JSON.stringify(theirs)}\n`,
              );
            return isSame;
          });
        const echo = async (): Promise<unknown> => {
          if (isControl) await drive(PLANTED_MESSAGE);
          const sent = (await call(offer)) as string;
          return call(exchange, await peer.page.evaluate(answer, sent));
        };
        const attempts = isControl ? [1, 2, 3] : [1];
        for (const attempt of attempts) {
          const name = attempt === 1 ? "chromium peer" : `retry ${attempt}`;
          await step(name, async () => {
            const echoed = await echo();
            const isEchoed = isDeepStrictEqual(echoed, expected);
            if (isControl && isPlantSeen(echoed))
              changed.push([
                name,
                `the data channel's messages changed on the way: ${JSON.stringify(echoed)}`,
              ]);
            if (!isEchoed)
              process.stdout.write(
                `chromium peer\n  ours ${JSON.stringify(echoed)}\n  chromium ${JSON.stringify(await peer.page.evaluate(pairs))}\n`,
              );
            return isEchoed;
          });
          if (changed.length > 0) break;
        }
        await step("video playback", async () => {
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
          return isPlayed;
        });
        await step("canvas capture", async () => {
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
          return isCaptured;
        });
      } catch (error) {
        if (error instanceof InfraError) throw error;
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
  const { lines, counted, label, isPassing } = verdict(
    checks,
    stopped,
    (failed) => known.judge("calls", failed),
  );
  plants.message = countedChange(changed, counted);
  for (const line of lines) process.stdout.write(`calls check ${line}\n`);
  verdicts.push([label, isPassing]);
  judged.push("calls");
}
if (isControl) {
  const { hang, message } = plants;
  const missed = plantsMissed({ hang, message });
  process.stdout.write(
    missed.length === 0
      ? `control detected: ${hang}; ${message}\n`
      : `control missed: ${missed.join(" and ")}\n`,
  );
} else process.stdout.write(`${ranUnits(due, judged)}\n`);
for (const line of known.noted) process.stdout.write(`${line}\n`);
for (const { name, isPassing } of checks)
  if (isPassing) process.stdout.write(`calls check ${name}: matches\n`);
for (const [name, isPassing] of verdicts)
  process.stdout.write(`${isPassing ? "pass" : "FAIL"} ${device} ${name}\n`);
process.exitCode = suiteExit(verdicts);
