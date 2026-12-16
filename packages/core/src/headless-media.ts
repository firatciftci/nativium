import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { MediaSourceFormat } from "./web/media.native.ts";
import { binding } from "./binding.ts";
import { trackBinding } from "./headless-tracks.ts";
import { nodeFetch } from "./headless-web.ts";
import { imageSize } from "./image-size.ts";

type Send = (type: string, detail: Record<string, unknown> | null) => void;
type Props = Record<string, unknown>;
type Probe = { duration: number; width: number; height: number };
type Span = { id: number; start: number; end: number };
type Pcm = { channels: number; samples: Int16Array };
type Chunk = { start: number; pcm: Pcm };

const decodePcm = (
  binding as {
    audioDecodePcm?: (bytes: Uint8Array, sampleRate: number) => Pcm | null;
  }
).audioDecodePcm;

function adtsFields(config: Uint8Array): [number, number, number] | null {
  for (let at = 4; at < config.length - 2; at += 1) {
    if (config[at] !== 5) continue;
    let index = at + 1;
    while (index < config.length && ((config[index] ?? 0) & 0x80) !== 0)
      index += 1;
    const first = config[index + 1] ?? 0;
    const second = config[index + 2] ?? 0;
    return [
      (first >> 3) - 1,
      ((first & 7) << 1) | (second >> 7),
      (second >> 3) & 15,
    ];
  }
  return null;
}

function adts(
  [profile, rate, channels]: [number, number, number],
  payload: Uint8Array,
): Uint8Array {
  const length = payload.length + 7;
  const framed = new Uint8Array(length);
  framed.set([
    0xff,
    0xf1,
    (profile << 6) | (rate << 2) | (channels >> 2),
    ((channels & 3) << 6) | (length >> 11),
    (length >> 3) & 0xff,
    ((length & 7) << 5) | 0x1f,
    0xfc,
  ]);
  framed.set(payload, 7);
  return framed;
}

const SPEED = 8;
const TAP_RATE = 48_000;
const TICK = 30;
const FRAME_RATE = 30;
const PICTURE_WIDTH = 160;
const MP3_RATES = [
  0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320,
];
const MP3_LOW_RATES = [
  0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160,
];
const MP3_SAMPLES = [44_100, 48_000, 32_000];

function isMatch(
  bytes: Uint8Array,
  pattern: Array<number>,
  index: number,
): boolean {
  for (const [offset, value] of pattern.entries())
    if (bytes[index + offset] !== value) return false;
  return true;
}

function find(bytes: Uint8Array, pattern: Array<number>, from = 0): number {
  for (let index = from; index <= bytes.length - pattern.length; index += 1)
    if (isMatch(bytes, pattern, index)) return index;
  return -1;
}

function ascii(text: string): Array<number> {
  return [...text].map((character) => character.codePointAt(0) ?? 0);
}

function probeMp4(bytes: Uint8Array, view: DataView): Probe | null {
  const header = find(bytes, ascii("mvhd"));
  if (header < 0) return null;
  const isLong = bytes[header + 4] === 1;
  const timescale = view.getUint32(header + (isLong ? 24 : 16));
  const duration = isLong
    ? Number(view.getBigUint64(header + 28))
    : view.getUint32(header + 20);
  let width = 0;
  let height = 0;
  for (
    let at = find(bytes, ascii("tkhd"));
    at >= 0;
    at = find(bytes, ascii("tkhd"), at + 4)
  ) {
    const end = at - 4 + view.getUint32(at - 4);
    width = view.getUint32(end - 8) / 65_536;
    height = view.getUint32(end - 4) / 65_536;
    if (width > 0) break;
  }
  return {
    duration: duration === 0 ? Infinity : duration / timescale,
    width,
    height,
  };
}

function ebmlNumber(
  bytes: Uint8Array,
  view: DataView,
  id: Array<number>,
  from = 0,
): number {
  const at = find(bytes, id, from);
  if (at < 0) return NaN;
  const size = bytes[at + id.length] ?? 0;
  const start = at + id.length + 1;
  const isFloat = id.length === 2 && id[0] === 0x44;
  if (size === 0x88 && isFloat) return view.getFloat64(start);
  if (size === 0x84 && isFloat) return view.getFloat32(start);
  let value = 0;
  for (let index = 0; index < (size & 0x0f); index += 1)
    value = value * 256 + (bytes[start + index] ?? 0);
  return value;
}

function probeWebm(bytes: Uint8Array, view: DataView): Probe {
  const scale = ebmlNumber(bytes, view, [0x2a, 0xd7, 0xb1]);
  const duration = ebmlNumber(bytes, view, [0x44, 0x89]);
  const video = find(bytes, [0xe0]);
  const width = ebmlNumber(bytes, view, [0xb0], video);
  const height = ebmlNumber(bytes, view, [0xba], video);
  return {
    duration: Number.isNaN(duration)
      ? Infinity
      : (duration * (Number.isNaN(scale) ? 1_000_000 : scale)) / 1e9,
    width: Number.isNaN(width) ? 0 : width,
    height: Number.isNaN(height) ? 0 : height,
  };
}

function probeMp3(bytes: Uint8Array, view: DataView): Probe | null {
  let start = 0;
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33)
    start =
      10 +
      (((bytes[6] ?? 0) << 21) |
        ((bytes[7] ?? 0) << 14) |
        ((bytes[8] ?? 0) << 7) |
        (bytes[9] ?? 0));
  if (bytes[start] !== 0xff || ((bytes[start + 1] ?? 0) & 0xe0) !== 0xe0)
    return null;
  const header = view.getUint32(start);
  const isMpeg1 = ((header >> 19) & 3) === 3;
  const rate = (isMpeg1 ? MP3_RATES : MP3_LOW_RATES)[(header >> 12) & 15] ?? 0;
  const sampleRate =
    (MP3_SAMPLES[(header >> 10) & 3] ?? 44_100) / (isMpeg1 ? 1 : 2);
  const info = Math.max(
    find(bytes, ascii("Info"), start),
    find(bytes, ascii("Xing"), start),
  );
  if (info > 0 && info < start + 64 && (view.getUint32(info + 4) & 1) === 1) {
    const frames = view.getUint32(info + 8);
    return {
      duration: (frames * (isMpeg1 ? 1152 : 576)) / sampleRate,
      width: 0,
      height: 0,
    };
  }
  if (rate === 0) return null;
  return {
    duration: ((bytes.length - start) * 8) / (rate * 1000),
    width: 0,
    height: 0,
  };
}

function probeWav(bytes: Uint8Array, view: DataView): Probe | null {
  let byteRate = 0;
  for (let at = 12; at + 8 <= bytes.length;) {
    const size = view.getUint32(at + 4, true);
    if (isMatch(bytes, ascii("fmt "), at) && at + 16 <= bytes.length)
      byteRate = view.getUint32(at + 16, true);
    if (isMatch(bytes, ascii("data"), at))
      return byteRate === 0
        ? null
        : {
            duration: Math.min(size, bytes.length - at - 8) / byteRate,
            width: 0,
            height: 0,
          };
    at += 8 + size + (size % 2);
  }
  return null;
}

function probeMedia(bytes: Uint8Array): Probe | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (isMatch(bytes, ascii("RIFF"), 0) && isMatch(bytes, ascii("WAVE"), 8))
    return probeWav(bytes, view);
  if (find(bytes.subarray(0, 64), ascii("ftyp")) >= 0)
    return probeMp4(bytes, view);
  if (
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  )
    return probeWebm(bytes, view);
  return probeMp3(bytes, view);
}

async function bytesOf(src: string): Promise<Uint8Array> {
  if (src.startsWith("file:"))
    return new Uint8Array(await readFile(fileURLToPath(src)));
  if (src.startsWith("blob:")) {
    const stored = (
      binding as { blobsRead: (url: string) => { data: Uint8Array } | null }
    ).blobsRead(src.split("#", 1)[0] ?? src);
    if (stored != null) return new Uint8Array(stored.data);
    const [{ resolveBlobURL }, { blobBytes }] = await Promise.all([
      import("./web/blob-url.ts"),
      import("./web/form-data.ts"),
    ]);
    const blob = resolveBlobURL(src);
    if (blob == null) throw new Error("404");
    return blobBytes(blob);
  }
  const response = await nodeFetch(src);
  if (!response.ok) throw new Error(String(response.status));
  return new Uint8Array(await response.arrayBuffer());
}

export class HeadlessMedia {
  private readonly send: Send;
  private src = "";
  private poster = "";
  private probe: Probe | null = null;
  private time = 0;
  private rate = 1;
  private isPlaying = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private generation = 0;
  private source = 0;
  private sourceEnded = false;
  private spans = new Map<number, Array<Span>>();
  private audioFormats = new Map<string, [number, number, number]>();
  private chunks: Array<Chunk> = [];
  private tap = 0;
  private pcm: Pcm | null = null;
  private volume = 1;
  private isMuted = false;

  constructor(_node: number, props: Props, send: Send) {
    this.send = send;
    this.update(0, props);
  }

  private async load(src: string): Promise<void> {
    this.generation += 1;
    const generation = this.generation;
    this.probe = null;
    this.time = 0;
    this.stop();
    if (src === "") return;
    let found: Probe | null = null;
    this.pcm = null;
    try {
      const bytes = await bytesOf(src);
      found = probeMedia(bytes);
      if (found != null) this.pcm = decodePcm?.(bytes, TAP_RATE) ?? null;
    } catch {
      found = null;
    }
    if (generation !== this.generation) return;
    if (found == null || Number.isNaN(found.duration)) {
      this.send("error", {
        code: 4,
        message: "MEDIA_ELEMENT_ERROR: Format error",
      });
      return;
    }
    this.probe = found;
    const isLive = found.duration === Infinity;
    this.send("metadata", { ...found, live: isLive });
    this.send("buffered", {
      buffered: [[0, isLive ? 0 : found.duration]],
      seekable: [[0, isLive ? 0 : found.duration]],
      done: true,
    });
    this.send("ready", { level: 4 });
    this.run();
  }

  private async loadPoster(poster: string): Promise<void> {
    if (poster === "") return;
    let size: ReturnType<typeof imageSize> = null;
    try {
      size = imageSize(await bytesOf(poster));
    } catch {
      return;
    }
    if (size == null || poster !== this.poster) return;
    this.send("poster", { width: size[0], height: size[1] });
  }

  private playableEnd(): number {
    const last = this.lastEnd();
    let limit = Infinity;
    for (const spans of this.spans.values()) {
      let end = this.time;
      let trackEnd = 0;
      const sorted = spans.toSorted((a, b) => a.start - b.start);
      for (const span of sorted) {
        trackEnd = Math.max(trackEnd, span.end);
        if (span.start <= end + 0.1 && span.end > end) end = span.end;
      }
      if (this.sourceEnded && end >= trackEnd - 1e-6) end = last;
      limit = Math.min(limit, end);
    }
    return this.spans.size === 0 ? this.time : limit;
  }

  private lastEnd(): number {
    let end = 0;
    for (const spans of this.spans.values())
      for (const span of spans) end = Math.max(end, span.end);
    return end;
  }

  private sourceTick(): void {
    const limit = this.playableEnd();
    const from = this.time;
    this.time = Math.min(
      limit,
      this.time + (TICK / 1000) * (this.tap === 0 ? SPEED : 1) * this.rate,
    );
    for (const chunk of this.chunks)
      this.pushTap(chunk.pcm, chunk.start, from, this.time);
    this.send("time", { time: this.time });
    if (!this.sourceEnded || this.time < this.lastEnd() - 1e-3) return;
    this.stop();
    this.send("ended", null);
  }

  private run(): void {
    if (this.source !== 0) {
      if (!this.isPlaying) this.stop();
      else
        this.timer ??= setInterval(() => {
          this.sourceTick();
        }, TICK);
      return;
    }
    const shouldRun = this.isPlaying && this.probe != null;
    if (!shouldRun) {
      this.stop();
      return;
    }
    this.timer ??= setInterval(() => {
      this.tick();
    }, TICK);
  }

  private tick(): void {
    const { probe } = this;
    if (probe == null) return;
    const from = this.time;
    this.time = Math.min(
      probe.duration,
      this.time + (TICK / 1000) * (this.tap === 0 ? SPEED : 1) * this.rate,
    );
    if (this.pcm != null) this.pushTap(this.pcm, 0, from, this.time);
    this.send("time", { time: this.time });
    if (this.time < probe.duration) return;
    this.stop();
    this.send("ended", null);
  }

  private pushTap(pcm: Pcm, offset: number, from: number, to: number): void {
    if (this.tap === 0 || to <= from) return;
    const total = pcm.samples.length / pcm.channels;
    const start = Math.max(
      0,
      Math.min(total, Math.round((from - offset) * TAP_RATE)),
    );
    const end = Math.max(
      0,
      Math.min(total, Math.round((to - offset) * TAP_RATE)),
    );
    if (end <= start) return;
    const samples = pcm.samples.slice(start * pcm.channels, end * pcm.channels);
    const gain = this.isMuted ? 0 : this.volume;
    for (const [index, sample] of samples.entries())
      samples[index] = Math.round(sample * gain);
    trackBinding.trackSourcePushAudio(
      this.tap,
      samples,
      pcm.channels,
      TAP_RATE,
      from * 1e6,
    );
  }

  private stop(): void {
    if (this.timer != null) clearInterval(this.timer);
    this.timer = null;
  }

  private frameSize(): [number, number] {
    if (this.probe != null && this.probe.width > 0)
      return [this.probe.width, this.probe.height];
    return this.source === 0 ? [0, 0] : [16, 9];
  }

  update(_changed: number, props: Props): { width: number; height: number } {
    if (typeof props.rate === "number") this.rate = props.rate;
    if (typeof props.tap === "number") this.tap = props.tap;
    if (typeof props.volume === "number") this.volume = props.volume;
    if (typeof props.muted === "boolean") this.isMuted = props.muted;
    if (typeof props.playing === "boolean") this.isPlaying = props.playing;
    if (typeof props.sourceEnded === "boolean")
      this.sourceEnded = props.sourceEnded;
    if (typeof props.source === "number" && props.source !== this.source) {
      this.source = props.source;
      this.spans.clear();
      this.time = 0;
      this.stop();
    }
    if (typeof props.poster === "string" && props.poster !== this.poster) {
      this.poster = props.poster;
      void this.loadPoster(props.poster);
    }
    if (typeof props.src === "string" && props.src !== this.src) {
      this.src = props.src;
      void this.load(props.src);
    } else this.run();
    return { width: 0, height: 0 };
  }

  seek(time: number): void {
    this.stop();
    this.time = time;
    setTimeout(() => {
      this.send("seeked", { time: this.time });
      this.send("ready", { level: 4 });
      this.run();
    }, 5);
  }

  sourceFormat(
    track: number,
    format: number,
    described: MediaSourceFormat,
  ): void {
    if (described.kind !== "audio" || !described.codec.startsWith("mp4a"))
      return;
    const fields = adtsFields(new Uint8Array(described.config));
    if (fields != null) this.audioFormats.set(`${track} ${format}`, fields);
  }

  sourceFrames(track: number, packed: ArrayBuffer): void {
    const view = new DataView(packed);
    const count = view.getUint32(0, true);
    const spans = this.spans.get(track) ?? [];
    const framed: Array<Uint8Array> = [];
    let payload = 8 + 40 * count;
    for (let index = 0; index < count; index += 1) {
      const at = 8 + index * 40;
      const start = view.getFloat64(at + 16, true);
      const size = view.getUint32(at + 12, true);
      const fields = this.audioFormats.get(
        `${track} ${view.getUint32(at + 4, true)}`,
      );
      if (fields != null && this.tap !== 0)
        framed.push(adts(fields, new Uint8Array(packed, payload, size)));
      payload += size;
      spans.push({
        id: view.getUint32(at, true),
        start,
        end: start + view.getFloat64(at + 32, true),
      });
    }
    this.spans.set(track, spans);
    if (framed.length === 0) return;
    let length = 0;
    for (const each of framed) length += each.length;
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const each of framed) {
      bytes.set(each, offset);
      offset += each.length;
    }
    const pcm = decodePcm?.(bytes, TAP_RATE);
    if (pcm == null) return;
    const start = view.getFloat64(8 + 16, true);
    const end = start + pcm.samples.length / pcm.channels / TAP_RATE;
    this.chunks = this.chunks.filter(
      (chunk) => chunk.start < start - 1e-3 || chunk.start >= end,
    );
    this.chunks.push({ start, pcm });
  }

  sourceRemove(track: number, ids: ArrayBuffer): void {
    const removed = new Set(new Uint32Array(ids));
    this.spans.set(
      track,
      (this.spans.get(track) ?? []).filter((span) => !removed.has(span.id)),
    );
  }

  pictureInPicture(isActive: boolean): void {
    const [width, height] = this.frameSize();
    setTimeout(() => {
      this.send("picture", {
        active: isActive && width > 0,
        width: isActive ? PICTURE_WIDTH : 0,
        height:
          isActive && width > 0
            ? Math.round((PICTURE_WIDTH * height) / width)
            : 0,
      });
    }, 0);
  }

  quality(): { total: number; dropped: number } {
    const rate = this.frameSize()[0] === 0 ? 0 : FRAME_RATE;
    return { total: Math.floor(this.time * rate), dropped: 0 };
  }

  fullscreen(isActive: boolean): void {
    setTimeout(() => {
      this.send("fullscreen", { active: isActive });
    }, 0);
  }

  frame(): null {
    return null;
  }

  close(): void {
    this.generation += 1;
    this.stop();
  }
}
