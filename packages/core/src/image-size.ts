type Size = [width: number, height: number, orientation: number] | null;

function ascii(bytes: Uint8Array, start: number, length: number): string {
  return String.fromCodePoint(...bytes.subarray(start, start + length));
}

function webp(bytes: Uint8Array, view: DataView): Size {
  const kind = ascii(bytes, 12, 4);
  if (kind === "VP8X")
    return [
      1 + (view.getUint32(24, true) & 0xff_ff_ff),
      1 + (view.getUint32(27, true) & 0xff_ff_ff),
      1,
    ];
  if (kind === "VP8L") {
    const bits = view.getUint32(21, true);
    return [1 + (bits & 0x3f_ff), 1 + ((bits >> 14) & 0x3f_ff), 1];
  }
  if (kind === "VP8 ")
    return [
      view.getUint16(26, true) & 0x3f_ff,
      view.getUint16(28, true) & 0x3f_ff,
      1,
    ];
  return null;
}

function isFrameMarker(marker: number): boolean {
  return (
    marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)
  );
}

function exifOrientation(view: DataView, start: number): number {
  const isLittle = view.getUint16(start) === 0x49_49;
  const directory = start + view.getUint32(start + 4, isLittle);
  const count = view.getUint16(directory, isLittle);
  for (let index = 0; index < count; index++) {
    const entry = directory + 2 + index * 12;
    if (view.getUint16(entry, isLittle) === 0x01_12) {
      const value = view.getUint16(entry + 8, isLittle);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

function jpeg(bytes: Uint8Array, view: DataView): Size {
  let offset = 2;
  let orientation = 1;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1] ?? 0;
    if (marker === 0xe1 && ascii(bytes, offset + 4, 6) === "Exif\0\0") {
      try {
        orientation = exifOrientation(view, offset + 10);
      } catch {}
    }
    if (isFrameMarker(marker)) {
      const width = view.getUint16(offset + 7);
      const height = view.getUint16(offset + 5);
      return orientation >= 5
        ? [height, width, orientation]
        : [width, height, orientation];
    }
    offset += 2 + view.getUint16(offset + 2);
  }
  return null;
}

export function imageSize(bytes: Uint8Array): Size {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 24 && ascii(bytes, 1, 3) === "PNG")
    return [view.getUint32(16), view.getUint32(20), 1];
  if (bytes.length >= 10 && ascii(bytes, 0, 3) === "GIF")
    return [view.getUint16(6, true), view.getUint16(8, true), 1];
  if (
    bytes.length >= 30 &&
    ascii(bytes, 0, 4) === "RIFF" &&
    ascii(bytes, 8, 4) === "WEBP"
  )
    return webp(bytes, view);
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8)
    return jpeg(bytes, view);
  return null;
}
