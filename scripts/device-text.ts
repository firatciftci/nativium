import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { devAppId } from "#cli/build";
import type { Box, TextStructure } from "./text-structure.ts";
import {
  adbPath,
  emulator as guard,
  prepareChrome,
  releaseChrome,
} from "./adb.ts";
import { isScaled } from "./device-plants.ts";
import { isEventually, LAB_READY, startDev } from "./device.ts";
import { expectations } from "./expectations.ts";
import { leased } from "./simctl.ts";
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
const serial =
  process.env.ANDROID_SERIAL == null
    ? undefined
    : guard(process.env.ANDROID_SERIAL);
const udid = leased(process.env.SN_SIMULATOR_UDID);
if (serial == null && udid == null)
  throw new Error(
    "run this through pnpm device so that ANDROID_SERIAL or SN_SIMULATOR_UDID names the device",
  );
const platform = serial == null ? "ios" : "android";
const CHROME = "com.android.chrome";
const CHROMIUM = "org.chromium.chrome";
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
const lateFonts: Array<string> = [];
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
  if (url.endsWith("/late/fitsans.ttf")) {
    lateFonts.push(url);
    setTimeout(() => {
      response.setHeader("Content-Type", "font/ttf");
      response.end(readFileSync(path.join(fonts, "fitsans.ttf")));
    }, 800);
    return;
  }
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
  prepareChrome(serial, browserPackage);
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
    releaseChrome(serial);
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

function chromiumVersion(): string | undefined {
  const installed = installedChromium();
  const apk = process.env.SN_CHROMIUM_APK;
  if (installed != null || apk == null) return installed;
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

const isControl = process.env.NATIVIUM_DEVICE_CONTROL === "text";
const probes = new Array<string>();

async function probe(
  dev: Awaited<ReturnType<typeof startDev>>,
  fault: string,
): Promise<string> {
  const runs: Array<string> = [];
  for (const [family, text] of FACES) runs.push(`${family}\u{3}${text}`);
  for (const family of ["Halt", "FitSans", "FitSerif"])
    runs.push(`${family}\u{3}abcd Straße`);
  const step = `text-probe:${fault}\u{1}${runs.join("\u{2}")}`;
  await dev.drive("eval", [
    `(globalThis.__textProbe = undefined, __nativium.keys([${JSON.stringify(step)}], 0))`,
  ]);
  let found: unknown;
  await isEventually(async () => {
    found = await dev.drive("eval", ["globalThis.__textProbe"]);
    return typeof found === "string";
  }, 120_000);
  if (typeof found !== "string")
    throw new TypeError("the text probe never ended");
  return found;
}

async function probeAll(
  dev: Awaited<ReturnType<typeof startDev>>,
): Promise<void> {
  if (!isControl) {
    const found = await probe(dev, "");
    if (found !== "same")
      probes.push(`measuring on a thread of its own: ${found}`);
    return;
  }
  const faults: Array<[string, RegExp]> = [
    ["thread", /canvas measured/],
    ["shared", /without the drawing side's fonts, layout measured/],
  ];
  for (const [fault, sign] of faults) {
    const found = await probe(dev, fault);
    if (!sign.test(found))
      throw new Error(
        `the text probe missed the planted fault "${fault}": ${found}`,
      );
    probes.push(`the planted fault "${fault}": ${found}`);
  }
}

const HALVES = [
  /nativeBreakHalves.* used the core from the UI thread's half/,
  /nativeBreakHalves.* used the runtime from the UI thread's half/,
  /dataOf\(.* used the committed tree from JavaScript's half/,
  /\bhit\(.* used the committed tree from JavaScript's half/,
  /NativeHost\.requestFrame used a view from JavaScript's half/,
];

async function halves(dev: Awaited<ReturnType<typeof startDev>>) {
  await dev.drive("eval", [
    '__nativium.keys(["halves-probe:", "scroll-probe:", "highlight-probe:"], 0)',
  ]);
  let found: unknown;
  let scrolled: unknown;
  let highlighted: unknown;
  await isEventually(async () => {
    found = await dev.drive("eval", ["globalThis.__halvesProbe"]);
    scrolled = await dev.drive("eval", ["globalThis.__scrollProbe"]);
    highlighted = await dev.drive("eval", ["globalThis.__highlightProbe"]);
    return typeof found === "string" && scrolled != null && highlighted != null;
  }, 30_000);
  const text = typeof found === "string" ? found : "";
  for (const violation of HALVES)
    if (!violation.test(text))
      throw new Error(
        `a planted use from the wrong thread's half went unnoticed: expected ${violation}, got ${text === "" ? "nothing" : text}`,
      );
  if (Number(scrolled) !== 900)
    throw new Error(
      `a scroll to 900 made while a scroll to 100 was drawn left the core at ${String(scrolled)}`,
    );
  if (highlighted !== "hidden fading")
    throw new Error(
      `tap highlights that came after a canceled press and after a finished one were ${String(highlighted)}, wanted hidden fading`,
    );
}

const MOVING = `(() => {
  const style = document.createElement("style");
  style.textContent = "@keyframes sn-moving { to { transform: translateX(300px) } } @keyframes sn-turning { to { transform: translateX(300px) rotate(1deg) } } #sn-moving { position: fixed; z-index: 9; left: 0; top: 0; width: 40px; height: 40px; animation: sn-moving 10s linear infinite } #sn-moving.turning { animation: sn-turning 10s linear infinite } #sn-moving.scrolling { animation: sn-turning linear both; animation-timeline: scroll(root); animation-range: 0px 1000px }";
  const box = document.createElement("div");
  box.id = "sn-moving";
  const tall = document.createElement("div");
  tall.style.height = "3000px";
  document.body.append(style, box, tall);
  globalThis.__move = (name) => { box.className = name; };
  globalThis.__unmove = () => { style.remove(); box.remove(); tall.remove(); };
})()`;

const MOVES: Array<[string, RegExp]> = [
  ["", /^(?:surface|window): hit missed, held, hit missed$/],
  ["turning", /^window: hit missed, held, hit missed$/],
  ["scrolling", /^window: hit hit, scrolled, hit missed$/],
  ["turning", /^window: hit missed, held, hit missed$/],
];

async function moving(dev: Awaited<ReturnType<typeof startDev>>) {
  await dev.drive("eval", [MOVING]);
  const wrong = new Array<string>();
  for (const [name, wanted] of MOVES) {
    await dev.drive("eval", [
      `(globalThis.__touchProbe = undefined, __move(${JSON.stringify(name)}))`,
    ]);
    await delay(2000);
    await dev.drive("eval", ['__nativium.keys(["touch-probe:"], 0)']);
    await delay(4000);
    const found = String(await dev.drive("eval", ["globalThis.__touchProbe"]));
    process.stdout.write(`touches on a moving box "${name}": ${found}\n`);
    if (!wanted.test(found))
      wrong.push(`"${name}" gave ${found}, wanted ${String(wanted)}`);
  }
  await dev.drive("eval", ["globalThis.__unmove()"]);
  if (wrong.length > 0)
    throw new Error(
      `touches where an animated box is drawn, and where it was at rest, went wrong: ${wrong.join("; ")}`,
    );
}

const LATE = `((base) => {
  const style = document.createElement("style");
  style.textContent = "@font-face { font-family: Late; src: url(" + base + "/late/fitsans.ttf) }";
  const line = document.createElement("div");
  line.style.cssText = "position: fixed; z-index: 9; left: 0; top: 0; font: 20px/1 Late, monospace; white-space: nowrap; width: max-content";
  line.textContent = "abcdabcd";
  const other = line.cloneNode();
  other.style.top = "40px";
  document.head.append(style);
  document.body.append(line, other);
  let words = 0;
  const width = () => {
    other.textContent = (words++).toString(4).padStart(8, "0").replace(/./g, (digit) => "abcd"[digit]);
    return other.getBoundingClientRect().width;
  };
  const first = width();
  const during = new Set();
  setTimeout(() => {
    const end = performance.now() + 3000;
    while (performance.now() < end) during.add(width());
    const check = () => {
      if (width() === first) return setTimeout(check, 20);
      globalThis.__late = during.size + " width during the task";
    };
    check();
  }, 300);
  globalThis.__unlate = () => { style.remove(); line.remove(); other.remove(); };
})`;

async function late(dev: Awaited<ReturnType<typeof startDev>>) {
  await dev.drive("eval", ['__nativium.keys(["font-probe:abcdabcd"], 0)']);
  await dev.drive("eval", [`${LATE}(${JSON.stringify(base)})`]);
  let drawn: unknown;
  let measured: unknown;
  await isEventually(async () => {
    drawn = await dev.drive("eval", ["globalThis.__fontProbe"]);
    measured = await dev.drive("eval", ["globalThis.__late"]);
    return typeof drawn === "string" && typeof measured === "string";
  }, 30_000);
  await dev.drive("eval", ["globalThis.__unlate()"]);
  const found = `${String(measured)}, ${String(drawn)}, ${lateFonts.length} download`;
  if (found !== "1 width during the task, 2 widths, 1 download")
    throw new Error(
      `a web font that arrived during a long task gave ${found}, wanted 1 width during the task, 2 widths, 1 download`,
    );
}

const LOADED = `(async (bytes, local) => {
  const data = "url(data:font/ttf;base64," + bytes + ")";
  const buffer = Uint8Array.from(atob(bytes), (char) => char.charCodeAt(0)).buffer;
  const context = document.createElement("canvas").getContext("2d");
  const line = (name, size, weight = 400, text = "abcdabcd") => {
    const box = document.createElement("div");
    box.style.cssText = "position: fixed; left: 0; top: 0; white-space: nowrap; width: max-content; font: " + weight + " " + size + "px/1 " + name + ", monospace";
    box.textContent = text;
    document.body.append(box);
    const { width } = box.getBoundingClientRect();
    box.remove();
    return width / size;
  };
  const drawn = (name) => {
    context.font = "20px " + name + ", monospace";
    return context.measureText("abcdabcd").width / 20;
  };
  const fallback = line("monospace", 20);
  const say = (...widths) => widths.map((width) => Math.abs(width - fallback) < 0.05 ? "fallback" : "font").join(" ");
  const sheet = (name, source, rest = "") => {
    const style = document.createElement("style");
    style.textContent = "@font-face { font-family: " + name + "; src: " + source + rest + " }";
    document.head.append(style);
  };
  const script = (name, source) => {
    const face = new FontFace(name, source);
    document.fonts.add(face);
    return () => face.load();
  };
  const styled = (name, source) => {
    sheet(name, source);
    return () => document.fonts.load("20px " + name);
  };
  const cases = [
    ["buffer", script("AtBuffer", buffer)],
    ["data", styled("AtData", data)],
    ["local", styled("AtLocal", local)],
    ["scriptdata", script("AtScriptData", data)],
    ["scriptlocal", script("AtScriptLocal", local)],
  ];
  const found = [];
  const names = { buffer: "AtBuffer", data: "AtData", local: "AtLocal", scriptdata: "AtScriptData", scriptlocal: "AtScriptLocal" };
  for (const [kind, load] of cases) {
    const loading = load();
    const now = say(line(names[kind], 20), drawn(names[kind]));
    await loading;
    found.push(kind + ": " + now + ", then " + say(line(names[kind], 20), drawn(names[kind])));
  }
  sheet("AtUse", data);
  await new Promise((resolve) => { setTimeout(resolve, 500); });
  found.push("used: " + say(line("AtUse", 20), line("AtUse", 30), drawn("AtUse")));
  sheet("AtMixed", data, "; unicode-range: U+61-62");
  sheet("AtMixed", "url(data:font/ttf;base64,AAAA), " + data, "; font-weight: 700");
  const mixed = () => say(line("AtMixed", 20, 400, "abababab"), line("AtMixed", 20, 400, "cdcdcdcd"), line("AtMixed", 20, 700));
  const first = mixed();
  await new Promise((resolve) => { setTimeout(resolve, 500); });
  found.push("mixed: " + first + ", then " + mixed());
  globalThis.__loaded = found.join("; ");
})`;

const LOADED_WANTED =
  "buffer: font font, then font font; data: font font, then font font; local: font font, then font font; scriptdata: fallback fallback, then font font; scriptlocal: fallback fallback, then font font; used: font font font; mixed: fallback fallback fallback, then font fallback font";

async function loaded(dev: Awaited<ReturnType<typeof startDev>>) {
  const bytes = readFileSync(path.join(fonts, "fitsans.ttf"), "base64");
  await dev.drive("eval", [
    `void ${LOADED}(${JSON.stringify(bytes)}, 'local("Roboto")').catch((error) => { globalThis.__loaded = String(error); }), 0`,
  ]);
  let found: unknown;
  await isEventually(async () => {
    found = await dev.drive("eval", ["globalThis.__loaded"]);
    return typeof found === "string";
  }, 30_000);
  process.stdout.write(
    `fonts that load without the network: ${String(found)}\n`,
  );
  if (found !== LOADED_WANTED)
    throw new Error(
      `fonts that load without the network gave ${String(found)}, wanted ${LOADED_WANTED}`,
    );
}

async function rewrites(dev: Awaited<ReturnType<typeof startDev>>) {
  const load = async (family: string): Promise<void> => {
    await dev.drive("eval", [
      `(() => { const style = document.createElement("style"); style.textContent = "@font-face { font-family: ${family}; src: url(${base}/again/fitsans.ttf) }"; document.head.append(style); void document.fonts.load("20px ${family}").then(() => { globalThis.__loadedFont = "${family}"; }); })()`,
    ]);
    if (
      !(await isEventually(
        async () =>
          (await dev.drive("eval", ["globalThis.__loadedFont"])) === family,
        30_000,
      ))
    )
      throw new Error(`the font ${family} never loaded`);
  };
  await load("Again1");
  const newest = "ls -t cache/nativium-fonts/*.ttf | head -1";
  const written = "stat -L -c %y,%s /proc/self/fd/0 <&3";
  const held = spawn(
    adb,
    [
      "-s",
      serial ?? "",
      "shell",
      `run-as ${devAppId(lab, "android")} sh -c 'exec 3< $(${newest}); ${written}; read; ${written}'`,
    ],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  let seen = "";
  held.stdout.setEncoding("utf8").on("data", (text: string) => {
    seen += text;
  });
  if (!(await isEventually(() => seen.includes("\n"), 10_000)))
    throw new Error("the font file on the device can't be opened");
  await load("Again2");
  held.stdin.end("\n");
  await once(held, "close");
  const [before, after] = seen.trim().split(/\s*\n/, 2);
  if (before == null || after !== before)
    throw new Error(
      `a font file that was open was written again: ${before} became ${after}`,
    );
}

async function native(): Promise<Result> {
  const dev = await startDev(lab, {
    launch: [platform],
    on: serial ?? udid ?? "",
    ready: LAB_READY,
  });
  try {
    if (
      !(await isEventually(async () => {
        await dev.drive("eval", [`${SETUP}(${JSON.stringify(base)})`]);
        return true;
      }, 300_000))
    )
      throw new Error("the lab never ran the text setup");
    await isEventually(
      async () =>
        (await dev.drive("eval", ["document.fonts.status"])) === "loaded",
      60_000,
    );
    if (isControl)
      await dev.drive("eval", [
        'document.querySelector("#sn-text span").style.fontSize = "41px"',
      ]);
    await delay(3000);
    if (platform === "android") {
      await loaded(dev);
      await rewrites(dev);
      await moving(dev);
      await halves(dev);
      await late(dev);
      await probeAll(dev);
    }
    return JSON.parse((await dev.drive("eval", [MEASURE])) as string) as Result;
  } finally {
    await dev.close();
  }
}

let expected: Result;
let fitBrowser = "Chromium";
let isFitApproximate = platform === "ios";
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
    const version = chromiumVersion();
    if (version != null) {
      fitBrowser = `Chromium ${version}`;
      const fitted = await chrome(CHROMIUM);
      expected.fits = fitted.fits;
    } else {
      const emulated = await oracle(expected.dpr);
      expected.fits = emulated.fits;
      isFitApproximate = true;
      fitBrowser =
        "Chromium on the host (an approximation: this device has no Chromium that supports text-fit)";
    }
  }
  actual = await native();
} finally {
  server.close();
  if (platform === "ios") quietly("xcrun", ["simctl", "shutdown", udid ?? ""]);
}
const browser = platform === "ios" ? "Safari" : "Chrome";
const unit = (value: number, dpr: number): number =>
  Math.round(value * dpr * 64);
const tolerance = platform === "ios" ? Math.ceil(expected.dpr) : 0;
const differences = {
  widths: new Array<string>(),
  trims: new Array<string>(),
  fits: new Array<string>(),
  structures: new Array<string>(),
  blocks: new Array<string>(),
};
let index = 0;
let planted = "";
for (const [family, text] of FACES) {
  for (const size of sizes) {
    const browserWidth = unit(expected.widths[index] ?? NaN, expected.dpr);
    const nativeWidth = unit(actual.widths[index] ?? NaN, actual.dpr);
    const gap = Math.abs(browserWidth - nativeWidth);
    if (Number.isNaN(gap) || gap > tolerance) {
      const line = `${family} ${size}px "${text}": ${browser} ${browserWidth}, native ${nativeWidth} (1/64 device px)`;
      differences.widths.push(line);
      if (index === 0 && isScaled(nativeWidth, browserWidth, 41 / size))
        planted = line;
    }
    for (const inset of [0, 1]) {
      const at = index * 2 + inset;
      const browserLines =
        platform === "ios" ? expected.lines[index * 2] : expected.lines[at];
      if (browserLines == null || browserLines !== actual.lines[at])
        differences.widths.push(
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
    browserBox.length === 0 ||
    browserBox.length !== nativeBox.length ||
    browserBox.some(
      (value, part) => Math.abs(value - (nativeBox[part] ?? 0)) > 1,
    )
  )
    differences.trims.push(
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
    (isFitApproximate ? approximate : differences.fits).push(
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
  if (mine == null || reference == null) {
    differences.structures.push(
      `${style}: not measured in ${[...(mine == null ? ["the app"] : []), ...(reference == null ? [structureBrowser] : [])].join(" or ")}`,
    );
    continue;
  }
  const found = compareStructure([mine], [reference], 1, structureBrowser);
  for (const line of found) differences.structures.push(`${style}: ${line}`);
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
      differences.blocks.push(
        `${style}, ${lineCount} lines, ${name}: native ${got.toFixed(2)}, ${blockBrowser} ${want.toFixed(2)}`,
      );
  }
}
if (approximate.length > 0)
  process.stdout.write(
    `${approximate.join("\n")}\n${approximate.length} text-fit boxes differ from ${fitBrowser}, which only approximates the device\n`,
  );
const known = expectations("text", platform);
let counted = 0;
for (const [section, lines] of Object.entries(differences)) {
  const unexpected = known.judge(section, lines);
  counted += unexpected.length;
  if (isControl && planted !== "" && unexpected.includes(planted))
    process.stdout.write(`control detected: ${section}: ${planted}\n`);
  for (const line of [
    ...lines,
    ...unexpected.filter((line) => !lines.includes(line)),
  ])
    process.stdout.write(`${line}\n`);
}
for (const line of probes)
  process.stdout.write(`${isControl ? "control detected: " : ""}${line}\n`);
counted += probes.length;
for (const line of known.noted) process.stdout.write(`${line}\n`);
process.stdout.write(
  `${index} widths, ${index * 2} wraps, ${trims.length} trim boxes, ${FITS.length} text-fit boxes, and ${STRUCTURES.length} paragraph structures, ${BLOCKS.length} blocks at ${expected.dpr}x against ${browser} (text-fit against ${fitBrowser}), ${counted} differences\n`,
);
process.exitCode = counted > 0 ? 1 : 0;
