const MAGIC = [0x00, 0x61, 0x73, 0x6d];
const VERSION = [0x01, 0x00, 0x00, 0x00];

function hex(bytes: Iterable<number>): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join(" ");
}

function isDifferent(bytes: Uint8Array, expected: Array<number>): boolean {
  return expected.some((byte, index) => bytes[index] !== byte);
}

export function copyBytes(source: unknown): Uint8Array | null {
  const tag = Object.prototype.toString.call(source);
  if (tag === "[object ArrayBuffer]" || tag === "[object SharedArrayBuffer]")
    return new Uint8Array(source as ArrayBuffer).slice();
  if (ArrayBuffer.isView(source))
    return new Uint8Array(
      source.buffer,
      source.byteOffset,
      source.byteLength,
    ).slice();
  return null;
}

export function headerError(bytes: Uint8Array): string | null {
  if (bytes.length === 0) return "BufferSource argument is empty";
  const magic = bytes.subarray(0, 4);
  if (magic.length < 4) return "expected 4 bytes, fell off end @+0";
  if (isDifferent(magic, MAGIC))
    return `expected magic word ${hex(MAGIC)}, found ${hex(magic)} @+0`;
  const version = bytes.subarray(4, 8);
  if (version.length < 4) return "expected 4 bytes, fell off end @+4";
  if (isDifferent(version, VERSION))
    return `expected version ${hex(VERSION)}, found ${hex(version)} @+4`;
  return null;
}
