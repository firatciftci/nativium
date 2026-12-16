import "#window";
import type { SNElement } from "@nativium/core/internal/renderer";
import { internals, nodeIdOf, own } from "@nativium/core/internal/headless";
import { render } from "@nativium/svelte/headless";
import { Buffer } from "node:buffer";
import path from "node:path";
import { afterAll, expect } from "vitest";
import type { Image } from "#pixels";
import { fixtureNames } from "#fixtures";
import { exactMismatch, mismatch } from "#pixels";
import { SVG_PIXEL_DIFFERENCES } from "#properties";
import { isolatedFixture, sharded, startOracle } from "./harness.ts";

const SCALE = Number(
  /^svg-(\d+(?:\.\d+)?)\.\d+\.test\.ts$/.exec(
    path.basename(expect.getState().testPath ?? ""),
  )?.[1] ?? 3,
);
const HTML_PIXELS = new Set([
  "BorderDashes",
  "BorderDashesRounded",
  "BoxDecorationBreak",
  "BorderStripes",
  "BrokenImages",
  "CollapsedBorderPaint",
  "ClipPathHtml",
  "ClipRect",
  "FilterHtml",
  "FirstLinePaint",
  "FontSynthesis",
  "FontVariants",
  "FragmentSnap",
  "MaskCompositeLegacy",
  "MarkerPaint",
  "MaskHtml",
  "MulticolFragmentPaint",
  "MulticolPaint",
  "OverflowClipMargin",
  "RoundedBleed",
  "TextDecorationPaint",
  "TextEmphasisPaint",
  "TextStroke",
  "WritingModesPaint",
]);
const EXACT_PIXELS = new Set(["FragmentSnap"]);
const oracle = await startOracle({ scale: SCALE });
const { fails, group, test } = sharded();
const { page } = oracle;
const cdp = await page.context().newCDPSession(page);

afterAll(async () => {
  await oracle.close();
});

type Crop = { id: number; rect: Array<number> };

function isOuterSvg(element: SNElement): boolean {
  if (element.localName !== "svg") return false;
  for (
    let parent = element.parentElement;
    parent != null;
    parent = parent.parentElement
  )
    if (parent.localName === "svg") return false;
  return true;
}

function paintRoot(element: SNElement): number {
  if (isOuterSvg(element)) return nodeIdOf(element);
  let root = element;
  for (
    let parent = element.parentElement;
    parent != null;
    parent = parent.parentElement
  )
    root = parent;
  return nodeIdOf(root);
}

function snap(value: number): number {
  return Math.round(Math.round(value * 64) / 64);
}

function cropOf(rect: Array<number>): Array<number> {
  const [x = 0, y = 0, width = 0, height = 0] = rect.map(
    (value) => value * SCALE,
  );
  const [left, top] = [snap(x), snap(y)];
  return [left, top, snap(x + width) - left, snap(y + height) - top];
}

async function chromium(
  name: string,
  crops: Array<Crop>,
): Promise<Array<Image>> {
  await oracle.open(name);
  await page.addStyleTag({ content: "html, body { background: white; }" });
  const [width, height] = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    document.documentElement.scrollHeight,
  ]);
  const { data: png } = await cdp.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width, height, scale: 1 },
  });
  const encoded = await page.evaluate(
    async ([base64, rects]) => {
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
      return rects.map(([x = 0, y = 0, width = 0, height = 0]) => {
        const { data } = context.getImageData(x, y, width, height);
        let binary = "";
        for (const byte of data) binary += String.fromCodePoint(byte);
        return btoa(binary);
      });
    },
    [png, crops.map(({ rect }) => rect)] as const,
  );
  return crops.map(({ rect }, index) => ({
    width: rect[2] ?? 0,
    height: rect[3] ?? 0,
    data: Buffer.from(encoded[index] ?? "", "base64"),
  }));
}

function overWhite(premultiplied: Uint8Array): Array<number> {
  const out: Array<number> = [];
  for (let index = 0; index < premultiplied.length; index += 4) {
    const alpha = premultiplied[index + 3] ?? 0;
    for (let channel = 0; channel < 3; channel++)
      out.push((premultiplied[index + channel] ?? 0) + 255 - alpha);
    out.push(255);
  }
  return out;
}

function differenceOf(
  name: string,
  image: Image,
  pixels: { pixels: Uint8Array; glyphEdges: Uint8Array },
): string | null {
  const actual = { ...image, data: overWhite(pixels.pixels) };
  if (EXACT_PIXELS.has(name)) {
    const wrong = exactMismatch(image, actual);
    return wrong > 0 ? `${wrong} wrong` : null;
  }
  const { share, wrong } = mismatch(
    image,
    actual,
    undefined,
    pixels.glyphEdges,
  );
  return share > 0 || wrong > 0 ? `${share} off, ${wrong} wrong` : null;
}

const names = [...fixtureNames].filter(
  (name) => name.startsWith("Svg") || HTML_PIXELS.has(name),
);

group("svg pixels against Chromium", () => {
  for (const name of names) {
    const check = SVG_PIXEL_DIFFERENCES[name]?.includes(SCALE) ? fails : test;
    check(name, async () => {
      const component = await isolatedFixture(name);
      const app = render(component, { viewport: oracle.viewport });
      const { core } = internals(app);
      const crops: Array<Crop> = [];
      for (const element of app.elements()) {
        const node = own(element);
        const rect = core.rect(nodeIdOf(node));
        if (
          rect == null ||
          !(isOuterSvg(node) || node.hasAttribute("data-pixels"))
        )
          continue;
        const crop = cropOf(rect);
        if ((crop[2] ?? 0) > 0 && (crop[3] ?? 0) > 0)
          crops.push({ id: paintRoot(node), rect: crop });
      }
      const painted = crops.map(({ id, rect }) =>
        core.paint(
          id,
          rect.map((value) => value / SCALE),
          SCALE,
        ),
      );
      await app.destroy();
      const expected = await chromium(name, crops);
      const out: Array<string> = [];
      for (const [index, image] of expected.entries()) {
        const pixels = painted[index];
        if (pixels == null) {
          out.push(`svg #${index}: not painted`);
          continue;
        }
        const difference = differenceOf(name, image, pixels);
        if (difference != null) out.push(`svg #${index}: ${difference}`);
      }
      expect(crops.length).toBeGreaterThan(0);
      expect(out).toEqual([]);
    });
  }
});
