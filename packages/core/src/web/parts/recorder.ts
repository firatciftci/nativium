import type { Host } from "#host";
import type { MediaStreamTrack } from "#web/mediastream";
import { useFamily } from "#native/linked";
import {
  dispatch,
  DOMException,
  ErrorEvent,
  Event,
  EventTarget,
  missingArguments,
  trust,
  withEventHandlers,
} from "#web/events";
import { idl } from "#web/idl";
import { hostTrack, MediaStream, observeStream } from "#web/mediastream";

export type RecorderHost = {
  create: (
    config: string,
    events: (kind: number, value: number) => void,
  ) => number;
  pause: (id: number) => void;
  resume: (id: number) => void;
  flush: (id: number) => void;
  stop: (id: number) => void;
  take: (id: number) => Uint8Array;
  level: (id: number) => number;
  error: (id: number) => string;
  release: (id: number) => void;
  live: () => number;
  capabilities: () => string;
};

type Capabilities = {
  h264: Array<number>;
  av1: boolean;
  aac: boolean;
  accelerated: Array<VideoCodec>;
};

const DATA = 1;
const STARTED = 2;
const ERROR = 3;

const MAX_INT = 2_147_483_647;
const SMALLEST_OPUS = 5000;
const LARGEST_OPUS = 510_000;
const SMALLEST_VPX = 75_000;
const DEFAULT_VIDEO = 2_500_000;
const DEFAULT_AUDIO = 128_000;

type VideoCodec = "vp8" | "vp9" | "h264" | "av1";
type AudioCodec = "opus" | "pcm" | "aac";

const loaded: { host?: RecorderHost | null; capabilities?: Capabilities } = {};

function findHost(): RecorderHost | null {
  if (loaded.host === undefined) {
    const native = Reflect.get(globalThis, "__nativium") as Host | undefined;
    loaded.host = native?.recorder?.() ?? null;
  }
  return loaded.host;
}

function capabilities(): Capabilities {
  if (loaded.capabilities == null) {
    const host = findHost();
    loaded.capabilities =
      host == null
        ? { h264: [], av1: false, aac: false, accelerated: [] }
        : (JSON.parse(host.capabilities()) as Capabilities);
  }
  return loaded.capabilities;
}

function recorderHost(): RecorderHost {
  findHost();
  if (loaded.host == null)
    throw new DOMException(
      "Failed to execute 'start' on 'MediaRecorder': There was an error starting the MediaRecorder.",
      "NotSupportedError",
    );
  return loaded.host;
}

function readValue(rest: string): [string, string] {
  if (!rest.startsWith('"')) {
    const next = rest.indexOf(";");
    return next === -1
      ? [rest.trim(), ""]
      : [rest.slice(0, next).trim(), rest.slice(next + 1)];
  }
  const quoted = /^"((?:[^"\\]|\\.)*)"?/.exec(rest);
  const after = rest.slice(quoted?.[0].length ?? rest.length);
  const next = after.indexOf(";");
  return [
    (quoted?.[1] ?? "").replaceAll(/\\(.)/g, "$1"),
    next === -1 ? "" : after.slice(next + 1),
  ];
}

function contentType(text: string): { type: string; codecs: string } {
  const trimmed = text.trim();
  const semicolon = trimmed.indexOf(";");
  if (semicolon === -1) return { type: trimmed, codecs: "" };
  let codecs = "";
  let rest = trimmed.slice(semicolon + 1);
  while (rest.includes("=")) {
    const equals = rest.indexOf("=");
    const name = rest.slice(0, equals).trim().toLowerCase();
    const [value, remaining] = readValue(rest.slice(equals + 1).trimStart());
    if (name === "codecs") codecs = value;
    rest = remaining;
  }
  return { type: trimmed.slice(0, semicolon).trim(), codecs };
}

function splitCodecs(codecs: string): Array<string> {
  return codecs
    .replaceAll(/^"+|"+$/g, "")
    .split(",")
    .map((codec) => codec.trim())
    .filter((codec) => codec !== "");
}

const lower = (text: string): string => text.toLowerCase();

function isVideoType(type: string): boolean {
  return (
    ["video/webm", "video/x-matroska", "video/matroska"].includes(
      lower(type),
    ) || type === "video/mp4"
  );
}

function isAudioType(type: string): boolean {
  return (
    ["audio/webm", "audio/x-matroska", "audio/matroska"].includes(
      lower(type),
    ) || type === "audio/mp4"
  );
}

function isMp4(type: string): boolean {
  return ["video/mp4", "audio/mp4"].includes(lower(type));
}

type Parsed = { codec: "h264" | "av1" | "other"; profile: number };

function parseVideoCodec(codec: string): Parsed | null {
  const avc = /^avc[13]\.([\da-f]{2})[\da-f]{4}$/i.exec(codec);
  if (avc != null)
    return { codec: "h264", profile: Number.parseInt(avc[1] ?? "0", 16) };
  const av1 = /^av01\.(\d)\.\d\d[HM]\.\d\d(?:\.|$)/.exec(codec);
  if (av1 != null) return { codec: "av1", profile: Number(av1[1]) };
  return null;
}

const RELEVANT = {
  video: ["vp8", "vp9", "h264", "avc1", "avc3", "av01", "av1", "opus", "pcm"],
  audio: ["opus", "pcm"],
  mp4Video: ["avc1", "avc3", "mp4a.40.2", "vp9", "av01", "opus"],
  mp4Audio: ["mp4a.40.2", "opus"],
};

function isProfileSupported(
  name: string,
  parsed: Parsed | null,
  isMp4Type: boolean,
): boolean {
  const profile = isMp4Type ? parsed?.profile : undefined;
  if (/^(?:h264|avc1|avc3)/i.test(name))
    return capabilities().h264.includes(profile ?? 66);
  if (/^av0?1/i.test(name)) return (profile ?? 0) === 0 && capabilities().av1;
  return true;
}

function canSupportCodec(type: string, codec: string): boolean {
  if (codec === "mp4a.40.2" && !capabilities().aac) return false;
  const isVideo = isVideoType(type);
  if (isMp4(type)) {
    const relevant = isVideo ? RELEVANT.mp4Video : RELEVANT.mp4Audio;
    if (!isVideo) return relevant.includes(codec);
    const parsed = parseVideoCodec(codec);
    return (
      (relevant.includes(codec) || parsed != null) &&
      isProfileSupported(codec, parsed, true)
    );
  }
  const dot = codec.indexOf(".");
  const name = lower(dot === -1 ? codec : codec.slice(0, dot));
  const relevant = isVideo ? RELEVANT.video : RELEVANT.audio;
  return (
    relevant.includes(name) &&
    (!isVideo || isProfileSupported(name, null, false))
  );
}

function canSupportMimeType(type: string, codecs: string): boolean {
  if (type === "") return true;
  if (!isVideoType(type) && !isAudioType(type)) return false;
  return splitCodecs(codecs).every((codec) => canSupportCodec(type, codec));
}

type VideoProfile = { codec: VideoCodec | null; profile: number | null };

function profileFromTag(codecs: string): VideoProfile | null {
  for (const tag of ["avc1", "avc3"]) {
    const start = codecs.indexOf(tag);
    if (start === -1) continue;
    const end = codecs.indexOf(",");
    const id = codecs
      .slice(start, start + (end === -1 ? codecs.length : end))
      .trim();
    const parsed = parseVideoCodec(id);
    if (parsed?.codec === "h264")
      return { codec: "h264", profile: parsed.profile };
  }
  return null;
}

function videoProfile(codecs: string): VideoProfile {
  const text = lower(codecs);
  let codec: VideoCodec | null = null;
  if (text.includes("vp8")) codec = "vp8";
  if (text.includes("vp9")) codec = "vp9";
  if (text.includes("h264") || text.includes("avc1") || text.includes("avc3"))
    codec = "h264";
  const tagged = profileFromTag(codecs);
  if (tagged != null) return tagged;
  if (text.includes("av01") || text.includes("av1")) codec = "av1";
  return { codec, profile: null };
}

const CONTAINERS: Record<VideoCodec, Array<string>> = {
  vp8: ["matroska", "webm"],
  vp9: ["matroska", "webm", "mp4"],
  h264: ["matroska", "mp4"],
  av1: ["webm", "matroska", "mp4"],
};

function containerOf(type: string): string {
  if (lower(type).includes("mp4")) return "mp4";
  return lower(type).includes("matroska") ? "matroska" : "webm";
}

function preferredCodec(type: string): VideoCodec {
  const container = containerOf(type);
  for (const codec of capabilities().accelerated)
    if (CONTAINERS[codec].includes(container)) return codec;
  return container === "mp4" ? "vp9" : "vp8";
}

function audioCodec(codecs: string): AudioCodec | null {
  const text = lower(codecs);
  if (text.includes("opus")) return "opus";
  if (text.includes("pcm")) return "pcm";
  if (text.includes("mp4a.40.2")) return "aac";
  return null;
}

function uint32(value: unknown): number {
  return Number(value) >>> 0;
}

function finiteNumber(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) : 0;
}

type Options = {
  mimeType: string;
  audioBitsPerSecond?: number;
  videoBitsPerSecond?: number;
  bitsPerSecond?: number;
  constant: boolean;
  keyDuration?: number;
  keyCount?: number;
};

function readOptions(options: unknown): Options {
  const prefix = "Failed to construct 'MediaRecorder': ";
  if (
    options != null &&
    typeof options !== "object" &&
    typeof options !== "function"
  )
    throw new TypeError(
      `${prefix}The provided value is not of type 'MediaRecorderOptions'.`,
    );
  const source = (options ?? {}) as Record<string, unknown>;
  const read: Options = { mimeType: "", constant: false };
  const mode = source.audioBitrateMode;
  if (mode !== undefined) {
    const text = String(mode);
    if (text !== "constant" && text !== "variable")
      throw new TypeError(
        `${prefix}Failed to read the 'audioBitrateMode' property from 'MediaRecorderOptions': The provided value '${text}' is not a valid enum value of type BitrateMode.`,
      );
    read.constant = text === "constant";
  }
  const audio = source.audioBitsPerSecond;
  if (audio !== undefined) read.audioBitsPerSecond = uint32(audio);
  const overall = source.bitsPerSecond;
  if (overall !== undefined) read.bitsPerSecond = uint32(overall);
  const mime = source.mimeType;
  if (mime !== undefined) read.mimeType = String(mime);
  const video = source.videoBitsPerSecond;
  if (video !== undefined) read.videoBitsPerSecond = uint32(video);
  const count = source.videoKeyFrameIntervalCount;
  if (count !== undefined) read.keyCount = uint32(count);
  const duration = source.videoKeyFrameIntervalDuration;
  if (duration !== undefined)
    read.keyDuration = Math.max(0, finiteNumber(duration));
  return read;
}

const clampAudio = (bps: number): number =>
  Math.min(LARGEST_OPUS, Math.max(SMALLEST_OPUS, bps));
const clampVideo = (bps: number): number => Math.max(SMALLEST_VPX, bps);

type State = "inactive" | "recording" | "paused";

type Slot = {
  stream: MediaStream;
  mimeType: string;
  state: State;
  audioBps: number;
  videoBps: number;
  overallBps: number | null;
  constant: boolean;
  type: string;
  passthrough: boolean;
  video: VideoProfile;
  inBand: boolean;
  audio: AudioCodec;
  keyCount: number | undefined;
  keyDuration: number | undefined;
  native: number;
  timeslice: number;
  sliceOrigin: number;
  emittedStart: boolean;
  recorded: { video: boolean; audio: boolean };
  parts: Array<Uint8Array> | null;
  partsType: string;
  firstChunk: number | null;
  scheduled: Array<Event>;
  unobserve: (() => void) | null;
  level: number;
};

const slots = new WeakMap<object, Slot>();

function slotOf(self: unknown): Slot {
  const found = slots.get(self as object);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

const released = new FinalizationRegistry<number>((id) => {
  loaded.host?.release(id);
});

function scheduleEvent(
  recorder: MediaRecorder,
  slot: Slot,
  event: Event,
): void {
  slot.scheduled.push(event);
  if (slot.scheduled.length !== 1) return;
  setTimeout(() => {
    const events = slot.scheduled;
    slot.scheduled = [];
    for (const item of events) {
      trust(item);
      dispatch(recorder, item);
    }
  }, 0);
}

function hex(value: number): string {
  return value.toString(16).padStart(2, "0");
}

function videoName(slot: Slot): string {
  const { codec, profile } = slot.video;
  if (codec !== "h264") return codec === "av1" ? "av01" : (codec ?? "");
  const tag = slot.inBand ? "avc3" : "avc1";
  return profile != null && slot.level > 0
    ? `${tag}.${hex(profile)}00${hex(slot.level)}`
    : tag;
}

function actualContainer(slot: Slot, hasVideo: boolean): string {
  if (!hasVideo) return slot.passthrough ? "audio/webm" : slot.type;
  if (slot.video.codec !== "h264")
    return slot.passthrough ? "video/webm" : slot.type;
  const isNamed =
    !slot.passthrough &&
    ["video/mp4", "video/matroska", "video/x-matroska"].includes(
      lower(slot.type),
    );
  return isNamed ? slot.type : "video/x-matroska";
}

function actualMimeType(slot: Slot): string {
  const { video: hasVideo, audio: hasAudio } = slot.recorded;
  if (!hasVideo && !hasAudio) return "";
  const names: Array<string> = [];
  if (hasVideo) names.push(videoName(slot));
  if (hasAudio) names.push(slot.audio === "aac" ? "mp4a.40.2" : slot.audio);
  return `${actualContainer(slot, hasVideo)};codecs=${names.join(",")}`;
}

function maybeEmitStart(recorder: MediaRecorder, slot: Slot): void {
  if (slot.emittedStart) return;
  if (slot.native !== 0) slot.level = recorderHost().level(slot.native);
  slot.mimeType = actualMimeType(slot);
  scheduleEvent(recorder, slot, new Event("start"));
  slot.emittedStart = true;
}

function writeData(
  recorder: MediaRecorder,
  slot: Slot,
  data: Uint8Array | null,
  isLast: boolean,
  error: Event | null,
): void {
  maybeEmitStart(recorder, slot);
  if (error != null) scheduleEvent(recorder, slot, error);
  if (slot.parts == null) {
    slot.parts = [];
    slot.partsType = slot.mimeType;
  }
  if (data != null && data.length > 0) slot.parts.push(data);
  if (!isLast) return;
  const blob = new Blob(slot.parts as Array<BlobPart>, {
    type: slot.partsType,
  });
  slot.parts = null;
  const now = performance.now();
  let timecode = 0;
  if (slot.firstChunk == null) slot.firstChunk = now;
  else timecode = now - slot.firstChunk;
  scheduleEvent(
    recorder,
    slot,
    new BlobEvent("dataavailable", { data: blob, timecode }),
  );
}

function handlerWrite(
  recorder: MediaRecorder,
  slot: Slot,
  data: Uint8Array,
): void {
  const now = performance.now();
  const isLast =
    slot.timeslice === 0 ||
    (slot.timeslice !== Infinity && now > slot.sliceOrigin + slot.timeslice);
  if (isLast) slot.sliceOrigin = now;
  writeData(recorder, slot, data, isLast, null);
}

function drain(recorder: MediaRecorder, slot: Slot): void {
  if (slot.native === 0) return;
  const bytes = recorderHost().take(slot.native);
  if (bytes.length > 0) handlerWrite(recorder, slot, bytes);
}

function stopRecording(
  recorder: MediaRecorder,
  slot: Slot,
  error: Event | null,
): void {
  if (slot.state === "inactive") return;
  slot.state = "inactive";
  slot.unobserve?.();
  slot.unobserve = null;
  const id = slot.native;
  slot.native = 0;
  if (id !== 0) {
    const host = recorderHost();
    host.stop(id);
    const bytes = host.take(id);
    slot.level = host.level(id);
    host.release(id);
    released.unregister(recorder);
    if (bytes.length > 0) writeData(recorder, slot, bytes, false, null);
  }
  writeData(recorder, slot, null, true, error);
  scheduleEvent(recorder, slot, new Event("stop"));
  slot.emittedStart = false;
}

function startError(): DOMException {
  return new DOMException(
    "Failed to execute 'start' on 'MediaRecorder': There was an error starting the MediaRecorder.",
    "NotSupportedError",
  );
}

function liveTrack(
  track: MediaStreamTrack | undefined,
): MediaStreamTrack | null {
  return track != null && track.readyState !== "ended" ? track : null;
}

type Tracks = {
  video: MediaStreamTrack | null;
  audio: MediaStreamTrack | null;
};

function startTracks(slot: Slot): Tracks {
  const audioTracks = slot.stream.getAudioTracks();
  const videoTracks = slot.stream.getVideoTracks();
  if (audioTracks.length === 0) {
    slot.audioBps = 0;
    if (slot.overallBps != null) slot.videoBps = clampVideo(slot.overallBps);
  }
  if (videoTracks.length === 0) {
    slot.videoBps = 0;
    if (slot.overallBps != null) slot.audioBps = clampAudio(slot.overallBps);
  }
  const tracks = {
    video: liveTrack(videoTracks[0]),
    audio: liveTrack(audioTracks[0]),
  };
  const isVideo = slot.type === "" || isVideoType(slot.type);
  const isAudio = isVideo || isAudioType(slot.type);
  if (
    (tracks.video == null && tracks.audio == null) ||
    (!isVideo && tracks.video != null) ||
    (!isAudio && tracks.audio != null)
  )
    throw startError();
  slot.state = "recording";
  slot.recorded = {
    video: videoTracks.length > 0,
    audio: audioTracks.length > 0,
  };
  return tracks;
}

function nativeConfig(slot: Slot, tracks: Tracks, slice: number): object {
  const { video, audio } = tracks;
  let container = "webm";
  if (isMp4(slot.type)) container = "mp4";
  else if (slot.video.codec === "h264") container = "matroska";
  return {
    container,
    sliceMs: slot.timeslice === Infinity ? null : slice,
    video: video && {
      track: hostTrack(video),
      codec: slot.video.codec,
      bitrate: slot.videoBps,
      keyCount: slot.keyCount ?? null,
      keyDurationMs: slot.keyDuration ?? null,
      inBand: slot.inBand,
      profile: slot.video.profile,
    },
    audio: audio && {
      track: hostTrack(audio),
      codec: slot.audio,
      bitrate: slot.audioBps,
      constant: slot.constant,
    },
  };
}

function onStreamChange(
  recorder: MediaRecorder,
  slot: Slot,
  change: "added" | "removed" | "ended",
): void {
  if (slot.state === "inactive") return;
  if (change !== "ended") {
    onError(
      recorder,
      slot,
      "InvalidModificationError",
      `Tracks in MediaStream were ${change}.`,
    );
    return;
  }
  if (slot.stream.getTracks().every((track) => track.readyState === "ended"))
    stopRecording(recorder, slot, null);
}

function onError(
  recorder: MediaRecorder,
  slot: Slot,
  name: string,
  message: string,
): void {
  stopRecording(
    recorder,
    slot,
    new ErrorEvent("error", { error: new DOMException(message, name) }),
  );
}

export class MediaRecorder extends EventTarget {
  static isTypeSupported(type: unknown): boolean {
    if (arguments.length === 0)
      throw missingArguments("MediaRecorder", 1, 0, "isTypeSupported");
    const { type: parsed, codecs } = contentType(String(type));
    return canSupportMimeType(parsed, codecs);
  }

  constructor(stream: unknown, options?: unknown) {
    if (arguments.length === 0) throw missingArguments("MediaRecorder", 1, 0);
    if (!(stream instanceof MediaStream))
      throw new TypeError(
        "Failed to construct 'MediaRecorder': parameter 1 is not of type 'MediaStream'.",
      );
    const read = readOptions(options);
    super();
    if (read.keyDuration !== undefined && read.keyCount !== undefined)
      throw new DOMException(
        "Failed to construct 'MediaRecorder': Both videoKeyFrameIntervalDuration and videoKeyFrameIntervalCount can't be specified.",
        "NotSupportedError",
      );
    let audioBps = read.audioBitsPerSecond;
    let videoBps = read.videoBitsPerSecond;
    let overallBps: number | null = null;
    if (audioBps !== undefined) audioBps = Math.min(audioBps, MAX_INT);
    if (videoBps !== undefined) videoBps = Math.min(videoBps, MAX_INT);
    if (read.bitsPerSecond !== undefined) {
      overallBps = Math.min(read.bitsPerSecond, MAX_INT);
      audioBps = clampAudio(Math.floor(overallBps / 10));
      videoBps = clampVideo(overallBps >= audioBps ? overallBps - audioBps : 0);
    }
    const { type, codecs } = contentType(read.mimeType);
    const isSupported = canSupportMimeType(type, codecs);
    const video = videoProfile(codecs);
    video.codec ??= preferredCodec(type);
    const lowered = lower(codecs);
    slots.set(this, {
      stream,
      mimeType: read.mimeType,
      state: "inactive",
      audioBps: audioBps ?? DEFAULT_AUDIO,
      videoBps: videoBps ?? DEFAULT_VIDEO,
      overallBps,
      constant: read.constant,
      type,
      passthrough: type === "",
      video,
      inBand: lowered.includes("hev1") || lowered.includes("avc3"),
      audio: audioCodec(codecs) ?? "opus",
      keyCount: read.keyCount,
      keyDuration: read.keyDuration,
      native: 0,
      timeslice: Infinity,
      sliceOrigin: 0,
      emittedStart: false,
      recorded: { video: false, audio: false },
      parts: null,
      partsType: "",
      firstChunk: null,
      scheduled: [],
      unobserve: null,
      level: 0,
    });
    if (!isSupported)
      throw new DOMException(
        `Failed to construct 'MediaRecorder': Failed to initialize native MediaRecorder the type provided (${read.mimeType}) is not supported.`,
        "NotSupportedError",
      );
  }

  get stream(): MediaStream {
    return slotOf(this).stream;
  }

  get mimeType(): string {
    return slotOf(this).mimeType;
  }

  get state(): State {
    return slotOf(this).state;
  }

  get videoBitsPerSecond(): number {
    return slotOf(this).videoBps;
  }

  get audioBitsPerSecond(): number {
    return slotOf(this).audioBps;
  }

  get audioBitrateMode(): string {
    return slotOf(this).constant ? "constant" : "variable";
  }

  start(timeslice?: unknown): void {
    const slot = slotOf(this);
    if (slot.state !== "inactive")
      throw new DOMException(
        `Failed to execute 'start' on 'MediaRecorder': The MediaRecorder's state is '${slot.state}'.`,
        "InvalidStateError",
      );
    if (slot.stream.getTracks().length === 0)
      throw new DOMException(
        "Failed to execute 'start' on 'MediaRecorder': The MediaRecorder cannot start becausethere are no audio or video tracks available.",
        "NotSupportedError",
      );
    useFamily("media-recorder");
    const tracks = startTracks(slot);
    const raw = timeslice === undefined ? MAX_INT : uint32(timeslice);
    const slice = raw > MAX_INT ? 0 : raw;
    slot.timeslice = slice === MAX_INT ? Infinity : slice;
    slot.sliceOrigin = performance.now();
    let host: RecorderHost;
    try {
      host = recorderHost();
    } catch {
      slot.state = "inactive";
      throw startError();
    }
    const self = new WeakRef(this);
    const id = host.create(
      JSON.stringify(nativeConfig(slot, tracks, slice)),
      (kind) => {
        const recorder = self.deref();
        if (recorder == null || slot.native !== id) return;
        switch (kind) {
          case DATA: {
            drain(recorder, slot);
            break;
          }
          case STARTED: {
            maybeEmitStart(recorder, slot);
            break;
          }
          case ERROR: {
            onError(recorder, slot, "EncodingError", host.error(id));
            break;
          }
          // No default
        }
      },
    );
    slot.native = id;
    released.register(this, id, this);
    slot.unobserve = observeStream(slot.stream, (change) => {
      setTimeout(() => {
        onStreamChange(this, slot, change);
      }, 0);
    });
  }

  stop(): void {
    const slot = slotOf(this);
    if (slot.state === "inactive") return;
    stopRecording(this, slot, null);
  }

  pause(): void {
    const slot = slotOf(this);
    if (slot.state === "inactive")
      throw new DOMException(
        "Failed to execute 'pause' on 'MediaRecorder': The MediaRecorder's state is 'inactive'.",
        "InvalidStateError",
      );
    if (slot.state === "paused") return;
    slot.state = "paused";
    if (slot.native !== 0) recorderHost().pause(slot.native);
    scheduleEvent(this, slot, new Event("pause"));
  }

  resume(): void {
    const slot = slotOf(this);
    if (slot.state === "inactive")
      throw new DOMException(
        "Failed to execute 'resume' on 'MediaRecorder': The MediaRecorder's state is 'inactive'.",
        "InvalidStateError",
      );
    if (slot.state === "recording") return;
    slot.state = "recording";
    if (slot.native !== 0) recorderHost().resume(slot.native);
    scheduleEvent(this, slot, new Event("resume"));
  }

  requestData(): void {
    const slot = slotOf(this);
    if (slot.state === "inactive")
      throw new DOMException(
        "Failed to execute 'requestData' on 'MediaRecorder': The MediaRecorder's state is 'inactive'.",
        "InvalidStateError",
      );
    if (slot.native !== 0) {
      recorderHost().flush(slot.native);
      drain(this, slot);
    }
    writeData(this, slot, null, true, null);
  }
}
withEventHandlers(MediaRecorder, [
  "start",
  "stop",
  "dataavailable",
  "pause",
  "resume",
  "error",
]);
idl(MediaRecorder);

const blobEvents = new WeakMap<object, { data: Blob; timecode: number }>();

export class BlobEvent extends Event {
  constructor(type: unknown, init?: unknown) {
    if (arguments.length < 2)
      throw missingArguments("BlobEvent", 2, arguments.length);
    const prefix = "Failed to construct 'BlobEvent': ";
    if (init != null && typeof init !== "object" && typeof init !== "function")
      throw new TypeError(
        `${prefix}The provided value is not of type 'BlobEventInit'.`,
      );
    const source = (init ?? {}) as Record<string, unknown> & EventInit;
    const data = source.data;
    if (data === undefined)
      throw new TypeError(
        `${prefix}Failed to read the 'data' property from 'BlobEventInit': Required member is undefined.`,
      );
    if (!(data instanceof Blob))
      throw new TypeError(
        `${prefix}Failed to read the 'data' property from 'BlobEventInit': Failed to convert value to 'Blob'.`,
      );
    let timecode = NaN;
    if (source.timecode !== undefined) {
      timecode = Number(source.timecode);
      if (!Number.isFinite(timecode))
        throw new TypeError(
          `${prefix}Failed to read the 'timecode' property from 'BlobEventInit': The provided double value is non-finite.`,
        );
    }
    super(String(type), source);
    blobEvents.set(this, { data, timecode });
  }

  get data(): Blob {
    const found = blobEvents.get(this);
    if (found == null) throw new TypeError("Illegal invocation");
    return found.data;
  }

  get timecode(): number {
    const found = blobEvents.get(this);
    if (found == null) throw new TypeError("Illegal invocation");
    return found.timecode;
  }
}
idl(BlobEvent);
