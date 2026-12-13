import { installWindow } from "@nativium/core/headless";
import { Buffer } from "node:buffer";
import { chromium } from "playwright-core";
import { afterAll, describe, expect, inject, it } from "vitest";
import { ahem } from "#ahem";
import { DRAWINGS, fontState, measure } from "#canvas";
import { phone } from "#phone";
import { mismatch } from "#pixels";

installWindow();

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(phone());
await page.evaluate(
  async (bytes) => {
    const face = new FontFace("Ahem", new Uint8Array(bytes));
    document.fonts.add(await face.load());
  },
  [...Buffer.from(ahem())],
);

afterAll(async () => {
  await browser.close();
});

function context(
  width: number,
  height: number,
): OffscreenCanvasRenderingContext2D {
  const found = new OffscreenCanvas(width, height).getContext("2d");
  if (found == null) throw new Error("no 2d context");
  return found;
}

async function chromiumContext(width: number, height: number) {
  return page.evaluateHandle(
    ([w, h]) => {
      const found = new OffscreenCanvas(w, h).getContext("2d");
      if (found == null) throw new Error("no 2d context");
      return found;
    },
    [width, height] as const,
  );
}

function drawWebP(canvas: HTMLCanvasElement): Array<string> {
  const ctx = canvas.getContext("2d");
  if (ctx == null) return [];
  ctx.fillStyle = "rgb(200 40 90 / 0.5)";
  ctx.fillRect(4, 4, 20, 12);
  return [undefined, 0.5, 1, 2].map((quality) => {
    const url = canvas.toDataURL("image/webp", quality);
    const bytes = atob(url.slice(23));
    const chunks = [url.slice(0, 23)];
    for (let at = 12; at + 8 <= bytes.length;) {
      const size =
        (bytes.codePointAt(at + 4) ?? 0) |
        ((bytes.codePointAt(at + 5) ?? 0) << 8) |
        ((bytes.codePointAt(at + 6) ?? 0) << 16);
      const tag = bytes.slice(at, at + 4);
      if (tag !== "VP8X" && tag !== "ICCP") chunks.push(tag);
      at += 8 + size + (size & 1);
    }
    return chunks.join(",");
  });
}

async function decodeImage(source: string): Promise<Array<number>> {
  const response = await fetch(source);
  const image = await createImageBitmap(await response.blob());
  const ctx = new OffscreenCanvas(32, 20).getContext("2d");
  ctx?.drawImage(image, 0, 0);
  return [...(ctx?.getImageData(0, 0, 32, 20).data ?? [])];
}

describe("canvas against Chromium", () => {
  for (const {
    name,
    draw,
    width = 100,
    height = 100,
    tolerance = 16,
  } of DRAWINGS) {
    it(name, async () => {
      const remote = await chromiumContext(width, height);
      await remote.evaluate(draw);
      const expected = {
        width,
        height,
        data: await remote.evaluate(
          (ctx, [w, h]) => [...ctx.getImageData(0, 0, w, h).data],
          [width, height] as const,
        ),
      };
      const local = context(width, height);
      draw(local);
      const actual = {
        width,
        height,
        data: [...local.getImageData(0, 0, width, height).data],
      };
      expect(mismatch(expected, actual, tolerance)).toEqual({
        share: 0,
        wrong: 0,
      });
    });
  }

  it("measures text like Chromium", async () => {
    const remote = await chromiumContext(1, 1);
    expect(measure(context(1, 1))).toEqual(await remote.evaluate(measure));
  });

  it("keeps the font's stretch and caps like Chromium", async () => {
    const remote = await chromiumContext(1, 1);
    expect(fontState(context(1, 1))).toEqual(await remote.evaluate(fontState));
  });

  it("encodes WebP like Chromium", async () => {
    const local = document.createElement("canvas");
    local.width = 32;
    local.height = 20;
    expect(drawWebP(local)).toEqual(
      await page.evaluate(
        `(() => { const canvas = document.createElement("canvas"); canvas.width = 32; canvas.height = 20; return (${String(drawWebP)})(canvas); })()`,
      ),
    );
    const decoded = await page.evaluate(
      `(${String(decodeImage)})(${JSON.stringify(local.toDataURL("image/webp", 1))})`,
    );
    expect(decoded).toEqual(
      await page.evaluate(
        `(async () => { const canvas = document.createElement("canvas"); canvas.width = 32; canvas.height = 20; (${String(drawWebP)})(canvas); return (${String(decodeImage)})(canvas.toDataURL("image/webp", 1)); })()`,
      ),
    );
  });

  it("keeps an element canvas's font stretch and caps like Chromium", async () => {
    const local = document.createElement("canvas").getContext("2d");
    expect(local == null ? null : fontState(local)).toEqual(
      await page.evaluate(
        `(${String(fontState)})(document.createElement("canvas").getContext("2d"))`,
      ),
    );
  });
});
