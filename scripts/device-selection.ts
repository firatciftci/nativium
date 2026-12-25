import type { Page } from "playwright-core";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import type { Op } from "#core/dev/protocol";
import type { Dev } from "./device.ts";
import type { TextStructure } from "./text-structure.ts";
import { adbPath, emulator, prepareChrome, releaseChrome } from "./adb.ts";
import { isEarlyStart } from "./device-plants.ts";
import {
  isEventually,
  LAB_READY,
  screenshot,
  startDev,
  target,
} from "./device.ts";
import { expectations } from "./expectations.ts";
import { leased, simctl } from "./simctl.ts";
import { compareStructure, measureStructure } from "./text-structure.ts";

type Rect = { x: number; y: number; width: number; height: number };
type Bitmap = { data: Buffer; width: number; height: number };
type Measure = {
  dpr: number;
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
const udid = leased(process.env.SN_SIMULATOR_UDID);
if (serial == null && udid == null)
  throw new Error(
    "run this through pnpm device so that ANDROID_SERIAL or SN_SIMULATOR_UDID names the device",
  );
const platform = serial == null ? "ios" : "android";
const isControl = process.env.NATIVIUM_DEVICE_CONTROL === "selection";
const CHROME = "com.android.chrome";
const SAFARI = "com.apple.mobilesafari";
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
    #sn-sel { position: absolute; left: 0; top: env(safe-area-inset-top); width: 900px; height: 2400px; background: white; z-index: 2147483647; font: 20px/40px sans-serif; color: rgb(0 0 0); }
    #sn-sel ::selection { background: rgb(0 0 255); color: rgb(0 0 100); }
    #sn-marker { position: fixed; left: 0; top: calc(24px + env(safe-area-inset-top)); width: 12px; height: 12px; background: rgb(255 0 255); z-index: 2147483647; }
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
    marker: box(document.getElementById("sn-marker").getBoundingClientRect()),
    rects: [...globalThis.__snRange.getClientRects()].filter((r) => r.width > 0).map(box),
    structure: JSON.parse(${measureStructure("#sn-text, #sn-box > div", "#sn-marker")}),
  };
})())`;

const NESTED = `(() => {
  const line = (id) => '<p id="' + id + '">' + ${JSON.stringify(LINE)} + '</p>';
  const box = (id, height, inside) => '<div id="' + id + '" style="overflow: auto; height: ' + height + 'px">' + inside + '</div>';
  document.getElementById("sn-sel").innerHTML = '<div style="height: 60px"></div>' +
    box("sn-outer", 320, line("sn-first") + box("sn-middle", 200, line("sn-second") + box("sn-inner", 80, line("sn-third").repeat(6)) + line("sn-fourth").repeat(6)) + line("sn-fifth").repeat(6));
  const range = document.createRange();
  range.setStart(document.getElementById("sn-first").firstChild, 6);
  range.setEnd(document.getElementById("sn-third").firstChild, 10);
  document.getSelection().removeAllRanges();
  document.getSelection().addRange(range);
  return "nested";
})()`;
const SMOOTH = `(() => {
  const middle = document.getElementById("sn-middle");
  const started = performance.now();
  const step = () => {
    middle.scrollTo(0, Math.min(20, (performance.now() - started) / 200));
    if (middle.scrollTop < 20) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return "scrolling";
})()`;
const MOVES: Array<{ name: string; from: string; isHidden: boolean }> = [
  { name: "a finger on the outer scroller", from: "sn-first", isHidden: false },
  {
    name: "a finger on the middle scroller",
    from: "sn-second",
    isHidden: true,
  },
  { name: "a finger on the inner scroller", from: "sn-third", isHidden: true },
];
const CLIPS = [
  { name: "handles inside a scroller", by: 0, isShown: true },
  { name: "handles cut by the scroller", by: 60, isShown: true },
  { name: "handles scrolled out", by: 20, isShown: false },
];

function scrolling(step: Step): string {
  return `(() => {
    window.scrollTo(${step.page[0]}, ${step.page[1]});
    document.getElementById("sn-box").scrollTo(${step.box[0]}, ${step.box[1]});
    return [scrollX, scrollY];
  })()`;
}

function output(args: Array<string>): string {
  return execFileSync(adb, args, {
    encoding: "utf8",
    maxBuffer: 1 << 28,
  }).trim();
}

function quietly(args: Array<string>): void {
  try {
    simctl(args);
  } catch {}
}

function shell(...args: Array<string>): string {
  return output(["-s", serial ?? "", "shell", ...args]);
}

function screen(): Buffer {
  return screenshot(target());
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

type Kind = "highlight" | "glyph" | "handle" | "other";

function kindOf(r: number, g: number, b: number): Kind {
  if (platform === "android") {
    if (r >= 40 || g >= 40 || b <= 80) return "other";
    return b < 200 ? "glyph" : "highlight";
  }
  if (b - r > 90) return "handle";
  if (b - r < 35) return "other";
  return r < 40 ? "glyph" : "highlight";
}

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
      row.push(kindOf(r, g, b));
    }
    rows.push(row);
  }
  return rows;
}

function isPainted(rows: Array<Array<Kind>>, x: number, y: number): boolean {
  return (rows[y]?.[x] ?? "other") !== "other";
}

function isHandle(rows: Array<Array<Kind>>, x: number, y: number): boolean {
  return [-4, 0, 4].some((dy) =>
    [-4, 0, 4].some((dx) => rows[y + dy]?.[x + dx] === "handle"),
  );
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
      if (isHandle(expected, x, y)) continue;
      total += Number(kind !== "other");
      glyphs.expected += Number(kind === "glyph");
      glyphs.actual += Number(actual[y]?.[x] === "glyph");
      wrong += Number(isWrong(actual, x, y, kind !== "other"));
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

const moves: Array<{
  name: string;
  isHidden: boolean;
  outer: Rect;
  png: Buffer;
}> = [];
const clips: Array<{ name: string; isShown: boolean; box: Rect; png: Buffer }> =
  [];
const asked: Array<string> = [];
const answers: Array<(text: string) => void> = [];
const POLL = `<script>
  setInterval(async () => {
    const script = await (await fetch("/ask")).text();
    if (script === "") return;
    const body = String((0, eval)(script));
    await fetch("/answer", { method: "POST", body });
  }, 100);
</script>`;

const server = createServer((request, response) => {
  if (request.url === "/ask") {
    response.end(asked.shift() ?? "");
    return;
  }
  if (request.url === "/answer") {
    const chunks: Array<Buffer> = [];
    request.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    request.on("end", () => {
      response.end();
      answers.shift()?.(Buffer.concat(chunks).toString("utf8"));
    });
    return;
  }
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.end(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, minimum-scale=1"><body style="margin: 0"><script>${SETUP}</script>${platform === "ios" ? POLL : ""}`,
  );
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
const port = typeof address === "object" && address != null ? address.port : 0;
const base = `http://127.0.0.1:${port}`;

async function browserSteps(
  evaluate: (script: string) => Promise<string>,
): Promise<Array<Capture>> {
  await evaluate(SELECT);
  const out: Array<Capture> = [];
  for (const step of STEPS) {
    await evaluate(scrolling(step));
    await delay(800);
    const measured = JSON.parse(await evaluate(MEASURE)) as Measure;
    out.push({ ...measured, png: screen() });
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
  prepareChrome(serial, CHROME);
  const forward = output([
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
            return await browserSteps(async (script) =>
              tab.evaluate<string>(script),
            );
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
    releaseChrome(serial);
    output(["-s", serial ?? "", "forward", "--remove", `tcp:${forward}`]);
  }
}

async function ask(script: string): Promise<string> {
  const reply = new Promise<string>((resolve, reject) => {
    answers.push(resolve);
    setTimeout(() => {
      reject(new Error("Safari sent no answer within 90 s"));
    }, 90_000).unref();
  });
  asked.push(script);
  return reply;
}

async function safari(): Promise<Array<Capture>> {
  simctl(["openurl", udid ?? "", `${base}/safari-${Date.now()}`]);
  try {
    await ask("document.readyState");
    await delay(2000);
    return await browserSteps(ask);
  } finally {
    quietly(["terminate", udid ?? "", SAFARI]);
  }
}

async function drive(
  dev: Dev,
  op: Op,
  ...args: Array<string>
): Promise<string> {
  return dev.driveText(op, args);
}

async function rectOf(dev: Dev, id: string): Promise<Rect> {
  const answer = await drive(
    dev,
    "eval",
    `JSON.stringify(document.getElementById("${id}").getBoundingClientRect())`,
  );
  return JSON.parse(JSON.parse(answer) as string) as Rect;
}

async function clipped(dev: Dev): Promise<void> {
  await drive(dev, "scroll", "html", "0", "-50");
  await delay(1200);
  const box = await rectOf(dev, "sn-box");
  const [x, y] = [box.x + 80, box.y + 60];
  await drive(dev, "drag", ...[x, y, x, y, 900].map(String));
  for (const { name, by, isShown } of CLIPS) {
    if (by > 0) await drive(dev, "scroll", "#sn-box", "0", String(by));
    await delay(1500);
    clips.push({ name, isShown, box, png: screen() });
  }
}

async function nested(dev: Dev): Promise<void> {
  await drive(dev, "eval", NESTED);
  await delay(1200);
  const outer = await rectOf(dev, "sn-outer");
  const shoot = (name: string, isHidden: boolean) => {
    moves.push({ name, isHidden, outer, png: screen() });
  };
  shoot("nested scrollers at rest", false);
  for (const { name, from, isHidden } of MOVES) {
    const line = await rectOf(dev, from);
    const [x, y] = [line.x + 30, line.y + 30];
    const drag = drive(dev, "drag", ...[x, y, x, y - 20, 5000].map(String));
    await delay(1500);
    shoot(`${name}, moving`, isHidden);
    await drag;
    await delay(5000);
    shoot(`${name}, lifted`, false);
  }
  await drive(dev, "eval", SMOOTH);
  await delay(1500);
  shoot("a script that scrolls the middle scroller", false);
}

async function native(): Promise<Array<Capture>> {
  const dev = await startDev(lab, {
    launch: [platform],
    on: serial ?? udid ?? "",
    ready: LAB_READY,
  });
  try {
    if (
      !(await isEventually(async () => {
        await drive(dev, "eval", SETUP);
        return true;
      }, 300_000))
    )
      throw new Error("the lab never ran the selection setup");
    await delay(2000);
    await drive(
      dev,
      "eval",
      isControl ? SELECT.replace("firstChild, 7)", "firstChild, 1)") : SELECT,
    );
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
        await drive(dev, "scroll", "html", ...page.map(String));
      if (box.some((value) => value !== 0))
        await drive(dev, "scroll", "#sn-box", ...box.map(String));
      at = step;
      await delay(1200);
      const measured = JSON.parse(
        JSON.parse(await drive(dev, "eval", MEASURE)) as string,
      ) as Measure;
      out.push({ ...measured, png: screen() });
    }
    await drive(
      dev,
      "eval",
      `${scrolling({ name: "reset", page: [0, 0], box: [0, 0] })}; document.getSelection().removeAllRanges()`,
    );
    await delay(800);
    const word = JSON.parse(await drive(dev, "eval", WORD)) as Array<number>;
    await drive(dev, "drag", ...[...word, ...word, 900].map(String));
    await delay(1500);
    process.stdout.write(
      `long press selected ${await drive(dev, "eval", "document.getSelection().toString()")}\n`,
    );
    writeFileSync(
      path.join(tmpdir(), `device-selection-${platform}-handles-0.png`),
      screen(),
    );
    await drive(dev, "scroll", "html", "0", "50");
    await delay(1200);
    writeFileSync(
      path.join(tmpdir(), `device-selection-${platform}-handles-1.png`),
      screen(),
    );
    if (platform === "ios") {
      await clipped(dev);
      await nested(dev);
    }
    return out;
  } finally {
    await dev.close();
  }
}

let expected: Array<Capture>;
let actual: Array<Capture>;
const reference = platform === "android" ? "Chrome" : "Safari";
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
    output(["-s", serial ?? "", "reverse", `tcp:${port}`, `tcp:${port}`]);
  actual = await native();
  expected = platform === "android" ? await chrome() : await safari();
} finally {
  server.close();
  server.closeAllConnections();
  if (platform === "ios") quietly(["shutdown", udid ?? ""]);
}

const browser = await chromium.launch();
const known = expectations("selection", platform);
let failures = 0;
try {
  const page = await browser.newPage();
  for (const [index, step] of STEPS.entries()) {
    const want = expected[index];
    const got = actual[index];
    if (want == null || got == null)
      throw new Error(`${step.name}: not captured`);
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
    const lines = [
      ...(moved > 1 ? ["drift over 1px"] : []),
      ...(result.wrong > result.total * 0.01
        ? ["highlight differs in over 1% of pixels"]
        : []),
      ...text,
    ];
    const counted = known.judge(step.name, lines);
    failures += counted.length;
    if (
      isControl &&
      counted.includes("drift over 1px") &&
      isEarlyStart(mine, theirs, 24)
    )
      process.stdout.write(
        `control detected: ${step.name}: the selection starts ${((theirs[0]?.x ?? 0) - (mine[0]?.x ?? 0)).toFixed(1)} px early and ends where it should\n`,
      );
    process.stdout.write(
      `${step.name}: ${lines.length === 0 ? "ok" : "DIFFERS"}; ${mine.length}/${theirs.length} rects, drift ${moved.toFixed(2)}px; ${result.wrong} wrong of ${result.total} highlight pixels; selected glyph ink ${ratio.toFixed(2)}x; ${text.length} text structure differences (${saved}-*.png)\n`,
    );
    for (const line of [
      ...lines.slice(0, 8),
      ...counted.filter((line) => !lines.includes(line)),
    ])
      process.stdout.write(`  ${line}\n`);
  }
  const dpr = actual[0]?.dpr ?? 1;
  for (const [index, { name, isHidden, outer, png }] of moves.entries()) {
    const image = await decode(page, png);
    writeFileSync(
      path.join(tmpdir(), `device-selection-ios-nested-${index}.png`),
      png,
    );
    let ink = 0;
    for (let y = outer.y * dpr; y < (outer.y + 120) * dpr; y++)
      for (let x = 0; x < AREA[0] * dpr; x++) {
        const at = (Math.floor(y) * image.width + Math.floor(x)) * 4;
        const [r = 255, g = 255, b = 255] = image.data.subarray(at, at + 3);
        if (kindOf(r, g, b) !== "other") ink++;
      }
    const isShown = ink > 1000;
    const lines =
      isShown === isHidden
        ? [`the highlight is ${isShown ? "shown" : "hidden"}`]
        : [];
    failures += known.judge(name, lines).length;
    process.stdout.write(
      `${name}: ${lines[0] ?? "ok"} (${ink} highlight pixels)\n`,
    );
  }
  for (const [index, { name, isShown, box, png }] of clips.entries()) {
    const image = await decode(page, png);
    writeFileSync(
      path.join(tmpdir(), `device-selection-ios-clip-${index}.png`),
      png,
    );
    const ink = { inside: 0, outside: 0 };
    for (let y = 0; y < (box.y + box.height + 60) * dpr; y++)
      for (let x = 0; x < AREA[0] * dpr; x++) {
        const at = (y * image.width + x) * 4;
        const [r = 255, g = 255, b = 255] = image.data.subarray(at, at + 3);
        if (kindOf(r, g, b) !== "handle") continue;
        const isInside =
          y >= box.y * dpr - 1 && y <= (box.y + box.height) * dpr + 1;
        ink[isInside ? "inside" : "outside"]++;
      }
    const lines = [
      ...(ink.outside > 0 ? ["a handle is drawn outside its scroller"] : []),
      ...(ink.inside > 0 === isShown
        ? []
        : [`the handles are ${isShown ? "hidden" : "shown"}`]),
    ];
    failures += known.judge(name, lines).length;
    process.stdout.write(
      `${name}: ${lines.join(", ") || "ok"} (${ink.inside} handle pixels inside, ${ink.outside} outside)\n`,
    );
  }
  for (const line of known.noted) process.stdout.write(`${line}\n`);
  process.stdout.write(`native against ${reference} at ${actual[0]?.dpr}x\n`);
} finally {
  await browser.close();
}
process.exitCode = failures > 0 ? 1 : 0;
