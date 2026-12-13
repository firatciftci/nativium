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

function readLeb(bytes: Uint8Array, position: { at: number }): number {
  let result = 0;
  let shift = 0;
  for (;;) {
    const byte = bytes[position.at] ?? 0;
    position.at += 1;
    result += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) return result;
    shift += 7;
  }
}

export function customSections(
  bytes: Uint8Array,
  name: string,
): Array<ArrayBuffer> {
  const found: Array<ArrayBuffer> = [];
  const decoder = new TextDecoder();
  const position = { at: 8 };
  while (position.at < bytes.length) {
    const id = bytes[position.at] ?? 0;
    position.at += 1;
    const end = readLeb(bytes, position) + position.at;
    if (id === 0) {
      const length = readLeb(bytes, position);
      const start = position.at + length;
      if (decoder.decode(bytes.subarray(position.at, start)) === name)
        found.push(bytes.slice(start, end).buffer);
    }
    position.at = end;
  }
  return found;
}
