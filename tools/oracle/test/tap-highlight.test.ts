import { Buffer } from "node:buffer";
import { afterAll, describe, expect, it } from "vitest";
import { renderFixture, startOracle } from "./harness.ts";

const FIXTURE = "TapHighlight";

const CASES = [
  ".link",
  ".wrapped",
  ".pointer",
  ".inner",
  ".listened",
  ".nested",
  ".field",
  ".contained",
  ".inside",
  ".clear",
  ".tinted",
  ".button",
  ".spill",
  ".rounded",
];

type Rect = { x: number; y: number; width: number; height: number };
type Box = [number, number, number, number];
type Pixels = { width: number; height: number; data: Buffer };
type Seen = {
  box: Box;
  mask: string;
  pixel: Array<number>;
  under: Array<number>;
} | null;

const oracle = await startOracle();
const { page } = oracle;
const cdp = await page.context().newCDPSession(page);

afterAll(async () => {
  await oracle.close();
});

async function capture(): Promise<string> {
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
  return data;
}

async function decode(pngs: Array<string>): Promise<Array<Pixels>> {
  const encoded = await page.evaluate(
    async (sources) =>
      Promise.all(
        sources.map(async (base64) => {
          const bytes = Uint8Array.from(
            atob(base64),
            (char) => char.codePointAt(0) ?? 0,
          );
          const bitmap = await createImageBitmap(
            new Blob([bytes], { type: "image/png" }),
          );
          const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
          const context = canvas.getContext("2d");
          if (context == null) throw new Error("no 2d context");
          context.drawImage(bitmap, 0, 0);
          const { data } = context.getImageData(
            0,
            0,
            bitmap.width,
            bitmap.height,
          );
          let binary = "";
          for (const byte of data) binary += String.fromCodePoint(byte);
          return {
            width: bitmap.width,
            height: bitmap.height,
            data: btoa(binary),
          };
        }),
      ),
    pngs,
  );
  return encoded.map(({ width, height, data }) => ({
    width,
    height,
    data: Buffer.from(data, "base64"),
  }));
}

function isChanged(a: Pixels, b: Pixels, x: number, y: number): boolean {
  const index = (y * a.width + x) * 4;
  return [0, 1, 2].some(
    (channel) => a.data[index + channel] !== b.data[index + channel],
  );
}

function changedBox(a: Pixels, b: Pixels): Box | null {
  let box: Box | null = null;
  for (let y = 0; y < a.height; y++) {
    for (let x = 0; x < a.width; x++) {
      if (!isChanged(a, b, x, y)) continue;
      box =
        box == null
          ? [x, y, x + 1, y + 1]
          : [
              Math.min(box[0], x),
              Math.min(box[1], y),
              Math.max(box[2], x + 1),
              Math.max(box[3], y + 1),
            ];
    }
  }
  return box;
}

async function settled(): Promise<string> {
  let last = await capture();
  for (let attempt = 0; attempt < 60; attempt++) {
    await page.waitForTimeout(50);
    const next = await capture();
    if (next === last) return next;
    last = next;
  }
  throw new Error("the page never stopped changing");
}

async function highlighted(
  before: string,
  deadline: number,
): Promise<string | null> {
  let shown: string | null = null;
  while (Date.now() < deadline) {
    const shot = await capture();
    if (shot !== before && shot === shown) return shot;
    shown = shot === before ? null : shot;
  }
  return null;
}

async function chromium(point: { x: number; y: number }): Promise<Seen> {
  const before = await settled();
  const tap = cdp.send("Input.synthesizeTapGesture", {
    x: point.x,
    y: point.y,
    duration: 700,
    gestureSourceType: "touch",
  });
  const held = await highlighted(before, Date.now() + 650);
  await tap;
  if (held == null) return null;
  const [a, b] = await decode([before, held]);
  if (a == null || b == null) return null;
  const box = changedBox(a, b);
  if (box == null) return null;
  let mask = "";
  for (let y = box[1]; y < box[3]; y++) {
    for (let x = box[0]; x < box[2]; x++)
      mask += isChanged(a, b, x, y) ? "1" : "0";
  }
  const index = (Math.floor((box[1] + box[3]) / 2) * a.width + box[0] + 1) * 4;
  return {
    box,
    mask,
    pixel: [...b.data.subarray(index, index + 3)],
    under: [...a.data.subarray(index, index + 3)],
  };
}

function covers(
  rects: Array<Rect>,
  radius: number,
  x: number,
  y: number,
): boolean | null {
  for (const rect of rects) {
    const [right, bottom] = [rect.x + rect.width, rect.y + rect.height];
    if (x + 1 <= rect.x || x >= right || y + 1 <= rect.y || y >= bottom)
      continue;
    const isCorner =
      [rect.x, right - 1].some((edge) => Math.abs(x - edge) < radius) &&
      [rect.y, bottom - 1].some((edge) => Math.abs(y - edge) < radius);
    return isCorner ? null : true;
  }
  return false;
}

describe("-webkit-tap-highlight-color", () => {
  it("highlights the node Chromium picks, with its rects, radius, and color", async () => {
    await oracle.open(FIXTURE);
    const points = await page.evaluate(
      (selectors) =>
        selectors.map((selector) => {
          const rect = document.querySelector(selector)?.getClientRects()[0];
          return rect == null
            ? { x: 0, y: 0 }
            : { x: rect.x + 2, y: rect.y + rect.height / 2 };
        }),
      CASES,
    );
    const expected: Array<Seen> = [];
    for (const point of points) expected.push(await chromium(point));
    const app = await renderFixture(FIXTURE, { viewport: oracle.viewport });
    const results = CASES.map((selector, index) => {
      const point = points[index] ?? { x: 0, y: 0 };
      const seen = expected[index] ?? null;
      const highlight = app.tapHighlightAt(point.x, point.y);
      if (seen == null || highlight == null)
        return {
          selector,
          chromium: seen != null,
          nativium: highlight != null,
        };
      const radius = highlight.radii[0] ?? 0;
      const [left, top, right, bottom] = seen.box;
      let wrong = 0;
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          const inside = covers(highlight.rects, radius, x, y);
          if (
            inside != null &&
            inside !==
              (seen.mask[(y - top) * (right - left) + x - left] === "1")
          )
            wrong++;
        }
      }
      const xs = highlight.rects.flatMap((rect) => [
        rect.x,
        rect.x + rect.width,
      ]);
      const ys = highlight.rects.flatMap((rect) => [
        rect.y,
        rect.y + rect.height,
      ]);
      const [r, g, b, a] = highlight.color;
      const blend = [r, g, b].map((channel, at) =>
        Math.round((seen.under[at] ?? 0) * (1 - a) + 255 * channel * a),
      );
      return {
        selector,
        box:
          [
            Math.min(...xs),
            Math.min(...ys),
            Math.max(...xs),
            Math.max(...ys),
          ].join(" ") === seen.box.join(" "),
        wrong,
        color: blend.every(
          (channel, at) => Math.abs(channel - (seen.pixel[at] ?? 0)) <= 2,
        ),
      };
    });
    await app.destroy();
    const wanted = results.map((result) =>
      "wrong" in result
        ? { ...result, box: true, wrong: 0, color: true }
        : { ...result, nativium: result.chromium },
    );
    expect(results).toEqual(wanted);
  }, 90_000);
});
