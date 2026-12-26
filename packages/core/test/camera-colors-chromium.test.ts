import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";

const ORIGIN = "https://app.test/";
const BLOCK = 8;
const LUMA = [0, 8, 16, 32, 64, 96, 128, 160, 192, 224, 235, 245, 255];
const CHROMA = [
  [128, 128],
  [64, 128],
  [192, 128],
  [128, 64],
  [128, 192],
  [96, 160],
  [160, 96],
] as const;
const WIDTH = LUMA.length * BLOCK;
const HEIGHT = CHROMA.length * BLOCK;
const SIZE = WIDTH * HEIGHT;
const TOLERANCE = 3;

const root = path.resolve(import.meta.dirname, "../../..");
const folder = mkdtempSync(path.join(os.tmpdir(), "camera-colors-"));
const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage();
await page.route(`${ORIGIN}**`, async (route) =>
  route.fulfill({ body: "<!doctype html>", contentType: "text/html" }),
);
await page.goto(ORIGIN);

afterAll(async () => {
  await browser.close();
  rmSync(folder, { recursive: true, force: true });
});

function cameraImage(): Buffer {
  const image = Buffer.alloc(SIZE * 1.5);
  for (let row = 0; row < HEIGHT; row++)
    for (let column = 0; column < WIDTH; column++) {
      const [blue, red] = CHROMA[Math.floor(row / BLOCK)] ?? [128, 128];
      image[row * WIDTH + column] = LUMA[Math.floor(column / BLOCK)] ?? 0;
      const chroma = SIZE + (row >> 1) * (WIDTH / 2) + (column >> 1);
      image[chroma] = blue;
      image[chroma + SIZE / 4] = red;
    }
  return image;
}

function drawn(image: Buffer): { planes: Buffer; pixels: Buffer } {
  const host = path.join(root, "hosts/android");
  for (const file of ["src/main/cpp/frames.hpp", "test/frames.cpp"])
    readFileSync(path.join(host, file));
  readFileSync(path.join(root, "crates/core/include/nativium.h"));
  const program = path.join(folder, "frames");
  execFileSync("c++", [
    "-std=c++20",
    "-O1",
    `-I${path.join(root, "crates/core/include")}`,
    path.join(host, "test/frames.cpp"),
    "-o",
    program,
  ]);
  const output = execFileSync(program, [String(WIDTH), String(HEIGHT)], {
    input: image,
  });
  return {
    planes: output.subarray(0, SIZE * 1.5),
    pixels: output.subarray(SIZE * 1.5),
  };
}

async function drawnByChromium(
  image: Buffer,
  isFullRange: boolean,
): Promise<Buffer> {
  const pixels = await page.evaluate(
    ({ bytes, width, height, fullRange }) => {
      const frame = new VideoFrame(new Uint8Array(bytes), {
        format: "I420",
        codedWidth: width,
        codedHeight: height,
        timestamp: 0,
        colorSpace: {
          primaries: "bt709",
          transfer: "iec61966-2-1",
          matrix: "smpte170m",
          fullRange,
        },
      });
      const context = new OffscreenCanvas(width, height).getContext("2d");
      if (context == null) throw new Error("no canvas");
      context.drawImage(frame, 0, 0);
      frame.close();
      return [...context.getImageData(0, 0, width, height).data];
    },
    { bytes: [...image], width: WIDTH, height: HEIGHT, fullRange: isFullRange },
  );
  return Buffer.from(pixels);
}

function differences(ours: Buffer, theirs: Buffer): Array<string> {
  const found: Array<string> = [];
  for (const [row, [blue, red]] of CHROMA.entries())
    for (const [column, luma] of LUMA.entries()) {
      const middle =
        ((row * BLOCK + BLOCK / 2) * WIDTH + column * BLOCK + BLOCK / 2) * 4;
      const a = [...ours.subarray(middle, middle + 3)];
      const b = [...theirs.subarray(middle, middle + 3)];
      if (
        a.some((value, index) => Math.abs(value - (b[index] ?? 0)) > TOLERANCE)
      )
        found.push(
          `luma ${luma}, chroma ${blue} ${red}: ${a.join(" ")}, Chromium ${b.join(" ")}`,
        );
    }
  return found;
}

it("gives an Android camera's full range picture the colors that Chromium gives it, on the screen and in the frames that a call or a recording gets", async () => {
  const image = cameraImage();
  const { planes, pixels } = drawn(image);
  const expected = await drawnByChromium(image, true);
  expect(differences(pixels, expected)).toEqual([]);
  expect(differences(await drawnByChromium(planes, false), expected)).toEqual(
    [],
  );
});
