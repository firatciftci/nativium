import { nativeHost } from "#connection";
import { DOMException } from "#web/events";
import { idl, illegal } from "#web/idl";
import { playability } from "#web/playability";
import { isSupportedType } from "./source.ts";

type Info = { supported: boolean; smooth: boolean; powerEfficient: boolean };
type Track = { kind: "video" | "audio"; contentType: string; isPlain: boolean };
type Configuration = {
  type: string;
  tracks: Array<Track>;
  isProtected: boolean;
};

const INTERNAL = Symbol("media-capabilities");
const DECODING = ["file", "media-source", "webrtc"];
const ENCODING = ["webrtc"];
const GAMUTS = ["srgb", "p3", "rec2020"];
const TRANSFERS = ["srgb", "pq", "hlg"];
const HDR = ["smpteSt2086", "smpteSt2094-10", "smpteSt2094-40"];
const MIME = /^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/;
const IMPLIED = new Map([
  ["audio/mpeg", "mp3"],
  ["audio/mp3", "mp3"],
  ["audio/aac", "mp4a.40.2"],
  ["audio/flac", "flac"],
]);
const VIDEO_CODECS = /^(?:avc[13]|hvc1|hev1|vp0?[89]|av01|theora)\b/i;
const AMBIGUOUS = /^(?:avc[13]|hvc1|hev1|mp4a|vp9|vp09|av01)$/i;
const HARDWARE = /^(?:avc[13]|hvc1|hev1)\./i;
const RTC_VIDEO = new Set([
  "video/h264",
  "video/vp8",
  "video/vp9",
  "video/av1",
]);
const RTC_AUDIO = new Set([
  "audio/opus",
  "audio/pcmu",
  "audio/pcma",
  "audio/g722",
]);
const SCALABILITY = /^(?:L[1-3]T[1-3](?:h|_KEY|_KEY_SHIFT)?|S[23]T[1-3]h?)$/;

function failing(method: string): string {
  return `Failed to execute '${method}' on 'MediaCapabilities': `;
}

function dictionary(value: unknown, where: string): Record<string, unknown> {
  if (value == null) return {};
  if (typeof value !== "object" && typeof value !== "function")
    throw new TypeError(
      `${where}The provided value is not of type '${where}'.`,
    );
  return value as Record<string, unknown>;
}

function required(
  source: Record<string, unknown>,
  key: string,
  owner: string,
): unknown {
  const value = source[key];
  if (value === undefined)
    throw new TypeError(
      `Failed to read the '${key}' property from '${owner}': Required member is undefined.`,
    );
  return value;
}

function enumMember(
  source: Record<string, unknown>,
  key: string,
  owner: string,
  values: Array<string>,
  type: string,
): void {
  const value = source[key];
  if (value === undefined) return;
  const text = String(value);
  if (!values.includes(text))
    throw new TypeError(
      `Failed to read the '${key}' property from '${owner}': The provided value '${text}' is not a valid enum value of type ${type}.`,
    );
}

function readVideo(value: unknown): {
  contentType: string;
  isPlain: boolean;
  framerate: number;
} {
  const owner = "VideoConfiguration";
  const source = dictionary(value, owner);
  Number(required(source, "bitrate", owner));
  enumMember(source, "colorGamut", owner, GAMUTS, "ColorGamut");
  const contentType = String(required(source, "contentType", owner));
  const framerate = Number(required(source, "framerate", owner));
  enumMember(source, "hdrMetadataType", owner, HDR, "HdrMetadataType");
  Number(required(source, "height", owner));
  enumMember(source, "transferFunction", owner, TRANSFERS, "TransferFunction");
  Number(required(source, "width", owner));
  const scalability = source.scalabilityMode;
  const isPlain =
    source.hdrMetadataType === undefined &&
    (scalability === undefined || SCALABILITY.test(String(scalability)));
  return { contentType, isPlain, framerate };
}

function readAudio(value: unknown): string {
  const owner = "AudioConfiguration";
  const source = dictionary(value, owner);
  return String(required(source, "contentType", owner));
}

function prefixed(where: string, run: () => void): void {
  try {
    run();
  } catch (error) {
    if (error instanceof TypeError)
      throw new TypeError(`${where}${error.message}`);
    throw error;
  }
}

function readConfiguration(
  value: unknown,
  method: string,
  owner: string,
  types: Array<string>,
  typeName: string,
): Configuration {
  const where = failing(method);
  const source = dictionary(value, owner);
  const tracks: Array<Track> = [];
  let framerate = 1;
  prefixed(where, () => {
    if (source.audio !== undefined)
      prefixed(
        "Failed to read the 'audio' property from 'MediaConfiguration': ",
        () => {
          tracks.push({
            kind: "audio",
            contentType: readAudio(source.audio),
            isPlain: true,
          });
        },
      );
    if (source.video !== undefined)
      prefixed(
        "Failed to read the 'video' property from 'MediaConfiguration': ",
        () => {
          const video = readVideo(source.video);
          framerate = video.framerate;
          tracks.unshift({ kind: "video", ...video });
        },
      );
  });
  const type = source.type;
  if (type === undefined)
    throw new TypeError(
      `${where}Failed to read the 'type' property from '${owner}': Required member is undefined.`,
    );
  if (method === "encodingInfo" && String(type) === "record")
    throw new TypeError(
      `${where}The provided value 'record' is not a valid enum value of type ${typeName}.`,
    );
  if (!types.includes(String(type)))
    throw new TypeError(
      `${where}Failed to read the 'type' property from '${owner}': The provided value '${String(type)}' is not a valid enum value of type ${typeName}.`,
    );
  if (tracks.length === 0)
    throw new TypeError(
      `${where}The configuration dictionary has neither |video| nor |audio| specified and needs at least one of them.`,
    );
  for (const track of tracks) {
    const isValid =
      MIME.test(track.contentType.split(";", 1)[0]?.trim() ?? "") &&
      (track.kind === "audio" || (Number.isFinite(framerate) && framerate > 0));
    if (!isValid)
      throw new TypeError(
        `${where}The ${track.kind} configuration dictionary is not valid.`,
      );
  }
  return {
    type: String(type),
    tracks,
    isProtected: source.keySystemConfiguration != null,
  };
}

function codecsOf(contentType: string): {
  mime: string;
  codecs: Array<string>;
} {
  const [head = "", ...parameters] = contentType.split(";");
  const mime = head.trim().toLowerCase();
  for (const parameter of parameters) {
    const [key = "", value = ""] = parameter.split("=", 2);
    if (key.trim().toLowerCase() === "codecs")
      return {
        mime,
        codecs: value
          .replaceAll('"', "")
          .split(",")
          .map((codec) => codec.trim())
          .filter((codec) => codec !== ""),
      };
  }
  const implied = IMPLIED.get(mime);
  return { mime, codecs: implied == null ? [] : [implied] };
}

const cached: { instance: MediaCapabilities | null } = { instance: null };

function workerSettings(): { webrtc?: boolean } | null {
  const worker = nativeHost()?.worker;
  return worker == null ? null : (JSON.parse(worker) as { webrtc?: boolean });
}

function hasWebRTC(): boolean {
  return (
    typeof Reflect.get(globalThis, "RTCPeerConnection") === "function" ||
    workerSettings()?.webrtc === true
  );
}

function isTrackSupported(type: string, track: Track): boolean {
  if (!track.isPlain) return false;
  if (type === "webrtc") {
    const mime = track.contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
    const known = track.kind === "video" ? RTC_VIDEO : RTC_AUDIO;
    return hasWebRTC() && known.has(mime);
  }
  const { mime, codecs } = codecsOf(track.contentType);
  const [codec] = codecs;
  if (
    codec == null ||
    codecs.length !== 1 ||
    AMBIGUOUS.test(codec) ||
    VIDEO_CODECS.test(codec) !== (track.kind === "video")
  )
    return false;
  if (type === "media-source") return isSupportedType(track.contentType);
  return playability(IMPLIED.has(mime) ? mime : track.contentType) !== "";
}

function isHardware(track: Track): boolean {
  const platform = nativeHost()?.platform;
  if (platform !== "ios" && platform !== "android") return false;
  const { codecs } = codecsOf(track.contentType);
  const mime = track.contentType.split(";", 1)[0]?.trim().toLowerCase();
  return HARDWARE.test(codecs[0] ?? "") || mime === "video/h264";
}

function answer(configuration: Configuration): Info {
  const { type, tracks, isProtected } = configuration;
  const isSupported =
    !isProtected && tracks.every((track) => isTrackSupported(type, track));
  const isPowerEfficient =
    isSupported &&
    tracks.every((track) => track.kind === "audio" || isHardware(track));
  return {
    supported: isSupported,
    smooth: isSupported,
    powerEfficient: isPowerEfficient,
  };
}

export class MediaCapabilities {
  constructor(token?: symbol) {
    if (token !== INTERNAL)
      throw new TypeError(
        "Failed to construct 'MediaCapabilities': Illegal constructor",
      );
  }

  async decodingInfo(
    configuration?: unknown,
  ): Promise<Info & { keySystemAccess: null }> {
    if (!(this instanceof MediaCapabilities)) throw illegal();
    const read = readConfiguration(
      configuration,
      "decodingInfo",
      "MediaDecodingConfiguration",
      DECODING,
      "MediaDecodingType",
    );
    if (read.isProtected && workerSettings() != null)
      throw new DOMException(
        `${failing("decodingInfo")}Encrypted Media decoding info not available in Worker context.`,
        "InvalidStateError",
      );
    return { ...answer(read), keySystemAccess: null };
  }

  async encodingInfo(configuration?: unknown): Promise<Info> {
    if (!(this instanceof MediaCapabilities)) throw illegal();
    return answer(
      readConfiguration(
        configuration,
        "encodingInfo",
        "MediaEncodingConfiguration",
        ENCODING,
        "MediaEncodingType",
      ),
    );
  }
}

idl(MediaCapabilities);

export function mediaCapabilities(): MediaCapabilities {
  cached.instance ??= new MediaCapabilities(INTERNAL);
  return cached.instance;
}
