import { Buffer } from "node:buffer";
import { chromium } from "playwright-core";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { binding } from "#binding";
import { addImageSource } from "#web/canvas-sources";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const ORIGIN = "https://app.test/";
const WIDTH = 24;
const HEIGHT = 16;

const native = binding as {
  canvasPutFrame: (
    width: number,
    height: number,
    rotation: number,
    pixels: Buffer,
  ) => number;
};

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage();
await page.route(`${ORIGIN}**`, async (route) =>
  route.fulfill({ body: "<!doctype html>", contentType: "text/html" }),
);
await page.goto(ORIGIN);

const planted = new Map<object, number>();
addImageSource((value) => {
  const rotation = planted.get(value);
  if (rotation == null) return;
  const id = native.canvasPutFrame(WIDTH, HEIGHT, rotation, frame());
  const isTurned = rotation % 180 !== 0;
  return {
    kind: "image",
    id,
    width: isTurned ? HEIGHT : WIDTH,
    height: isTurned ? WIDTH : HEIGHT,
  };
});

const session: { app: Headless | null } = { app: null };

beforeAll(() => {
  session.app = launch(Counter);
});

afterAll(async () => {
  await session.app?.destroy();
  await browser.close();
});

function frame(): Buffer {
  const pixels = Buffer.alloc(WIDTH * HEIGHT * 4, 255);
  for (let y = 0; y < HEIGHT; y++)
    for (let x = 0; x < WIDTH; x++)
      pixels.set(
        [x * 10, y * 15, x < 4 && y < 4 ? 255 : 0],
        (y * WIDTH + x) * 4,
      );
  return pixels;
}

function drawn(source: CanvasImageSource, rotation: number): Array<number> {
  const canvas = document.createElement("canvas");
  canvas.width = rotation % 180 === 0 ? WIDTH : HEIGHT;
  canvas.height = rotation % 180 === 0 ? HEIGHT : WIDTH;
  const context = canvas.getContext("2d");
  if (context == null) throw new Error("no canvas");
  context.drawImage(source, 0, 0);
  return [...context.getImageData(0, 0, canvas.width, canvas.height).data];
}

async function drawnByChromium(
  rotation: number,
): Promise<{ size: Array<number>; pixels: Array<number> }> {
  return page.evaluate(
    ({ bytes, width, height, turn }) => {
      const init = {
        format: "RGBA",
        codedWidth: width,
        codedHeight: height,
        timestamp: 0,
        rotation: turn,
      } as const;
      const picture = new VideoFrame(new Uint8Array(bytes), init);
      const { displayWidth, displayHeight } = picture;
      const context = new OffscreenCanvas(
        displayWidth,
        displayHeight,
      ).getContext("2d");
      if (context == null) throw new Error("no canvas");
      context.drawImage(picture, 0, 0);
      picture.close();
      return {
        size: [displayWidth, displayHeight],
        pixels: [
          ...context.getImageData(0, 0, displayWidth, displayHeight).data,
        ],
      };
    },
    { bytes: [...frame()], width: WIDTH, height: HEIGHT, turn: rotation },
  );
}

it.each([0, 90, 180, 270])(
  "draws a live video's frame upright and whole, as Chromium does, when the camera is turned by %i degrees",
  async (rotation) => {
    const expected = await drawnByChromium(rotation);
    expect(expected.size).toEqual(
      rotation % 180 === 0 ? [WIDTH, HEIGHT] : [HEIGHT, WIDTH],
    );
    const video = document.createElement("div") as unknown as HTMLVideoElement;
    planted.set(video, rotation);
    expect(drawn(video, rotation)).toEqual(expected.pixels);
    const bitmap = await createImageBitmap(video);
    expect([bitmap.width, bitmap.height]).toEqual(expected.size);
    expect(drawn(bitmap, rotation)).toEqual(expected.pixels);
  },
);
