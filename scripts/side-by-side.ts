import { Buffer } from "node:buffer";
import { crc32, deflateSync } from "node:zlib";

export type Screen = {
  width: number;
  height: number;
  pixel: (x: number, y: number) => Array<number>;
};

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, sum]);
}

export function sideBySide(left: Screen, right: Screen): Buffer {
  const width = left.width + right.width;
  const height = Math.max(left.height, right.height);
  const stride = width * 3 + 1;
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const side = x < left.width ? left : right;
      const at = x < left.width ? x : x - left.width;
      const [red = 255, green = 255, blue = 255] =
        y < side.height ? side.pixel(at, y) : [];
      rows.set([red, green, blue], y * stride + 1 + x * 3);
    }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
