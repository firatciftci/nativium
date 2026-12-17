import { commands, OP } from "./canvas-commands.ts";

const BASE64 =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export type Rgba = [number, number, number, number];

export type CanvasSource = {
  kind: "image" | "canvas";
  id: number;
  width: number;
  height: number;
};

export type Resolver = (value: object) => CanvasSource | null | undefined;

export const resolvers: Array<Resolver> = [];
const colors = new Map<string, Rgba | "current" | null>();

function decodeBase64(text: string): Uint8Array<ArrayBuffer> {
  const clean = text.replaceAll(/[^\w+/\-]/g, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let length = 0;
  let buffer = 0;
  let bits = 0;
  for (const character of clean) {
    let value = BASE64.indexOf(character);
    if (character === "-") value = 62;
    else if (character === "_") value = 63;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits < 8) continue;

    bits -= 8;
    out[length++] = (buffer >> bits) & 0xff;
  }
  return out.slice(0, length);
}

export function dataURLBytes(url: string): Uint8Array<ArrayBuffer> | null {
  const comma = url.indexOf(",");
  if (comma === -1 || !url.startsWith("data:")) return null;
  const header = url.slice(5, comma);
  const body = url.slice(comma + 1);
  if (header.endsWith(";base64")) return decodeBase64(body);
  return new TextEncoder().encode(decodeURIComponent(body));
}

export function parseColor(text: string): Rgba | "current" | null {
  const cached = colors.get(text);
  if (cached !== undefined) return cached;
  const values = commands.numbers(OP.parseColor, [commands.string(text)]);
  const parsed =
    values[0] === 1
      ? ([
          values[1] ?? 0,
          values[2] ?? 0,
          values[3] ?? 0,
          values[4] ?? 1,
        ] as Rgba)
      : values[0] === 2
        ? "current"
        : null;
  if (colors.size > 1024) colors.clear();
  colors.set(text, parsed);
  return parsed;
}

export function addImageSource(resolver: Resolver): void {
  resolvers.push(resolver);
}

export function decodeImage(
  bytes: Uint8Array,
): { id: number; width: number; height: number } | null {
  const copy = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  const [id = 0, width = 0, height = 0] = commands.numbers(OP.decode, [], copy);
  return id === 0 ? null : { id, width, height };
}

export const focusRings = {
  isElement: (_value: unknown): boolean => false,
  isFocused: (_element: unknown, _canvas: unknown): boolean => false,
};
