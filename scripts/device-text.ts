import type { ChildProcess } from "node:child_process";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import type { Box, TextStructure } from "./text-structure.ts";
import { adbPath, emulator as guard } from "./adb.ts";
import { compareStructure, measureStructure } from "./text-structure.ts";

type Result = {
  dpr: number;
  widths: Array<number>;
  lines: Array<number>;
  trims: Array<[number, number, number]>;
  fits: Array<Array<number>>;
  structure: Array<TextStructure>;
  blocks: Array<Array<number>>;
};

const root = path.resolve(import.meta.dirname, "..");
const lab = path.join(root, "apps/lab");
const adb = adbPath();
const emulator =
  process.env.ANDROID_HOME == null
    ? "emulator"
    : path.join(process.env.ANDROID_HOME, "emulator", "emulator");
const serial =
  process.env.ANDROID_SERIAL == null
    ? undefined
    : guard(process.env.ANDROID_SERIAL);
const udid = process.env.SN_SIMULATOR_UDID;
if (serial == null && udid == null)
  throw new Error(
    "run this under heavy.ts with --device so that ANDROID_SERIAL or SN_SIMULATOR_UDID names the device",
  );
const platform = serial == null ? "ios" : "android";
const CHROME = "com.android.chrome";
const CHROMIUM = "org.chromium.chrome";
const CHROME_FLAGS = "/data/local/tmp/chrome-command-line";
const VIEWPORT =
  '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">';
const FACES: Array<[string, string]> = [
  ["sans-serif", "e"],
  ["serif", "e"],
  ["monospace", "e"],
  ["system-ui", "e"],
  ...(platform === "ios" ? [] : [["sans-serif", "文"] as [string, string]]),
  ["sans-serif", "Hello world"],
  ["sans-serif", "abc مرحبا"],
  ["serif", "The quick brown fox jumps"],
  ["system-ui", "Hello world"],
  ["Halt", "文"],
  ["Halt", "a"],
  ["Halt", "文、a（文）"],
];
const ALL_TRIMS: Array<[string, string]> = [
  ["", "文」「文"],
  ["", "文。」文"],
  ["", "文（「文"],
  ["", "文」・文"],
  ["", "文・「文"],
  ["", "「文"],
  ["text-spacing-trim: trim-start", "「文"],
  ["text-spacing-trim: space-first", "「文"],
  ["text-spacing-trim: space-all", "文」「文"],
  ["", "文<span>」</span>「文"],
  ["", "文」<span>「</span>文"],
  ["", "文“文”「文"],
  ["", "文、「文"],
  ["", "文：「文"],
  ["", "文」(文"],
  ["", "文)「文"],
  ["", "文\u{3000}「文"],
  ["font-feature-settings: 'palt'", "文」「文"],
  ["width: 70px", "文文文。文"],
  ["width: 70px", "文文文」」文"],
  ["width: 60px", "文文文「文文"],
  ["width: 60px; text-spacing-trim: space-first", "文文文「文文"],
  ["width: 60px; text-spacing-trim: trim-start", "「文文「文文"],
  ["width: 60px", "文文」「文文"],
  ["width: 60px; text-spacing-trim: space-first", "文文文」「文"],
  ["width: 70px; text-spacing-trim: space-all", "文文文。文"],
  ["width: 60px", "文文文<br>「文"],
  ["width: 60px; text-spacing-trim: trim-start", "文文文<br>「文"],
  ["", "文」“文"],
  ["", "文”」文"],
  ["", "文”「文"],
  ["", "文’「文"],
  ["", "文“「文"],
  ["", "”「"],
  ["", '<span lang="zh">文”「文</span>'],
  ["width: 71px", "文文文。文"],
  ["width: 75px", "文文文。文"],
  ["width: 70px", "文文文」文"],
  ["width: 75px", "文文文」文"],
  ["width: 75px", "文文文、文"],
  ["width: 75px", "文文文”文"],
  ["", "文：」文"],
  ["", "文；」文"],
  ["", "文、」文"],
  ["", "文・」文"],
];
const TRIMS = platform === "ios" ? [] : ALL_TRIMS;
const SENTENCE = "The quick brown fox jumps over the lazy dog";
const FIT_CASES: Array<[string, string]> = [
  ["width: 300px", "Hello world"],
  ["width: 300px; font-size: 4.84em", "Hello world"],
  ["width: 300px; font-size: 5.08em", "Hello world"],
  ["text-box: trim-both; width: 300px; line-height: 2", "Hello world"],
  ["text-box: cap alphabetic; width: 300px", "Hello world"],
  ["text-box: trim-start ex alphabetic; width: 180px", SENTENCE],
  ["text-fit: grow; width: 300px", "Hello world"],
  [
    "text-fit: shrink; width: 150px; white-space: nowrap",
    "The quick brown fox jumps over",
  ],
  ["text-fit: grow; width: 180px", SENTENCE],
  ["text-fit: grow per-line; width: 180px", SENTENCE],
  ["text-fit: grow per-line-all; width: 180px", SENTENCE],
  [
    "text-fit: shrink per-line; width: 120px",
    "Thequickbrownfox jumpsoverthelazy dog",
  ],
  ["text-fit: grow 150%; width: 300px", "Hello"],
  ["text-fit: grow; width: 300px; letter-spacing: 1px", "Hello world"],
  ["text-fit: grow per-line; width: 180px; letter-spacing: 0.5px", SENTENCE],
  [
    "text-fit: shrink; width: 150px; white-space: nowrap; word-spacing: 2px",
    "The quick brown fox jumps over",
  ],
];
const FITS: Array<[string, string]> = [];
for (const family of ["FitSans", "FitSerif"])
  for (const size of [13, 16, 20])
    for (const [extra, text] of FIT_CASES)
      FITS.push([`font: ${size}px ${family}; ${extra}`, text]);
FITS.push(
  ["font: 32px/1 Halt, FitSans; font-variant: small-caps", "abcd"],
  ["font: 32px/1 Halt, FitSans; font-variant: all-small-caps", "aBcD"],
  ["font: 32px/1 FitSerif; font-variant: small-caps", "Straße"],
  ["font: 32px/1 FitSerif; font-variant: small-caps", "ß"],
);

const PROSE =
  "The <b>quick</b> brown fox, jumping over 12 lazy dogs, didn't stop: it ran <i>far</i> away.";
const STRUCTURES: Array<[string, string]> = [];
for (const family of [
  "sans-serif",
  `"Times New Roman", serif`,
  "monospace",
  "system-ui",
])
  for (const [size, width] of [
    [15, 150],
    [17, 230],
    [20, 330],
  ] as const)
    STRUCTURES.push([
      `font: ${size}px/1.4 ${family}; width: ${width}px`,
      PROSE,
    ]);
STRUCTURES.push(
  ["font: 17px sans-serif; width: 160px", "abc مرحبا بالعالم def ghi"],
  ["font: 16px/24px sans-serif; width: 200px; text-align: justify", PROSE],
  [
    "font: 16px sans-serif; width: 120px; overflow-wrap: anywhere",
    "Supercalifragilisticexpialidocious words",
  ],
);

const BLOCKS: Array<[string, string]> = [];
for (const family of [
  "sans-serif",
  `"Times New Roman", serif`,
  "monospace",
  "system-ui",
])
  for (const size of [15, 17, 20])
    for (const height of ["normal", "1.4", "20px"])
      for (const count of [1, 2, 3])
        BLOCKS.push([
          `font: ${size}px/${height} ${family}`,
          `${"Hxy<br>".repeat(count - 1)}Hxy`,
        ]);
const BLOCK_PARTS = [
  "block height",
  "block offsetHeight",
  "inline-block line height",
  "inline-block top",
  "inline-block height",
  "inline-block line top",
];

const sizes: Array<number> = [];
for (let eighth = 64; eighth <= 192; eighth++) sizes.push(eighth / 8);
sizes.push(9.3, 11.7, 13.3, 14.7, 15.1, 17.25, 19.9, 21.13, 12.34, 16.66);

const SETUP = `((base) => {
  const style = document.createElement("style");
  style.textContent = "@font-face { font-family: Halt; src: url(" + base + "/halt.ttf) } @font-face { font-family: HaltChws; src: url(" + base + "/haltchws.ttf) } @font-face { font-family: FitSans; src: url(" + base + "/fitsans.ttf) } @font-face { font-family: FitSerif; src: url(" + base + "/fitserif.ttf) }";
  document.head.append(style);
  const host = document.createElement("div");
  host.id = "sn-text";
  document.body.append(host);
  for (const [family, text] of ${JSON.stringify(FACES)}) {
    for (const size of ${JSON.stringify(sizes)}) {
      const line = document.createElement("div");
      const span = document.createElement("span");
      span.setAttribute("style", "font: " + size + "px/1 " + family + "; white-space: nowrap");
      span.textContent = text.length === 1 ? text.repeat(16) : text;
      line.append(span);
      host.append(line);
    }
  }
  for (const family of ["Halt", "HaltChws"]) {
    for (const [extra, html] of ${JSON.stringify(TRIMS)}) {
      const box = document.createElement("div");
      box.className = "sn-trim";
      box.setAttribute("style", "font: 20px/1 " + family + "; width: max-content; margin-bottom: 4px; " + extra);
      box.innerHTML = html + "<i></i>";
      host.append(box);
    }
  }
  for (const [style, html] of ${JSON.stringify(BLOCKS)}) {
    const box = document.createElement("div");
    box.className = "sn-block";
    box.setAttribute("style", style + "; margin-bottom: 4px");
    box.innerHTML = html + '<div style="width: max-content">x<span style="display: inline-block">' + html + "</span>x</div>";
    host.append(box);
  }
  for (const [style, html] of ${JSON.stringify(STRUCTURES)}) {
    const box = document.createElement("div");
    box.className = "sn-structure";
    box.setAttribute("style", style + "; margin-bottom: 4px");
    box.innerHTML = html;
    host.append(box);
  }
  for (const [style, text] of ${JSON.stringify(FITS)}) {
    const box = document.createElement("div");
    box.className = "sn-fit";
    box.setAttribute("style", style + "; margin-bottom: 4px");
    const span = document.createElement("b");
    span.setAttribute("style", "font-weight: inherit");
    span.textContent = text;
    box.append(span);
    host.append(box);
  }
})`;

const MEASURE = `(() => {
  const host = document.getElementById("sn-text");
  const spans = [...host.querySelectorAll("span[style]")];
  const widths = spans.map((span) => span.getBoundingClientRect().width);
  const trims = [...host.querySelectorAll(".sn-trim")].map((box) => {
    const rect = box.getBoundingClientRect();
    const marker = box.querySelector("i").getBoundingClientRect();
    return [rect.width, rect.height, marker.left - rect.left];
  });
  const fits = [...host.querySelectorAll(".sn-fit")].map((box) => {
    const rect = box.getBoundingClientRect();
    const rects = [...box.querySelector("b").getClientRects()];
    return [rect.height, ...rects.flatMap((line) => [line.left - rect.left, line.top - rect.top, line.width, line.height])];
  });
  const boxes = [];
  for (const [index, span] of spans.entries()) {
    for (const inset of [0, 1]) {
      const box = document.createElement("div");
      box.setAttribute("style", span.getAttribute("style").replace("; white-space: nowrap", "") + "; width: " + (widths[index] - inset / (64 * devicePixelRatio)) + "px");
      box.textContent = span.textContent;
      host.append(box);
      boxes.push(box);
    }
  }
  const lines = boxes.map((box) => Math.round(box.getBoundingClientRect().height / parseFloat(box.style.fontSize)));
  const structure = JSON.parse(${measureStructure(".sn-structure")});
  const blocks = [...host.querySelectorAll(".sn-block")].map((box) => {
    const row = box.lastElementChild;
    const inline = row.querySelector("span");
    const top = box.getBoundingClientRect().y;
    return [box.getBoundingClientRect().height - row.getBoundingClientRect().height, box.offsetHeight - row.offsetHeight, row.getBoundingClientRect().height, inline.getBoundingClientRect().y - row.getBoundingClientRect().y, inline.getBoundingClientRect().height, row.getBoundingClientRect().y - top];
  });
  host.remove();
  return JSON.stringify({ dpr: devicePixelRatio, widths, lines, trims, fits, structure, blocks });
})()`;

function output(command: string, args: Array<string>): string {
  return execFileSync(command, args, { encoding: "utf8" }).trim();
}

function quietly(command: string, args: Array<string>): string {
  try {
    return execFileSync(command, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

const fonts = path.join(import.meta.dirname, "fonts");
const waiting = new Map<string, (body: string) => void>();
const server = createServer((request, response) => {
  const url = request.url ?? "/";
  if (request.method === "POST") {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      response.end("ok");
      waiting.get(url)?.(body);
    });
    return;
  }
  response.setHeader("Access-Control-Allow-Origin", "*");
  response.setHeader("Cache-Control", "no-store");
  if (url.endsWith(".ttf")) {
    response.setHeader("Content-Type", "font/ttf");
    response.end(readFileSync(path.join(fonts, path.basename(url))));
    return;
  }
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  const script = url.startsWith("/safari")
    ? `<script>${SETUP}(location.origin); setTimeout(() => fetch("/result", { method: "POST", body: ${MEASURE} }), 3000);</script>`
    : "";
  response.end(`<!doctype html>${VIEWPORT}<body style="margin: 0">${script}`);
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
const port = typeof address === "object" && address != null ? address.port : 0;
const base = `http://127.0.0.1:${port}`;

function shell(...args: Array<string>): string {
  return output(adb, ["-s", serial ?? "", "shell", ...args]);
}

async function chrome(browserPackage: string): Promise<Result> {
  shell(
    `echo '_ --disable-fre --no-default-browser-check --no-first-run' > ${CHROME_FLAGS}`,
  );
  shell("am", "set-debug-app", "--persistent", browserPackage);
  const forward = output(adb, [
    "-s",
    serial ?? "",
    "forward",
    "tcp:0",
    "localabstract:chrome_devtools_remote",
  ]);
  try {
    shell("am", "force-stop", browserPackage);
    const url = `${base}/text-${Date.now()}`;
    shell(
      "am",
      "start",
      "-a",
      "android.intent.action.VIEW",
      "-d",
      url,
      browserPackage,
    );
    const deadline = Date.now() + 90_000;
    for (;;) {
      try {
        const browser = await chromium.connectOverCDP(
          `http://127.0.0.1:${forward}`,
        );
        try {
          const tab = browser
            .contexts()
            .flatMap((context) => context.pages())
            .find((each) => each.url() === url);
          if (tab != null) {
            await tab.waitForLoadState("load");
            await tab.evaluate(`${SETUP}(${JSON.stringify(base)})`);
            await delay(3000);
            return JSON.parse(await tab.evaluate(MEASURE)) as Result;
          }
        } finally {
          await browser.close();
        }
      } catch (error) {
        if (Date.now() > deadline) throw error;
      }
      await delay(1000);
    }
  } finally {
    shell("am", "force-stop", browserPackage);
    shell("am", "clear-debug-app");
    shell("rm", "-f", CHROME_FLAGS);
    output(adb, ["-s", serial ?? "", "forward", "--remove", `tcp:${forward}`]);
  }
}

async function safari(): Promise<Result> {
  const body = new Promise<string>((resolve, reject) => {
    waiting.set("/result", resolve);
    setTimeout(() => {
      reject(new Error("Safari sent no results within 90 s"));
    }, 90_000).unref();
  });
  output("xcrun", [
    "simctl",
    "openurl",
    udid ?? "",
    `${base}/safari-${Date.now()}`,
  ]);
  try {
    return JSON.parse(await body) as Result;
  } finally {
    quietly("xcrun", [
      "simctl",
      "terminate",
      udid ?? "",
      "com.apple.mobilesafari",
    ]);
  }
}

function installedChromium(): string | undefined {
  const listed = quietly(adb, [
    "-s",
    serial ?? "",
    "shell",
    "dumpsys",
    "package",
    CHROMIUM,
  ]);
  return /versionName=(\S+)/.exec(listed)?.[1];
}

function chromiumVersion(): string {
  const installed = installedChromium();
  if (installed != null) return installed;
  const apk = process.env.SN_CHROMIUM_APK;
  if (apk == null)
    throw new Error(
      `${CHROMIUM} isn't installed: set SN_CHROMIUM_APK to a ChromePublic.apk from the Android_Arm64 Chromium snapshots to install it`,
    );
  output(adb, ["-s", serial ?? "", "install", "-r", apk]);
  const version = installedChromium();
  if (version == null)
    throw new Error(`installing ${apk} didn't install ${CHROMIUM}`);
  return version;
}

async function oracle(dpr: number): Promise<Result> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: dpr,
      isMobile: true,
    });
    await page.goto(`${base}/oracle`);
    await page.evaluate(`${SETUP}(${JSON.stringify(base)})`);
    await page.evaluate("document.fonts.ready");
    await delay(1000);
    return JSON.parse(await page.evaluate<string>(MEASURE)) as Result;
  } finally {
    await browser.close();
  }
}

function drive(port: number, script: string): string {
  return output("pnpm", [
    "--dir",
    lab,
    "nativium",
    "drive",
    "eval",
    "--on",
    platform,
    "--port",
    String(port),
    "--",
    script,
  ]);
}

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const bound = probe.address();
  probe.close();
  return typeof bound === "object" && bound != null ? bound.port : 0;
}

async function native(): Promise<Result> {
  const devPort = await freePort();
  const dev = spawn(
    "pnpm",
    [
      "nativium",
      "dev",
      platform,
      "--on",
      serial ?? udid ?? "",
      "--port",
      String(devPort),
    ],
    { cwd: lab, stdio: ["ignore", "ignore", "inherit"], detached: true },
  );
  try {
    const deadline = Date.now() + 300_000;
    for (;;) {
      await delay(3000);
      try {
        drive(devPort, `${SETUP}(${JSON.stringify(base)})`);
        break;
      } catch (error) {
        if (Date.now() > deadline) throw error;
      }
    }
    const loaded = Date.now() + 60_000;
    while (
      Date.now() < loaded &&
      !drive(devPort, "document.fonts.status").includes("loaded")
    )
      await delay(1000);
    await delay(3000);
    return JSON.parse(JSON.parse(drive(devPort, MEASURE)) as string) as Result;
  } finally {
    try {
      if (dev.pid != null) process.kill(-dev.pid);
    } catch {}
  }
}

async function boot(): Promise<ChildProcess | null> {
  if (
    platform === "ios" ||
    quietly(adb, [
      "-s",
      serial ?? "",
      "shell",
      "getprop",
      "sys.boot_completed",
    ]) === "1"
  )
    return null;
  const child = spawn(
    emulator,
    [
      "-avd",
      process.env.SN_DEVICE ?? "",
      "-port",
      process.env.SN_EMULATOR_PORT ?? "",
      "-no-window",
      "-no-audio",
      "-no-boot-anim",
      "-memory",
      "2048",
    ],
    { stdio: "ignore" },
  );
  output(adb, ["-s", serial ?? "", "wait-for-device"]);
  while (
    quietly(adb, [
      "-s",
      serial ?? "",
      "shell",
      "getprop",
      "sys.boot_completed",
    ]) !== "1"
  )
    await delay(2000);
  return child;
}

const booted = await boot();
let expected: Result;
let fitBrowser = "Chromium";
let actual: Result;

function vertically(
  chromium: TextStructure,
  safari: TextStructure | undefined,
): TextStructure {
  if (safari == null) return chromium;
  const isSameLines = safari.lines.length === chromium.lines.length;
  return {
    breaks: chromium.breaks,
    lines: chromium.lines.map(([x, y, width, height], at) => {
      const [, top, , tall] = (isSameLines ? safari.lines[at] : null) ?? [
        x,
        y,
        width,
        height,
      ];
      return [x, top, width, tall];
    }),
    baseline: safari.baseline,
    carets: chromium.carets,
  };
}
try {
  execFileSync(
    "pnpm",
    [
      `dev-app:${platform}`,
      "--device",
      platform === "ios" ? (udid ?? "") : (process.env.SN_DEVICE ?? ""),
    ],
    { cwd: root, stdio: ["ignore", "ignore", "inherit"] },
  );
  if (platform === "android")
    output(adb, ["-s", serial ?? "", "reverse", `tcp:${port}`, `tcp:${port}`]);
  if (platform === "ios") {
    expected = await safari();
    const emulated = await oracle(expected.dpr);
    expected.fits = emulated.fits;
    expected.structure = emulated.structure.map((chromium, at) =>
      vertically(chromium, expected.structure[at]),
    );
    fitBrowser =
      "Chromium on the Mac (an approximation: Safari has no text-fit)";
  } else {
    expected = await chrome(CHROME);
    fitBrowser = `Chromium ${chromiumVersion()}`;
    const fitted = await chrome(CHROMIUM);
    expected.fits = fitted.fits;
  }
  actual = await native();
} finally {
  server.close();
  if (platform === "ios") quietly("xcrun", ["simctl", "shutdown", udid ?? ""]);
  else if (booted != null) {
    quietly(adb, ["-s", serial ?? "", "emu", "kill"]);
    await new Promise((resolve) => booted.once("exit", resolve));
  }
}
const browser = platform === "ios" ? "Safari" : "Chrome";
const unit = (value: number, dpr: number): number =>
  Math.round(value * dpr * 64);
const tolerance = platform === "ios" ? Math.ceil(expected.dpr) : 0;
const differences: Array<string> = [];
let index = 0;
for (const [family, text] of FACES) {
  for (const size of sizes) {
    const browserWidth = unit(expected.widths[index] ?? 0, expected.dpr);
    const nativeWidth = unit(actual.widths[index] ?? 0, actual.dpr);
    if (Math.abs(browserWidth - nativeWidth) > tolerance)
      differences.push(
        `${family} ${size}px "${text}": ${browser} ${browserWidth}, native ${nativeWidth} (1/64 device px)`,
      );
    for (const inset of [0, 1]) {
      const at = index * 2 + inset;
      const browserLines =
        platform === "ios" ? expected.lines[index * 2] : expected.lines[at];
      if (browserLines !== actual.lines[at])
        differences.push(
          `${family} ${size}px "${text}" in a box ${inset} layout unit narrower: ${browser} ${browserLines} lines, native ${actual.lines[at]}`,
        );
    }
    index++;
  }
}
const trims = [...TRIMS, ...TRIMS];
for (const [at, [style, html]] of trims.entries()) {
  const family = at < TRIMS.length ? "Halt" : "HaltChws";
  const browserBox = (expected.trims[at] ?? []).map((value) =>
    unit(value, expected.dpr),
  );
  const nativeBox = (actual.trims[at] ?? []).map((value) =>
    unit(value, actual.dpr),
  );
  if (
    browserBox.some(
      (value, part) => Math.abs(value - (nativeBox[part] ?? 0)) > 1,
    )
  )
    differences.push(
      `${family} ${style} ${html}: ${browser} ${browserBox.join(" ")}, native ${nativeBox.join(" ")} (width, height, and end of the last line in 1/64 device px)`,
    );
}
const approximate: Array<string> = [];
for (const [at, [style, text]] of FITS.entries()) {
  const browserBox = (expected.fits[at] ?? []).map((value) =>
    unit(value, expected.dpr),
  );
  const nativeBox = (actual.fits[at] ?? []).map((value) =>
    unit(value, actual.dpr),
  );
  if (
    browserBox.length !== nativeBox.length ||
    browserBox.some(
      (value, part) =>
        Math.abs(value - (nativeBox[part] ?? 0)) >
        (style.includes("text-fit") ? 63 : tolerance + 2),
    )
  )
    (platform === "ios" ? approximate : differences).push(
      `${style} "${text}": ${fitBrowser} ${browserBox.join(" ")}, native ${nativeBox.join(" ")} (box height, then each line's left, top, width, and height in 1/64 device px)`,
    );
}
const structureBrowser =
  platform === "ios" ? "Chromium (vertical metrics: Safari)" : browser;
for (const [at, [style]] of STRUCTURES.entries()) {
  const measured = actual.structure[at];
  const reference = expected.structure[at];
  const mine =
    platform === "ios" && measured != null && reference != null
      ? {
          ...measured,
          carets: measured.carets.map((caret, index) => {
            const other = reference.carets[index];
            return caret == null || other == null
              ? caret
              : ([caret[0], other[1], caret[2], other[3]] satisfies Box);
          }),
        }
      : measured;
  if (mine == null || reference == null) continue;
  const found = compareStructure([mine], [reference], 1, structureBrowser);
  for (const line of found) differences.push(`${style}: ${line}`);
}
const blockBrowser = platform === "ios" ? "Safari" : browser;
for (const [at, [style, html]] of BLOCKS.entries()) {
  const mine = actual.blocks[at] ?? [];
  const theirs = expected.blocks[at] ?? [];
  const lineCount = html.split("<br>").length;
  for (const [part, name] of BLOCK_PARTS.entries()) {
    const got = mine[part] ?? NaN;
    const want = theirs[part] ?? NaN;
    if (Number.isNaN(got - want) || Math.abs(got - want) > 0.5)
      differences.push(
        `${style}, ${lineCount} lines, ${name}: native ${got.toFixed(2)}, ${blockBrowser} ${want.toFixed(2)}`,
      );
  }
}
if (approximate.length > 0)
  process.stdout.write(
    `${approximate.join("\n")}\n${approximate.length} text-fit boxes differ from ${fitBrowser}, which only approximates the device\n`,
  );
process.stdout.write(
  `${differences.join("\n")}\n${index} widths, ${index * 2} wraps, ${trims.length} trim boxes, ${FITS.length} text-fit boxes, and ${STRUCTURES.length} paragraph structures, ${BLOCKS.length} blocks at ${expected.dpr}x against ${browser} (text-fit against ${fitBrowser}), ${differences.length} differences\n`,
);
process.exitCode = differences.length > 0 ? 1 : 0;
