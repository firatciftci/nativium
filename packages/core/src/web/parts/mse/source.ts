import type {
  SourceLink,
  SourceOutput,
  SourceSink,
} from "#web/media-source-link";
import { nativeHost } from "#connection";
import {
  dispatch,
  DOMException,
  Event,
  EventTarget,
  QuotaExceededError,
  trust,
  withEventHandlers,
} from "#web/events";
import { idl, illegal } from "#web/idl";
import { linkSource, newTimeRanges } from "#web/media-source-link";
import type { MediaSourceHandle } from "./handle.ts";
import type { Box, Mp4Defaults, Mp4Init, Mp4Sample, Mp4Track } from "./mp4.ts";
import { sourceHandle } from "./handle.ts";
import { boxes, parseFragment, parseInit, trackDefaults } from "./mp4.ts";

type Range = [number, number];
type ReadyState = "closed" | "open" | "ended";
type Mode = "segments" | "sequence";

type Frame = {
  id: number;
  pts: number;
  dts: number;
  end: number;
  isSync: boolean;
  format: number;
  append: number;
};

type Track = {
  host: number;
  kind: "audio" | "video";
  frames: Array<Frame>;
  lastDts: number | null;
  lastDuration: number;
  highestEnd: number | null;
  needsRandomAccess: boolean;
  format: number;
  sizes: Map<number, { width: number; height: number }>;
  maxPts: number;
  fudge: number;
  ranges: Array<Range> | null;
};

type BufferSlot = {
  source: MediaSource | null;
  mime: string;
  mode: Mode;
  isUpdating: boolean;
  timestampOffset: number;
  windowStart: number;
  windowEnd: number;
  input: Uint8Array;
  isParsingMedia: boolean;
  hasInit: boolean;
  defaults: Mp4Defaults;
  init: Mp4Init | null;
  tracks: Map<number, Track>;
  groupStart: number | null;
  groupEnd: number;
  generation: number;
  appends: number;
};

type SourceSlot = {
  readyState: ReadyState;
  duration: number;
  buffers: SourceBufferList;
  active: SourceBufferList;
  sink: SourceSink | null;
  live: Range | null;
  nextFrame: number;
};

const TOKEN = Symbol("mse");
const sources = new WeakMap<object, SourceSlot>();
const buffers = new WeakMap<object, BufferSlot>();
const lists = new WeakMap<object, Array<SourceBuffer>>();
const hosts = { next: 0 };
const FRAME_HEADER = 40;
const BOXES = new Set([
  "ftyp",
  "styp",
  "sidx",
  "free",
  "skip",
  "emsg",
  "prft",
  "mdat",
  "uuid",
  "moov",
  "moof",
  "mfra",
  "meta",
  "pdin",
  "ssix",
]);

const COMMON_VIDEO = [/^avc[13]\.[\da-f]{6}$/i, /^hvc1\./i, /^hev1\./i];
const COMMON_AUDIO = [/^mp4a\.40\.0?(?:2|5|29)$/i];
const OPEN_VIDEO = [/^vp09\./i, /^av01\./i];

function isAndroid(): boolean {
  return nativeHost()?.platform === "android";
}

function codecsOf(type: string): { mime: string; codecs: Array<string> } {
  const [head = "", ...parameters] = type.split(";");
  let codecs: Array<string> = [];
  for (const parameter of parameters) {
    const [key = "", value = ""] = parameter.split("=", 2);
    if (key.trim().toLowerCase() === "codecs")
      codecs = value
        .trim()
        .replaceAll('"', "")
        .split(",")
        .map((codec) => codec.trim())
        .filter((codec) => codec !== "");
  }
  return { mime: head.trim().toLowerCase(), codecs };
}

function isMatching(codec: string, patterns: Array<RegExp>): boolean {
  return patterns.some((pattern) => pattern.test(codec));
}

export function isSupportedType(type: string): boolean {
  const { mime, codecs } = codecsOf(type);
  if (codecs.length === 0 || (mime !== "audio/mp4" && mime !== "video/mp4"))
    return false;
  const video = isAndroid() ? [...COMMON_VIDEO, ...OPEN_VIDEO] : COMMON_VIDEO;
  const allowed =
    mime === "audio/mp4" ? COMMON_AUDIO : [...COMMON_AUDIO, ...video];
  return codecs.every((codec) => isMatching(codec, allowed));
}

function failing(method: string, owner: string): string {
  return `Failed to execute '${method}' on '${owner}': `;
}

function settingFailure(property: string, owner: string): string {
  return `Failed to set the '${property}' property on '${owner}': `;
}

function invalid(message: string): DOMException {
  return new DOMException(message, "InvalidStateError");
}

function later(run: () => void): void {
  setTimeout(run, 0);
}

function fire(target: EventTarget, type: string): void {
  const event = new Event(type);
  trust(event);
  dispatch(target, event);
}

function queueFire(target: EventTarget, type: string): void {
  later(() => {
    fire(target, type);
  });
}

function sourceSlot(self: unknown): SourceSlot {
  const found = sources.get(self as object);
  if (found == null) throw illegal();
  return found;
}

function bufferSlot(self: unknown): BufferSlot {
  const found = buffers.get(self as object);
  if (found == null) throw illegal();
  return found;
}

function listOf(self: unknown): Array<SourceBuffer> {
  const found = lists.get(self as object);
  if (found == null) throw illegal();
  return found;
}

function mergeRanges(spans: Array<Range>, fudge: number): Array<Range> {
  const sorted = spans.toSorted((a, b) => a[0] - b[0]);
  const merged: Array<Range> = [];
  for (const [start, end] of sorted) {
    const last = merged.at(-1);
    if (last != null && start <= last[1] + fudge)
      last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

function intersect(left: Array<Range>, right: Array<Range>): Array<Range> {
  const out: Array<Range> = [];
  for (const [a, b] of left)
    for (const [c, d] of right) {
      const start = Math.max(a, c);
      const end = Math.min(b, d);
      if (end > start) out.push([start, end]);
    }
  return out.toSorted((x, y) => x[0] - y[0]);
}

function trackRanges(track: Track): Array<Range> {
  track.ranges ??= mergeRanges(
    track.frames.map((frame): Range => [frame.pts, frame.end]),
    track.fudge,
  );
  return track.ranges;
}

function bufferRanges(slot: BufferSlot, endAt: number | null): Array<Range> {
  let ranges: Array<Range> | null = null;
  for (const track of slot.tracks.values()) {
    const own = trackRanges(track).map((range): Range => [range[0], range[1]]);
    const last = own.at(-1);
    if (endAt != null && last != null) last[1] = Math.max(last[1], endAt);
    ranges = ranges == null ? own : intersect(ranges, own);
  }
  return ranges ?? [];
}

function highestEnd(slot: BufferSlot): number {
  let end = 0;
  for (const track of slot.tracks.values())
    for (const [, rangeEnd] of trackRanges(track))
      end = Math.max(end, rangeEnd);
  return end;
}

function output(source: MediaSource | null): SourceOutput | null {
  if (source == null) return null;
  return sourceSlot(source).sink?.output() ?? null;
}

function removeFrames(
  track: Track,
  isRemoved: (frame: Frame) => boolean,
  append: number,
): Array<number> {
  const kept: Array<Frame> = [];
  const removed: Array<number> = [];
  let isDropping = false;
  for (const frame of track.frames) {
    if (isRemoved(frame)) {
      removed.push(frame.id);
      isDropping = true;
      continue;
    }
    if (frame.isSync) isDropping = false;
    if (isDropping && frame.append !== append) {
      removed.push(frame.id);
      continue;
    }
    kept.push(frame);
  }
  if (removed.length === 0) return removed;
  track.frames = kept;
  track.ranges = null;
  track.maxPts = -Infinity;
  for (const frame of kept) track.maxPts = Math.max(track.maxPts, frame.pts);
  return removed;
}

function sendRemoved(
  source: MediaSource | null,
  track: Track,
  ids: Array<number>,
): void {
  if (ids.length === 0) return;
  output(source)?.remove(track.host, Uint32Array.from(ids).buffer);
}

function insertFrame(track: Track, frame: Frame): void {
  const { frames } = track;
  const last = frames.at(-1);
  if (last == null || frame.dts >= last.dts) frames.push(frame);
  else {
    let low = 0;
    let high = frames.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((frames[middle]?.dts ?? 0) <= frame.dts) low = middle + 1;
      else high = middle;
    }
    frames.splice(low, 0, frame);
  }
  track.maxPts = Math.max(track.maxPts, frame.pts);
  track.ranges = null;
}

type Pending = {
  track: Track;
  frames: Array<{ frame: Frame; data: Uint8Array }>;
};

function pack(entries: Array<{ frame: Frame; data: Uint8Array }>): ArrayBuffer {
  let size = 8 + FRAME_HEADER * entries.length;
  for (const entry of entries) size += entry.data.length;
  const packed = new ArrayBuffer(size);
  const view = new DataView(packed);
  const bytes = new Uint8Array(packed);
  view.setUint32(0, entries.length, true);
  let at = 8;
  let data = 8 + FRAME_HEADER * entries.length;
  for (const { frame, data: payload } of entries) {
    view.setUint32(at, frame.id, true);
    view.setUint32(at + 4, frame.format, true);
    view.setUint32(at + 8, frame.isSync ? 1 : 0, true);
    view.setUint32(at + 12, payload.length, true);
    view.setFloat64(at + 16, frame.pts, true);
    view.setFloat64(at + 24, frame.dts, true);
    view.setFloat64(at + 32, frame.end - frame.pts, true);
    bytes.set(payload, data);
    at += FRAME_HEADER;
    data += payload.length;
  }
  return packed;
}

function describe(track: Mp4Track): Parameters<SourceOutput["format"]>[2] {
  return {
    kind: track.kind,
    codec: track.codec,
    config: Uint8Array.from(track.config).buffer,
    width: track.width,
    height: track.height,
    channels: track.channels,
    rate: track.sampleRate,
  };
}

class ParseError extends Error {}

function initSegment(
  buffer: SourceBuffer,
  slot: BufferSlot,
  init: Mp4Init,
): void {
  const { source } = slot;
  if (init.tracks.length === 0)
    throw new ParseError("Initialization segment misses expected track.");
  if (source == null) return;
  const owner = sourceSlot(source);
  if (slot.hasInit) {
    const previous = [...slot.tracks.values()];
    const next = new Map<number, Track>();
    for (const described of init.tracks) {
      const track = previous.find((each) => each.kind === described.kind);
      if (track == null)
        throw new ParseError("Initialization segment misses expected track.");
      next.set(described.id, track);
      track.format += 1;
      track.sizes.set(track.format, described);
      track.needsRandomAccess = true;
      output(source)?.format(track.host, track.format, describe(described));
    }
    slot.tracks = next;
    slot.init = init;
    return;
  }
  if (Number.isNaN(owner.duration))
    changeDuration(source, init.duration > 0 ? init.duration : Infinity);
  for (const described of init.tracks) {
    hosts.next += 1;
    const track: Track = {
      host: hosts.next,
      kind: described.kind,
      frames: [],
      lastDts: null,
      lastDuration: 0,
      highestEnd: null,
      needsRandomAccess: true,
      format: 1,
      sizes: new Map([[1, described]]),
      maxPts: -Infinity,
      fudge: 0,
      ranges: null,
    };
    slot.tracks.set(described.id, track);
    output(source)?.format(track.host, 1, describe(described));
  }
  slot.init = init;
  slot.hasInit = true;
  const active = listOf(owner.active);
  if (!active.includes(buffer)) {
    const order = listOf(owner.buffers);
    active.push(buffer);
    active.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    syncIndices(owner.active);
    queueFire(owner.active, "addsourcebuffer");
  }
  const all = listOf(owner.buffers);
  if (all.every((each) => bufferSlot(each).hasInit))
    owner.sink?.initialized(owner.duration);
}

function resetTracks(slot: BufferSlot): void {
  for (const track of slot.tracks.values()) {
    track.lastDts = null;
    track.lastDuration = 0;
    track.highestEnd = null;
    track.needsRandomAccess = true;
  }
}

function timestamps(
  slot: BufferSlot,
  track: Track,
  sample: Mp4Sample,
  timescale: number,
): { pts: number; dts: number } {
  for (;;) {
    if (slot.mode === "sequence" && slot.groupStart != null) {
      slot.timestampOffset = slot.groupStart - sample.pts / timescale;
      slot.groupEnd = slot.groupStart;
      for (const each of slot.tracks.values()) each.needsRandomAccess = true;
      slot.groupStart = null;
    }
    const pts = sample.pts / timescale + slot.timestampOffset;
    const dts = sample.dts / timescale + slot.timestampOffset;
    const last = track.lastDts;
    if (last == null || (dts >= last && dts - last <= 2 * track.lastDuration))
      return { pts, dts };
    if (slot.mode === "segments") slot.groupEnd = pts;
    else slot.groupStart = slot.groupEnd;
    resetTracks(slot);
    if (slot.mode === "segments") return { pts, dts };
  }
}

function isAccepted(
  slot: BufferSlot,
  track: Track,
  span: Range,
  isSync: boolean,
): boolean {
  if (span[0] < slot.windowStart || span[1] > slot.windowEnd) {
    track.needsRandomAccess = true;
    return false;
  }
  if (!track.needsRandomAccess) return true;
  if (!isSync) return false;
  track.needsRandomAccess = false;
  return true;
}

function replaceOverlap(
  slot: BufferSlot,
  track: Track,
  [pts, end]: Range,
  pending: Map<Track, Pending>,
): void {
  const highest = track.highestEnd;
  let from = end;
  if (highest == null) from = pts;
  else if (highest <= pts) from = highest;
  if (from >= end || track.maxPts < from) return;
  const removed = new Set(
    removeFrames(
      track,
      (frame) => frame.pts >= from && frame.pts < end,
      slot.appends,
    ),
  );
  const queued = pending.get(track);
  const unsent = new Set(queued?.frames.map((entry) => entry.frame.id));
  if (queued != null)
    queued.frames = queued.frames.filter(
      (entry) => !removed.has(entry.frame.id),
    );
  sendRemoved(
    slot.source,
    track,
    [...removed].filter((id) => !unsent.has(id)),
  );
}

function processFrames(
  slot: BufferSlot,
  samples: Array<Mp4Sample>,
  pending: Map<Track, Pending>,
): void {
  const { source, init } = slot;
  if (source == null || init == null) return;
  const owner = sourceSlot(source);
  const timescales = new Map(
    init.tracks.map((track) => [track.id, track.timescale]),
  );
  for (const sample of samples) {
    const track = slot.tracks.get(sample.track);
    const timescale = timescales.get(sample.track) ?? 0;
    if (track == null || timescale <= 0) continue;
    const duration = sample.duration / timescale;
    const { pts, dts } = timestamps(slot, track, sample, timescale);
    const span: Range = [pts, pts + duration];
    if (!isAccepted(slot, track, span, sample.isSync)) continue;
    replaceOverlap(slot, track, span, pending);
    owner.nextFrame += 1;
    const frame: Frame = {
      id: owner.nextFrame,
      pts,
      dts,
      end: span[1],
      isSync: sample.isSync,
      format: track.format,
      append: slot.appends,
    };
    insertFrame(track, frame);
    track.fudge = Math.max(track.fudge, 2 * duration);
    track.lastDts = dts;
    track.lastDuration = duration;
    track.highestEnd = Math.max(track.highestEnd ?? span[1], span[1]);
    slot.groupEnd = Math.max(slot.groupEnd, span[1]);
    const queued = pending.get(track) ?? { track, frames: [] };
    queued.frames.push({ frame, data: sample.data });
    pending.set(track, queued);
  }
}

function parseBox(
  buffer: SourceBuffer,
  slot: BufferSlot,
  found: Array<Box>,
  index: number,
  pending: Map<Track, Pending>,
): number | null {
  const box = found[index];
  if (box == null) return null;
  if (!BOXES.has(box.type))
    throw new ParseError(`Invalid top-level ISO BMFF box type ${box.type}`);
  if (box.type === "moov") {
    slot.defaults = trackDefaults(slot.input, box);
    initSegment(buffer, slot, parseInit(slot.input, box));
  }
  if (box.type !== "moof") return index + 1;
  if (!slot.hasInit)
    throw new ParseError(
      "Media segment received before initialization segment.",
    );
  const offset = found
    .slice(index + 1)
    .findIndex((each) => each.type === "mdat");
  if (offset === -1) {
    slot.isParsingMedia = true;
    return null;
  }
  processFrames(slot, parseFragment(slot.input, box, slot.defaults), pending);
  slot.isParsingMedia = false;
  return index + offset + 2;
}

function runParser(buffer: SourceBuffer, slot: BufferSlot): void {
  const pending = new Map<Track, Pending>();
  const { found, rest } = boxes(slot.input);
  let consumed = 0;
  let index: number | null = 0;
  while (index != null && index < found.length) {
    index = parseBox(buffer, slot, found, index, pending);
    if (index != null) consumed = found[index - 1]?.end ?? consumed;
  }
  if (slot.input.length - rest >= 8) {
    const type = String.fromCodePoint(
      ...slot.input.subarray(rest + 4, rest + 8),
    );
    if (!BOXES.has(type))
      throw new ParseError(`Invalid top-level ISO BMFF box type ${type}`);
  }
  slot.input = slot.input.slice(Math.min(consumed, slot.input.length));
  const target = output(slot.source);
  if (target == null) return;
  for (const { track, frames } of pending.values())
    if (frames.length > 0) target.frames(track.host, pack(frames));
}

function changeDuration(source: MediaSource, duration: number): void {
  const owner = sourceSlot(source);
  if (owner.duration === duration) return;
  owner.duration = duration;
  owner.sink?.durationChanged(duration);
}

function growDuration(source: MediaSource): void {
  const owner = sourceSlot(source);
  let end = 0;
  for (const each of listOf(owner.buffers))
    end = Math.max(end, highestEnd(bufferSlot(each)));
  if (Number.isNaN(owner.duration) || end > owner.duration)
    changeDuration(source, end);
}

function reopen(source: MediaSource): void {
  const owner = sourceSlot(source);
  if (owner.readyState !== "ended") return;
  owner.readyState = "open";
  queueFire(source, "sourceopen");
  owner.sink?.changed();
}

function checkBuffer(
  buffer: SourceBuffer,
  where: string,
): BufferSlot & { source: MediaSource } {
  const slot = bufferSlot(buffer);
  const { source } = slot;
  if (source == null)
    throw invalid(
      `${where}This SourceBuffer has been removed from the parent media source.`,
    );
  return { ...slot, source };
}

function checkIdle(buffer: SourceBuffer, where: string): BufferSlot {
  checkBuffer(buffer, where);
  const slot = bufferSlot(buffer);
  if (slot.isUpdating)
    throw invalid(
      `${where}This SourceBuffer is still processing an 'appendBuffer' or 'remove' operation.`,
    );
  return slot;
}

function bytesOf(data: unknown, where: string): Uint8Array {
  if (data instanceof ArrayBuffer) return Uint8Array.from(new Uint8Array(data));
  if (ArrayBuffer.isView(data))
    return new Uint8Array(
      data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
    );
  throw new TypeError(
    `${where}The provided value is not of type '(ArrayBuffer or ArrayBufferView)'.`,
  );
}

function appendError(
  buffer: SourceBuffer,
  slot: BufferSlot,
  message: string,
): void {
  slot.input = new Uint8Array();
  slot.isParsingMedia = false;
  slot.isUpdating = false;
  fire(buffer, "error");
  fire(buffer, "updateend");
  const { source } = slot;
  if (source == null) return;
  const owner = sourceSlot(source);
  if (owner.readyState !== "open") return;
  owner.readyState = "ended";
  queueFire(source, "sourceended");
  owner.sink?.failed(
    3,
    `PipelineStatus::CHUNK_DEMUXER_ERROR_APPEND_FAILED: ${message}`,
  );
}

function finish(buffer: SourceBuffer, slot: BufferSlot): void {
  slot.isUpdating = false;
  fire(buffer, "update");
  fire(buffer, "updateend");
}

export class SourceBuffer extends EventTarget {
  constructor(token?: symbol, source?: MediaSource, mime = "") {
    if (token !== TOKEN || source == null) throw illegal();
    super();
    buffers.set(this, {
      source,
      mime,
      mode: "segments",
      isUpdating: false,
      timestampOffset: 0,
      windowStart: 0,
      windowEnd: Infinity,
      input: new Uint8Array(),
      isParsingMedia: false,
      hasInit: false,
      defaults: new Map(),
      init: null,
      tracks: new Map(),
      groupStart: null,
      groupEnd: 0,
      generation: 0,
      appends: 0,
    });
  }

  get mode(): Mode {
    return bufferSlot(this).mode;
  }

  set mode(value: unknown) {
    if (value !== "segments" && value !== "sequence") return;
    const where = settingFailure("mode", "SourceBuffer");
    const slot = checkIdle(this, where);
    if (slot.isParsingMedia)
      throw invalid(
        `${where}The mode cannot be changed while parsing a media segment.`,
      );
    if (slot.source != null) reopen(slot.source);
    slot.mode = value;
    if (value === "sequence") slot.groupStart = slot.groupEnd;
  }

  get updating(): boolean {
    return bufferSlot(this).isUpdating;
  }

  get buffered(): TimeRanges {
    const where =
      "Failed to read the 'buffered' property from 'SourceBuffer': ";
    const { source } = checkBuffer(this, where);
    const owner = sourceSlot(source);
    const slot = bufferSlot(this);
    let end: number | null = null;
    if (owner.readyState === "ended") {
      end = 0;
      for (const each of listOf(owner.active))
        end = Math.max(end, highestEnd(bufferSlot(each)));
    }
    return newTimeRanges(bufferRanges(slot, end));
  }

  get timestampOffset(): number {
    return bufferSlot(this).timestampOffset;
  }

  set timestampOffset(value: unknown) {
    const where = settingFailure("timestampOffset", "SourceBuffer");
    const number = Number(value);
    if (!Number.isFinite(number))
      throw new TypeError(`${where}The provided double value is non-finite.`);
    const slot = checkIdle(this, where);
    if (slot.isParsingMedia)
      throw invalid(
        `${where}The timestamp offset may not be set while the SourceBuffer's append state is 'PARSING_MEDIA_SEGMENT'.`,
      );
    if (slot.source != null) reopen(slot.source);
    slot.timestampOffset = number;
    if (slot.mode === "sequence") slot.groupStart = number;
  }

  get appendWindowStart(): number {
    return bufferSlot(this).windowStart;
  }

  set appendWindowStart(value: unknown) {
    const where = settingFailure("appendWindowStart", "SourceBuffer");
    const number = Number(value);
    if (!Number.isFinite(number))
      throw new TypeError(`${where}The provided double value is non-finite.`);
    const slot = checkIdle(this, where);
    if (number < 0 || number >= slot.windowEnd)
      throw new TypeError(
        `${where}The value provided (${number}) is outside the range (0, ${slot.windowEnd}].`,
      );
    slot.windowStart = number;
  }

  get appendWindowEnd(): number {
    return bufferSlot(this).windowEnd;
  }

  set appendWindowEnd(value: unknown) {
    const where = settingFailure("appendWindowEnd", "SourceBuffer");
    const number = Number(value);
    const slot = checkIdle(this, where);
    if (Number.isNaN(number))
      throw new TypeError(`${where}The value provided is NaN.`);
    if (number <= slot.windowStart)
      throw new TypeError(
        `${where}The value provided (${number}) is less than or equal to the minimum bound (${slot.windowStart}).`,
      );
    slot.windowEnd = number;
  }

  appendBuffer(data: BufferSource): void {
    const where = failing("appendBuffer", "SourceBuffer");
    if (arguments.length === 0)
      throw new TypeError(`${where}1 argument required, but only 0 present.`);
    const bytes = bytesOf(data, where);
    const slot = checkIdle(this, where);
    if (slot.source != null) reopen(slot.source);
    const input = new Uint8Array(slot.input.length + bytes.length);
    input.set(slot.input);
    input.set(bytes, slot.input.length);
    slot.input = input;
    slot.isUpdating = true;
    slot.appends += 1;
    const generation = slot.generation;
    later(() => {
      if (generation !== slot.generation) return;
      fire(this, "updatestart");
      later(() => {
        if (generation !== slot.generation) return;
        try {
          runParser(this, slot);
        } catch (error) {
          appendError(
            this,
            slot,
            error instanceof ParseError
              ? error.message
              : "Invalid ISO BMFF data",
          );
          return;
        }
        if (slot.source != null) {
          growDuration(slot.source);
          sourceSlot(slot.source).sink?.changed();
        }
        finish(this, slot);
      });
    });
  }

  abort(): void {
    const where = failing("abort", "SourceBuffer");
    const { source } = checkBuffer(this, where);
    if (sourceSlot(source).readyState !== "open")
      throw invalid(
        `${where}The parent media source's readyState is not 'open'.`,
      );
    const slot = bufferSlot(this);
    if (slot.isUpdating) {
      slot.generation += 1;
      slot.isUpdating = false;
      queueFire(this, "abort");
      queueFire(this, "updateend");
    }
    slot.input = new Uint8Array();
    slot.isParsingMedia = false;
    slot.windowStart = 0;
    slot.windowEnd = Infinity;
  }

  changeType(type: unknown): void {
    const where = failing("changeType", "SourceBuffer");
    const text = String(type);
    if (text === "") throw new TypeError(`${where}The type provided is empty`);
    if (!isSupportedType(text))
      throw new DOMException(
        `${where}Changing to the type provided ('${text}') is not supported.`,
        "NotSupportedError",
      );
    const slot = checkIdle(this, where);
    if (slot.source != null) reopen(slot.source);
    slot.mime = text;
  }

  remove(start: unknown, end: unknown): void {
    const where = failing("remove", "SourceBuffer");
    const slot = checkIdle(this, where);
    const source = slot.source!;
    const owner = sourceSlot(source);
    const duration = Number.isNaN(owner.duration) ? 0 : owner.duration;
    const from = Number(start);
    const to = Number(end);
    if (
      Number.isNaN(owner.duration) ||
      Number.isNaN(from) ||
      from < 0 ||
      from > duration
    )
      throw new TypeError(
        `${where}The start provided (${from}) is outside the range (0, ${duration}).`,
      );
    if (Number.isNaN(to) || to <= from)
      throw new TypeError(
        `${where}The end value provided (${to}) must be greater than the start value provided (${from}).`,
      );
    reopen(source);
    slot.isUpdating = true;
    const generation = slot.generation;
    later(() => {
      if (generation !== slot.generation) return;
      fire(this, "updatestart");
      later(() => {
        if (generation !== slot.generation) return;
        for (const track of slot.tracks.values()) {
          let removeEnd = Infinity;
          for (const frame of track.frames)
            if (frame.isSync && frame.pts >= to)
              removeEnd = Math.min(removeEnd, frame.pts);
          sendRemoved(
            source,
            track,
            removeFrames(
              track,
              (frame) => frame.pts >= from && frame.pts < removeEnd,
              -1,
            ),
          );
          track.needsRandomAccess = true;
          track.lastDts = null;
          track.highestEnd = null;
        }
        owner.sink?.changed();
        finish(this, slot);
      });
    });
  }
}

withEventHandlers(SourceBuffer, [
  "updatestart",
  "update",
  "updateend",
  "error",
  "abort",
]);
idl(SourceBuffer);

function syncIndices(list: SourceBufferList): void {
  const items = listOf(list);
  for (const key of Object.keys(list))
    if (/^\d+$/.test(key)) Reflect.deleteProperty(list, key);
  for (const [index, item] of items.entries())
    Object.defineProperty(list, index, {
      value: item,
      enumerable: true,
      configurable: true,
    });
}

export class SourceBufferList extends EventTarget {
  constructor(token?: symbol) {
    if (token !== TOKEN) throw illegal();
    super();
    lists.set(this, []);
  }

  get length(): number {
    return listOf(this).length;
  }

  *[Symbol.iterator](): IterableIterator<SourceBuffer> {
    yield* listOf(this);
  }
}

withEventHandlers(SourceBufferList, ["addsourcebuffer", "removesourcebuffer"]);
idl(SourceBufferList);

function detachBuffer(source: MediaSource, buffer: SourceBuffer): void {
  const owner = sourceSlot(source);
  const slot = bufferSlot(buffer);
  if (slot.isUpdating) {
    slot.generation += 1;
    slot.isUpdating = false;
    queueFire(buffer, "abort");
    queueFire(buffer, "updateend");
  }
  for (const track of slot.tracks.values())
    sendRemoved(
      source,
      track,
      track.frames.map((frame) => frame.id),
    );
  slot.tracks.clear();
  const active = listOf(owner.active);
  if (active.includes(buffer)) {
    active.splice(active.indexOf(buffer), 1);
    syncIndices(owner.active);
    queueFire(owner.active, "removesourcebuffer");
  }
  const all = listOf(owner.buffers);
  all.splice(all.indexOf(buffer), 1);
  syncIndices(owner.buffers);
  queueFire(owner.buffers, "removesourcebuffer");
  slot.source = null;
}

function checkOpen(source: MediaSource, where: string): SourceSlot {
  const owner = sourceSlot(source);
  if (owner.readyState !== "open")
    throw invalid(`${where}The MediaSource's readyState is not 'open'.`);
  return owner;
}

function checkNotUpdating(owner: SourceSlot, where: string): void {
  if (listOf(owner.buffers).some((each) => bufferSlot(each).isUpdating))
    throw invalid(
      `${where}The 'updating' attribute is true on one or more of this MediaSource's SourceBuffers.`,
    );
}

function sizePoints(track: Track): Array<[number, number, number]> {
  const points: Array<[number, number, number]> = [];
  const frames = track.frames.toSorted((x, y) => x.pts - y.pts);
  for (const frame of frames) {
    const size = track.sizes.get(frame.format);
    if (size == null) continue;
    const last = points.at(-1);
    if (last == null || last[1] !== size.width || last[2] !== size.height)
      points.push([frame.pts, size.width, size.height]);
  }
  const size = track.sizes.get(track.format);
  if (size != null && points.length === 0)
    points.push([0, size.width, size.height]);
  return points;
}

function makeLink(source: MediaSource, slot: SourceSlot): SourceLink {
  const ended = (): number | null => {
    if (slot.readyState !== "ended") return null;
    let end = 0;
    for (const each of listOf(slot.active))
      end = Math.max(end, highestEnd(bufferSlot(each)));
    return end;
  };
  const buffered = (): Array<Range> => {
    const active = listOf(slot.active);
    if (active.length === 0) return [];
    const end = ended();
    let ranges: Array<Range> | null = null;
    for (const each of active) {
      const own = bufferRanges(bufferSlot(each), end);
      ranges = ranges == null ? own : intersect(ranges, own);
    }
    return ranges ?? [];
  };
  return {
    attach: (sink) => {
      if (slot.readyState !== "closed") return false;
      slot.sink = sink;
      slot.readyState = "open";
      queueFire(source, "sourceopen");
      return true;
    },
    detach: () => {
      slot.sink = null;
      slot.readyState = "closed";
      slot.duration = NaN;
      slot.live = null;
      const attached = listOf(slot.buffers).toReversed();
      for (const buffer of attached) detachBuffer(source, buffer);
      queueFire(source, "sourceclose");
    },
    duration: () => slot.duration,
    buffered,
    seekable: () => {
      if (Number.isNaN(slot.duration)) return [];
      if (slot.duration !== Infinity) return [[0, slot.duration]];
      const ranges = buffered();
      const first = ranges[0];
      const last = ranges.at(-1);
      if (slot.live != null)
        return [
          [
            Math.min(slot.live[0], first?.[0] ?? Infinity),
            Math.max(slot.live[1], last?.[1] ?? -Infinity),
          ],
        ];
      return last == null ? [] : [[0, last[1]]];
    },
    isEnded: () => slot.readyState === "ended",
    tracks: () => {
      const all = listOf(slot.buffers);
      if (all.length === 0 || all.some((each) => !bufferSlot(each).hasInit))
        return 0;
      let count = 0;
      for (const each of all) count += bufferSlot(each).tracks.size;
      return count;
    },
    videoSizes: () => {
      for (const each of listOf(slot.buffers))
        for (const track of bufferSlot(each).tracks.values())
          if (track.kind === "video") return sizePoints(track);
      return [];
    },
  };
}

export class MediaSource extends EventTarget {
  static isTypeSupported(type: unknown): boolean {
    return isSupportedType(String(type));
  }

  static get canConstructInDedicatedWorker(): boolean {
    return true;
  }

  constructor() {
    super();
    const slot: SourceSlot = {
      readyState: "closed",
      duration: NaN,
      buffers: new SourceBufferList(TOKEN),
      active: new SourceBufferList(TOKEN),
      sink: null,
      live: null,
      nextFrame: 0,
    };
    sources.set(this, slot);
    linkSource(this, makeLink(this, slot));
  }

  get sourceBuffers(): SourceBufferList {
    return sourceSlot(this).buffers;
  }

  get activeSourceBuffers(): SourceBufferList {
    return sourceSlot(this).active;
  }

  get readyState(): ReadyState {
    return sourceSlot(this).readyState;
  }

  get duration(): number {
    return sourceSlot(this).duration;
  }

  set duration(value: unknown) {
    const where = settingFailure("duration", "MediaSource");
    const number = Number(value);
    if (Number.isNaN(number))
      throw new TypeError(`${where}The duration is not a number.`);
    if (number < 0)
      throw new TypeError(
        `${where}The duration provided (${number}) is less than the minimum bound (0).`,
      );
    const owner = checkOpen(this, where);
    checkNotUpdating(owner, where);
    let highest = -Infinity;
    for (const each of listOf(owner.buffers))
      for (const track of bufferSlot(each).tracks.values())
        highest = Math.max(highest, track.maxPts);
    if (number < highest)
      throw invalid(
        `${where}Setting duration below highest presentation timestamp of any buffered coded frames is disallowed. Instead, first do asynchronous remove(newDuration, oldDuration) on all sourceBuffers, where newDuration < oldDuration.`,
      );
    changeDuration(this, number);
  }

  addSourceBuffer(type: unknown): SourceBuffer {
    const where = failing("addSourceBuffer", "MediaSource");
    if (arguments.length === 0)
      throw new TypeError(`${where}1 argument required, but only 0 present.`);
    const text = String(type);
    if (text === "") throw new TypeError(`${where}The type provided is empty`);
    if (!isSupportedType(text))
      throw new DOMException(
        `${where}The type provided ('${text}') is unsupported.`,
        "NotSupportedError",
      );
    const owner = checkOpen(this, where);
    const existing = listOf(owner.buffers);
    if (
      existing.length > 0 &&
      existing.every((each) => bufferSlot(each).hasInit)
    )
      throw new QuotaExceededError(
        `${where}This MediaSource has reached the limit of SourceBuffer objects it can handle. No additional SourceBuffer objects may be added.`,
      );
    const buffer = new SourceBuffer(TOKEN, this, text);
    listOf(owner.buffers).push(buffer);
    syncIndices(owner.buffers);
    queueFire(owner.buffers, "addsourcebuffer");
    return buffer;
  }

  removeSourceBuffer(buffer: SourceBuffer): void {
    const where = failing("removeSourceBuffer", "MediaSource");
    if (!(buffer instanceof SourceBuffer))
      throw new TypeError(`${where}parameter 1 is not of type 'SourceBuffer'.`);
    const owner = sourceSlot(this);
    if (!listOf(owner.buffers).includes(buffer))
      throw new DOMException(
        `${where}The SourceBuffer provided is not contained in this MediaSource.`,
        "NotFoundError",
      );
    detachBuffer(this, buffer);
    owner.sink?.changed();
  }

  endOfStream(error?: string): void {
    const where = failing("endOfStream", "MediaSource");
    if (error !== undefined && error !== "network" && error !== "decode")
      throw new TypeError(
        `${where}The provided value '${error}' is not a valid enum value of type EndOfStreamError.`,
      );
    const owner = checkOpen(this, where);
    checkNotUpdating(owner, where);
    owner.readyState = "ended";
    queueFire(this, "sourceended");
    if (error === undefined) {
      let end = 0;
      for (const each of listOf(owner.buffers))
        end = Math.max(end, highestEnd(bufferSlot(each)));
      changeDuration(this, end);
      owner.sink?.changed();
      return;
    }
    owner.sink?.failed(
      error === "network" ? 2 : 3,
      error === "network" ? "PIPELINE_ERROR_NETWORK" : "PIPELINE_ERROR_DECODE",
    );
  }

  setLiveSeekableRange(start: unknown, end: unknown): void {
    const where = failing("setLiveSeekableRange", "MediaSource");
    const owner = checkOpen(this, where);
    const from = Number(start);
    const to = Number(end);
    if (from < 0 || from > to)
      throw new TypeError(
        `${where}The start value provided (${from}) is outside the range [0, ${to}].`,
      );
    owner.live = [from, to];
  }

  clearLiveSeekableRange(): void {
    const owner = checkOpen(
      this,
      failing("clearLiveSeekableRange", "MediaSource"),
    );
    owner.live = null;
  }
}

withEventHandlers(MediaSource, ["sourceopen", "sourceended", "sourceclose"]);
if (nativeHost()?.worker != null)
  Object.defineProperty(MediaSource.prototype, "handle", {
    get: Object.defineProperty(
      function (this: unknown): MediaSourceHandle {
        sourceSlot(this);
        return sourceHandle(this as object);
      },
      "name",
      { value: "get handle" },
    ),
    enumerable: true,
    configurable: true,
  });
idl(MediaSource);
