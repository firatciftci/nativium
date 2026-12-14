import type { Page } from "playwright-core";
import { Buffer } from "node:buffer";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import type { TextStructure } from "./text-structure.ts";
import { adbPath, emulator } from "./adb.ts";
import { compareStructure, measureStructure } from "./text-structure.ts";

type Rect = { x: number; y: number; width: number; height: number };
type Bitmap = { data: Buffer; width: number; height: number };
type Measure = {
  dpr: number;
  width: number;
  marker: Rect;
  rects: Array<Rect>;
  structure: Array<TextStructure>;
};
type Step = { name: string; page: [number, number]; box: [number, number] };
type Capture = Measure & { png: Buffer };

const root = path.resolve(import.meta.dirname, "..");
const lab = path.join(root, "apps/lab");
const adb = adbPath();
const serial =
  process.env.ANDROID_SERIAL == null
    ? undefined
    : emulator(process.env.ANDROID_SERIAL);
const udid = process.env.SN_SIMULATOR_UDID;
if (serial == null && udid == null)
  throw new Error(
    "run this under heavy.ts with --device so that ANDROID_SERIAL or SN_SIMULATOR_UDID names the device",
  );
const platform = serial == null ? "ios" : "android";
const CHROME = "com.android.chrome";
const CHROME_FLAGS = "/data/local/tmp/chrome-command-line";
const AREA: [number, number] = [340, 330];
const STEPS: Array<Step> = [
  { name: "selected", page: [0, 0], box: [0, 0] },
  { name: "page down", page: [0, 50], box: [0, 0] },
  { name: "page right", page: [30, 0], box: [0, 0] },
  { name: "box down", page: [0, 0], box: [0, 40] },
  { name: "box right", page: [0, 0], box: [60, 0] },
];
const LINE = "Words that run past the right edge of this box";
const SETUP = `(() => {
  document.body.style.margin = "0";
  const style = document.createElement("style");
  style.textContent = \`
    #sn-sel { position: absolute; left: 0; top: 0; width: 900px; height: 2400px; background: white; z-index: 2147483647; font: 20px/40px sans-serif; color: rgb(0 0 0); }
    #sn-sel ::selection { background: rgb(0 0 255); color: rgb(0 0 100); }
    #sn-marker { position: fixed; left: 0; top: 24px; width: 12px; height: 12px; background: rgb(255 0 255); z-index: 2147483647; }
    #sn-sel p { margin: 0; padding: 0 0 0 20px; white-space: nowrap; }
    #sn-box { margin: 0 0 0 20px; width: 260px; height: 170px; overflow: auto; scrollbar-width: none; white-space: nowrap; border: 0; }
    #sn-box::-webkit-scrollbar { display: none; }
  \`;
  document.head.append(style);
  const host = document.createElement("div");
  host.id = "sn-sel";
  host.innerHTML = '<div style="height: 60px"></div><p id="sn-text">Select these words on the page</p><div id="sn-box">' + ${JSON.stringify(`<div>${LINE}</div>`)}.repeat(8) + '</div>';
  document.body.append(host);
  const marker = document.createElement("div");
  marker.id = "sn-marker";
  document.body.append(marker);
})()`;
const SELECT = `(() => {
  const range = document.createRange();
  range.setStart(document.getElementById("sn-text").firstChild, 7);
  range.setEnd(document.getElementById("sn-box").children[2].firstChild, 14);
  globalThis.__snRange = range;
  const selection = document.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  return "selected";
})()`;
const WORD = `(() => {
  const range = document.createRange();
  range.setStart(document.getElementById("sn-text").firstChild, 7);
  range.setEnd(document.getElementById("sn-text").firstChild, 12);
  const r = range.getBoundingClientRect();
  return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)];
})()`;
const MEASURE = `JSON.stringify((() => {
  const box = (r) => ({ x: r.x, y: r.y, width: r.width, height: r.height });
  return {
    dpr: devicePixelRatio,
    width: innerWidth,
    marker: box(document.getElementById("sn-marker").getBoundingClientRect()),
    rects: [...globalThis.__snRange.getClientRects()].filter((r) => r.width > 0).map(box),
    structure: JSON.parse(${measureStructure("#sn-text, #sn-box > div", "#sn-marker")}),
  };
})())`;

function scrolling(step: Step): string {
  return `(() => {
    window.scrollTo(${step.page[0]}, ${step.page[1]});
    document.getElementById("sn-box").scrollTo(${step.box[0]}, ${step.box[1]});
    return [scrollX, scrollY];
  })()`;
}

function output(command: string, args: Array<string>): string {
  return execFileSync(command, args, {
    encoding: "utf8",
    maxBuffer: 1 << 28,
  }).trim();
}

function quietly(args: Array<string>): void {
  try {
    execFileSync("xcrun", args, { stdio: "ignore" });
  } catch {}
}

function shell(...args: Array<string>): string {
  return output(adb, ["-s", serial ?? "", "shell", ...args]);
}

function screen(): Buffer {
  if (platform === "android")
    return execFileSync(
      adb,
      ["-s", serial ?? "", "exec-out", "screencap", "-p"],
      { maxBuffer: 1 << 28 },
    );
  const file = path.join(tmpdir(), `sn-selection-${process.pid}.png`);
  output("xcrun", [
    "simctl",
    "io",
    udid ?? "",
    "screenshot",
    "--type=png",
    file,
  ]);
  return readFileSync(file);
}

async function decode(page: Page, png: Buffer): Promise<Bitmap> {
  const [width, height, base64] = await page.evaluate(async (encoded) => {
    const bytes = Uint8Array.from(
      atob(encoded),
      (char) => char.codePointAt(0) ?? 0,
    );
    const bitmap = await createImageBitmap(
      new Blob([bytes], { type: "image/png" }),
    );
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d");
    if (context == null) throw new Error("no 2d context");
    context.drawImage(bitmap, 0, 0);
    let binary = "";
    for (const byte of context.getImageData(0, 0, bitmap.width, bitmap.height)
      .data)
      binary += String.fromCodePoint(byte);
    return [bitmap.width, bitmap.height, btoa(binary)] as const;
  }, png.toString("base64"));
  return { width, height, data: Buffer.from(base64, "base64") };
}

function origin(image: Bitmap): [number, number] {
  for (let at = 0; at < image.data.length; at += 4)
    if (
      (image.data[at] ?? 0) > 240 &&
      (image.data[at + 1] ?? 255) < 15 &&
      (image.data[at + 2] ?? 0) > 240
    )
      return [(at / 4) % image.width, Math.floor(at / 4 / image.width)];
  return [0, 0];
}

type Kind = "highlight" | "glyph" | "other";

function kinds(image: Bitmap, dpr: number): Array<Array<Kind>> {
  const [ox, oy] = origin(image);
  const width = Math.round(AREA[0] * dpr);
  const height = Math.round(AREA[1] * dpr);
  const rows: Array<Array<Kind>> = [];
  for (let y = 0; y < height; y++) {
    const row: Array<Kind> = [];
    for (let x = 0; x < width; x++) {
      const at = ((oy + y) * image.width + ox + x) * 4;
      const [r = 255, g = 255, b = 255] = image.data.subarray(at, at + 3);
      const isBlue = r < 40 && g < 40 && b > 80;
      row.push(isBlue ? (b < 200 ? "glyph" : "highlight") : "other");
    }
    rows.push(row);
  }
  return rows;
}

function isPainted(rows: Array<Array<Kind>>, x: number, y: number): boolean {
  return (rows[y]?.[x] ?? "other") !== "other";
}

function isNear(
  rows: Array<Array<Kind>>,
  x: number,
  y: number,
  isWanted: boolean,
): boolean {
  for (const dy of [-1, 0, 1])
    for (const dx of [-1, 0, 1])
      if (isPainted(rows, x + dx, y + dy) === isWanted) return true;
  return false;
}

function isWrong(
  actual: Array<Array<Kind>>,
  x: number,
  y: number,
  isWanted: boolean,
): boolean {
  return (
    isWanted !== isPainted(actual, x, y) && !isNear(actual, x, y, isWanted)
  );
}

function compare(expected: Array<Array<Kind>>, actual: Array<Array<Kind>>) {
  let wrong = 0;
  let total = 0;
  const glyphs = { expected: 0, actual: 0 };
  for (const [y, row] of expected.entries())
    for (const [x, kind] of row.entries()) {
      if (kind !== "other") total++;
      if (kind === "glyph") glyphs.expected++;
      if (actual[y]?.[x] === "glyph") glyphs.actual++;
      if (isWrong(actual, x, y, kind !== "other")) wrong++;
    }
  return { wrong, total, glyphs };
}

function relative(capture: Capture): Array<Rect> {
  return capture.rects.map((rect) => ({
    ...rect,
    x: rect.x - capture.marker.x,
    y: rect.y - capture.marker.y,
  }));
}

function drift(mine: Array<Rect>, theirs: Array<Rect>): number {
  if (mine.length !== theirs.length) return Infinity;
  let most = 0;
  for (const [at, rect] of theirs.entries()) {
    const other = mine[at];
    if (other == null) continue;
    for (const key of ["x", "y", "width", "height"] as const)
      most = Math.max(most, Math.abs(rect[key] - other[key]));
  }
  return most;
}

const server = createServer((_request, response) => {
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.end(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, minimum-scale=1"><body style="margin: 0"><script>${SETUP}</script>`,
  );
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
const port = typeof address === "object" && address != null ? address.port : 0;
const base = `http://127.0.0.1:${port}`;

async function browserSteps(
  page: Page,
  shot: () => Promise<Buffer>,
): Promise<Array<Capture>> {
  await page.evaluate(SELECT);
  const out: Array<Capture> = [];
  for (const step of STEPS) {
    await page.evaluate(scrolling(step));
    await delay(800);
    const measured = JSON.parse(
      await page.evaluate<string>(MEASURE),
    ) as Measure;
    out.push({ ...measured, png: await shot() });
  }
  return out;
}

async function closeOthers(forward: string, url: string): Promise<void> {
  const endpoint = `http://127.0.0.1:${forward}/json`;
  const response = await fetch(`${endpoint}/list`);
  const tabs = (await response.json()) as Array<{
    id: string;
    url: string;
    type: string;
  }>;
  for (const tab of tabs)
    if (tab.type === "page" && tab.url !== url)
      await fetch(`${endpoint}/close/${tab.id}`);
}

async function chrome(): Promise<Array<Capture>> {
  shell(
    `echo '_ --disable-fre --no-default-browser-check --no-first-run' > ${CHROME_FLAGS}`,
  );
  shell("am", "set-debug-app", "--persistent", CHROME);
  const forward = output(adb, [
    "-s",
    serial ?? "",
    "forward",
    "tcp:0",
    "localabstract:chrome_devtools_remote",
  ]);
  try {
    shell("am", "force-stop", CHROME);
    const url = `${base}/selection-${Date.now()}`;
    shell("am", "start", "-a", "android.intent.action.VIEW", "-d", url, CHROME);
    const deadline = Date.now() + 90_000;
    for (;;) {
      try {
        await closeOthers(forward, url);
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
            await delay(2000);
            return await browserSteps(tab, async () => screen());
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
    shell("am", "force-stop", CHROME);
    shell("am", "clear-debug-app");
    shell("rm", "-f", CHROME_FLAGS);
    output(adb, ["-s", serial ?? "", "forward", "--remove", `tcp:${forward}`]);
  }
}

async function oracle(dpr: number, width: number): Promise<Array<Capture>> {
  const browser = await chromium.launch({
    args: [`--force-device-scale-factor=${dpr}`],
  });
  try {
    const page = await browser.newPage({
      viewport: { width, height: 700 },
      screen: { width, height: 700 },
      deviceScaleFactor: 0,
      isMobile: true,
      hasTouch: true,
    });
    await page.goto(`${base}/oracle`);
    await delay(1000);
    const session = await page.context().newCDPSession(page);
    return await browserSteps(page, async () => {
      const { data } = await session.send("Page.captureScreenshot", {
        format: "png",
      });
      return Buffer.from(data, "base64");
    });
  } finally {
    await browser.close();
  }
}

function drive(devPort: number, op: string, ...args: Array<string>): string {
  return output("pnpm", [
    "--dir",
    lab,
    "nativium",
    "drive",
    op,
    "--on",
    platform,
    "--port",
    String(devPort),
    "--",
    ...args,
  ]);
}

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const bound = probe.address();
  probe.close();
  return typeof bound === "object" && bound != null ? bound.port : 0;
}

async function native(): Promise<Array<Capture>> {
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
  const ended: { code: number | null } = { code: null };
  dev.on("exit", (code) => {
    ended.code = code ?? 1;
  });
  try {
    const deadline = Date.now() + 300_000;
    for (;;) {
      await delay(3000);
      if (ended.code != null)
        throw new Error(
          `nativium dev exited with code ${ended.code} before serving`,
        );
      try {
        drive(devPort, "eval", SETUP);
        break;
      } catch (error) {
        if (Date.now() > deadline) throw error;
      }
    }
    await delay(2000);
    drive(devPort, "eval", SELECT);
    const out: Array<Capture> = [];
    let at = { page: [0, 0], box: [0, 0] };
    for (const step of STEPS) {
      const page = [
        step.page[0] - (at.page[0] ?? 0),
        step.page[1] - (at.page[1] ?? 0),
      ];
      const box = [
        step.box[0] - (at.box[0] ?? 0),
        step.box[1] - (at.box[1] ?? 0),
      ];
      if (page.some((value) => value !== 0))
        drive(devPort, "scroll", "html", ...page.map(String));
      if (box.some((value) => value !== 0))
        drive(devPort, "scroll", "#sn-box", ...box.map(String));
      at = step;
      await delay(1200);
      const measured = JSON.parse(
        JSON.parse(drive(devPort, "eval", MEASURE)) as string,
      ) as Measure;
      out.push({ ...measured, png: screen() });
    }
    drive(
      devPort,
      "eval",
      `${scrolling({ name: "reset", page: [0, 0], box: [0, 0] })}; document.getSelection().removeAllRanges()`,
    );
    await delay(800);
    const word = JSON.parse(drive(devPort, "eval", WORD)) as Array<number>;
    drive(devPort, "drag", ...[...word, ...word, 900].map(String));
    await delay(1500);
    process.stdout.write(
      `long press selected ${drive(devPort, "eval", "document.getSelection().toString()")}\n`,
    );
    writeFileSync(
      path.join(tmpdir(), `device-selection-${platform}-handles-0.png`),
      screen(),
    );
    drive(devPort, "scroll", "html", "0", "50");
    await delay(1200);
    writeFileSync(
      path.join(tmpdir(), `device-selection-${platform}-handles-1.png`),
      screen(),
    );
    return out;
  } finally {
    try {
      if (dev.pid != null) process.kill(-dev.pid);
    } catch {}
  }
}

let expected: Array<Capture>;
let actual: Array<Capture>;
const reference = platform === "android" ? "Chrome" : "Chromium";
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
  actual = await native();
  const first = actual[0];
  if (first == null) throw new Error("no native captures");
  expected =
    platform === "android"
      ? await chrome()
      : await oracle(first.dpr, Math.round(first.width));
} finally {
  server.close();
  if (platform === "ios") quietly(["simctl", "shutdown", udid ?? ""]);
}

const browser = await chromium.launch();
let isFailed = false;
try {
  const page = await browser.newPage();
  for (const [index, step] of STEPS.entries()) {
    const want = expected[index];
    const got = actual[index];
    if (want == null || got == null) continue;
    const saved = path.join(tmpdir(), `device-selection-${platform}-${index}`);
    writeFileSync(`${saved}-expected.png`, want.png);
    writeFileSync(`${saved}-actual.png`, got.png);
    const [mine, theirs] = [relative(got), relative(want)];
    const moved = drift(mine, theirs);
    const result = compare(
      kinds(await decode(page, want.png), got.dpr),
      kinds(await decode(page, got.png), got.dpr),
    );
    const { expected: theirGlyphs, actual: myGlyphs } = result.glyphs;
    const ratio = theirGlyphs === 0 ? 1 : myGlyphs / theirGlyphs;
    const text = compareStructure(got.structure, want.structure);
    const isOk =
      moved <= 1 && result.wrong <= result.total * 0.01 && text.length === 0;
    if (!isOk) isFailed = true;
    process.stdout.write(
      `${step.name}: ${isOk ? "ok" : "DIFFERS"}; ${mine.length}/${theirs.length} rects, drift ${moved.toFixed(2)}px; ${result.wrong} wrong of ${result.total} highlight pixels; selected glyph ink ${ratio.toFixed(2)}x; ${text.length} text structure differences (${saved}-*.png)\n`,
    );
    for (const line of text.slice(0, 8)) process.stdout.write(`  ${line}\n`);
  }
  process.stdout.write(`native against ${reference} at ${actual[0]?.dpr}x\n`);
} finally {
  await browser.close();
}
if (isFailed) process.exitCode = 1;
