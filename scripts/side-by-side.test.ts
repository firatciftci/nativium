import { Buffer } from "node:buffer";
import { crc32, inflateSync } from "node:zlib";
import { expect, it } from "vitest";
import type { Screen } from "./side-by-side.ts";
import { sideBySide } from "./side-by-side.ts";

function filled(width: number, height: number, color: Array<number>): Screen {
  return { width, height, pixel: () => color };
}

function chunks(png: Buffer): Map<string, Buffer> {
  const found = new Map<string, Buffer>();
  let at = 8;
  while (at < png.length) {
    const length = png.readUInt32BE(at);
    const body = png.subarray(at + 4, at + 8 + length);
    expect(png.readUInt32BE(at + 8 + length)).toBe(crc32(body));
    found.set(body.toString("ascii", 0, 4), body.subarray(4));
    at += length + 12;
  }
  return found;
}

it("writes a PNG with the reference on the left and white under the shorter screen", () => {
  const png = sideBySide(filled(1, 2, [255, 0, 0]), filled(2, 1, [0, 0, 255]));
  expect(png.subarray(0, 8)).toEqual(
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  );
  const found = chunks(png);
  expect([...found.keys()]).toEqual(["IHDR", "IDAT", "IEND"]);
  expect([...(found.get("IHDR") ?? [])]).toEqual([
    0, 0, 0, 3, 0, 0, 0, 2, 8, 2, 0, 0, 0,
  ]);
  expect([...inflateSync(found.get("IDAT") ?? Buffer.alloc(0))]).toEqual([
    0, 255, 0, 0, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255,
    255,
  ]);
});
