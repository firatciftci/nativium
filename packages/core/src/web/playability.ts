import { nativeHost } from "#connection";

const COMMON_TYPES = new Set([
  "video/mp4",
  "audio/mp4",
  "audio/mpeg",
  "audio/mp3",
  "audio/aac",
  "audio/x-m4a",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "application/vnd.apple.mpegurl",
  "application/x-mpegurl",
]);
const OPEN_TYPES = new Set([
  "video/webm",
  "audio/webm",
  "video/ogg",
  "audio/ogg",
  "audio/flac",
]);
const APPLE_TYPES = new Set(["video/quicktime", "video/x-m4v"]);
const ANDROID_TYPES = new Set([
  "video/mp4",
  "audio/mp4",
  "audio/x-m4a",
  "video/x-m4v",
  "video/3gpp",
  "video/webm",
  "audio/webm",
  "video/x-matroska",
  "audio/x-matroska",
  "video/ogg",
  "audio/ogg",
  "application/ogg",
  "audio/mpeg",
  "audio/mp3",
  "audio/aac",
  "audio/wav",
  "audio/x-wav",
  "audio/flac",
  "application/vnd.apple.mpegurl",
  "application/x-mpegurl",
  "audio/mpegurl",
  "audio/x-mpegurl",
]);
const ANDROID_IMPLIED = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/aac",
  "audio/flac",
]);
const CODECS = [/^avc[13]\./, /^mp4a\./, /^mp3$/, /^flac$/, /^hvc1|^hev1/];
const OPEN_CODECS = [
  /^opus$/,
  /^vorbis$/,
  /^vp8(?:\.|$)/,
  /^vp0?9/,
  /^av01\./,
  /^1$/,
];

function isKnownCodec(codec: string, isOpen: boolean): boolean {
  if (CODECS.some((pattern) => pattern.test(codec))) return true;
  return isOpen && OPEN_CODECS.some((pattern) => pattern.test(codec));
}

export function playability(type: string): "" | "maybe" | "probably" {
  const [head = "", ...parameters] = type.toLowerCase().split(";");
  const mime = head.trim();
  const platform = nativeHost()?.platform ?? "headless";
  const isOpen = platform !== "ios";
  const isAndroid = platform === "android";
  const isKnown = isAndroid
    ? ANDROID_TYPES.has(mime)
    : COMMON_TYPES.has(mime) ||
      (isOpen && OPEN_TYPES.has(mime)) ||
      (!isOpen && APPLE_TYPES.has(mime));
  if (!isKnown) return "";
  let codecs: string | null = null;
  for (const parameter of parameters) {
    const [key = "", value = ""] = parameter.split("=", 2);
    if (key.trim() === "codecs") codecs = value.trim().replaceAll('"', "");
  }
  if (codecs == null)
    return isAndroid && ANDROID_IMPLIED.has(mime) ? "probably" : "maybe";
  const list = codecs.split(",").map((codec) => codec.trim());
  return list.every((codec) => isKnownCodec(codec, isOpen)) ? "probably" : "";
}
