import { DOMException, Event, missingArguments } from "#web/events";
import { registerHostType, workerTransform } from "#web/host-types";
import { idl } from "#web/idl";
import type { Reader } from "./wire.ts";
import {
  receiveFrames,
  releaseHandle,
  webrtcChannel,
  webrtcWire,
} from "./api.ts";
import { OP } from "./wire.ts";

const TOKEN = Symbol("encoded");
const NTP_UNIX_OFFSET_MS = 2_208_988_800_000;
const MIN_DESIRED_SIZE = -60;

type Metadata = Record<string, unknown>;

type FrameSlot = {
  handle: number;
  isVideo: boolean;
  owner: TransformerSlot | null;
  counter: number;
  data: ArrayBuffer | null;
  metadata: Metadata;
  type: string;
  isConsumed: boolean;
};

type TransformerSlot = {
  id: number;
  options: unknown;
  readable: ReadableStream<unknown>;
  writable: WritableStream<unknown>;
  controller: ReadableStreamDefaultController<unknown> | null;
  counter: number;
  written: number;
};

type Parsed = { metadata: Metadata; type: string; data: ArrayBuffer };

const frameSlots = new WeakMap<object, FrameSlot>();
const transformSlots = new WeakMap<object, { id: number; isUsed: boolean }>();
const transformerSlots = new WeakMap<object, TransformerSlot>();
const transformerEvents = new WeakMap<object, RTCRtpScriptTransformer>();
const transformers = new Map<number, TransformerSlot>();
const assigned = new WeakMap<object, RTCRtpScriptTransform>();
const released = new FinalizationRegistry<number>((handle) =>
  releaseHandle(handle),
);

function slotOf<T>(map: WeakMap<object, T>, self: object): T {
  const found = map.get(self);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

const VIDEO_KEYS = [
  "captureTime",
  "contributingSources",
  "mimeType",
  "payloadType",
  "receiveTime",
  "rtpTimestamp",
  "senderCaptureTimeOffset",
  "synchronizationSource",
  "dependencies",
  "frameId",
  "height",
  "spatialIndex",
  "temporalIndex",
  "width",
];
const AUDIO_KEYS = [...VIDEO_KEYS.slice(0, 8), "audioLevel", "sequenceNumber"];
const clock: { offset: number | null } = { offset: null };

function since(nowUs: number, us: number): number {
  clock.offset ??= performance.now() - nowUs / 1000;
  return us / 1000 + clock.offset;
}

function ordered(metadata: Metadata, isVideo: boolean): Metadata {
  const result: Metadata = {};
  const keys = isVideo ? VIDEO_KEYS : AUDIO_KEYS;
  for (const key of keys) {
    const value = metadata[key];
    if (value !== undefined)
      result[key] = Array.isArray(value)
        ? [...(value as Array<unknown>)]
        : value;
  }
  return result;
}

function parseFrame(reader: Reader, isVideo: boolean): Parsed {
  const nowUs = reader.number();
  const ssrc = reader.number();
  const payloadType = reader.number();
  const rtpTimestamp = reader.number();
  const receiveUs = reader.number();
  const isRemote = reader.flag();
  const captureUs = reader.number();
  const hasOffset = reader.flag();
  const offsetUs = reader.number();
  const mimeType = reader.string();
  const contributingSources: Array<number> = [];
  const count = reader.number();
  for (let index = 0; index < count; index++)
    contributingSources.push(reader.number());
  const metadata: Metadata = {};
  if (captureUs >= 0 && (isRemote || !isVideo))
    metadata.captureTime = isRemote
      ? captureUs / 1000 - NTP_UNIX_OFFSET_MS - performance.timeOrigin
      : since(nowUs, captureUs);
  metadata.contributingSources = contributingSources;
  metadata.mimeType = mimeType;
  metadata.payloadType = payloadType;
  if (receiveUs >= 0) metadata.receiveTime = since(nowUs, receiveUs);
  metadata.rtpTimestamp = rtpTimestamp;
  if (hasOffset) metadata.senderCaptureTimeOffset = offsetUs / 1000;
  metadata.synchronizationSource = ssrc;
  let type = "";
  if (isVideo) {
    type = reader.string();
    const hasFrameId = reader.flag();
    const frameId = reader.number();
    const dependencyCount = reader.number();
    const dependencies: Array<number> = [];
    for (let index = 0; index < dependencyCount; index++)
      dependencies.push(reader.number());
    const width = reader.number();
    const height = reader.number();
    const spatialIndex = reader.number();
    const temporalIndex = reader.number();
    if (dependencyCount >= 0) metadata.dependencies = dependencies;
    if (hasFrameId) metadata.frameId = frameId;
    Object.assign(metadata, { height, spatialIndex, temporalIndex, width });
  } else {
    const sequenceNumber = reader.number();
    const level = reader.number();
    if (level >= 0)
      metadata.audioLevel = level === 127 ? 0 : 10 ** (-level / 20);
    if (sequenceNumber >= 0) metadata.sequenceNumber = sequenceNumber;
  }
  return {
    metadata: ordered(metadata, isVideo),
    type,
    data: reader.bytes().buffer,
  };
}

function createFrame(
  handle: number,
  isVideo: boolean,
  parsed: Parsed,
  owner: TransformerSlot | null,
): RTCEncodedVideoFrame | RTCEncodedAudioFrame {
  const slot: FrameSlot = {
    handle,
    isVideo,
    owner,
    counter: owner == null ? 0 : (owner.counter += 1),
    data: parsed.data,
    metadata: parsed.metadata,
    type: parsed.type,
    isConsumed: false,
  };
  const frame = isVideo
    ? new RTCEncodedVideoFrame(TOKEN, slot)
    : new RTCEncodedAudioFrame(TOKEN, slot);
  released.register(frame, handle);
  return frame;
}

function emptyFrame(
  isVideo: boolean,
): RTCEncodedVideoFrame | RTCEncodedAudioFrame {
  const slot: FrameSlot = {
    handle: 0,
    isVideo,
    owner: null,
    counter: 0,
    data: detachedBuffer(),
    metadata: isVideo ? {} : { contributingSources: [] },
    type: "empty",
    isConsumed: true,
  };
  return isVideo
    ? new RTCEncodedVideoFrame(TOKEN, slot)
    : new RTCEncodedAudioFrame(TOKEN, slot);
}

function readNative(
  handle: number,
): { isVideo: boolean; parsed: Parsed } | null {
  const reader = webrtcWire().number(handle).read(OP.readFrame);
  if (reader == null) return null;
  const isVideo = reader.flag();
  return { isVideo, parsed: parseFrame(reader, isVideo) };
}

function frameData(slot: FrameSlot): ArrayBuffer {
  if (slot.data != null) return slot.data;
  const found = slot.isConsumed ? null : readNative(slot.handle);
  slot.data = found?.parsed.data ?? detachedBuffer();
  return slot.data;
}

function detachedBuffer(): ArrayBuffer {
  const buffer = new ArrayBuffer(0);
  buffer.transfer();
  return buffer;
}

function setFrameData(self: object, value: unknown, owner: string): void {
  const slot = slotOf(frameSlots, self);
  const prefix = `Failed to set the 'data' property on '${owner}': `;
  if (!(value instanceof ArrayBuffer))
    throw new TypeError(
      `${prefix}The provided value is not of type 'ArrayBuffer'.`,
    );
  if (value.resizable)
    throw new TypeError(
      `${prefix}The provided ArrayBuffer value must not be resizable.`,
    );
  slot.data = value;
}

function syncData(slot: FrameSlot): void {
  if (slot.data == null || slot.data.detached || slot.isConsumed) return;
  webrtcWire()
    .number(slot.handle)
    .call(OP.setFrameData, new Uint8Array(slot.data));
}

function invalid(owner: string, message: string): DOMException {
  return new DOMException(
    `Failed to construct '${owner}': ${message}`,
    "InvalidModificationError",
  );
}

function hasKey(metadata: Metadata, key: string): boolean {
  return metadata[key] !== undefined;
}

function isSameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b))
    return (
      a.length === b.length &&
      a.every((item, index) => Number(item) === Number(b[index]))
    );
  if (a === undefined || b === undefined) return a === b;
  return Number(a) === Number(b);
}

function readMetadata(options: unknown, owner: string): Metadata | null {
  if (options == null) return null;
  if (typeof options !== "object" && typeof options !== "function")
    throw new TypeError(
      `Failed to construct '${owner}': The provided value is not of type '${owner}Options'.`,
    );
  const metadata: unknown = Reflect.get(options, "metadata");
  if (metadata == null) return null;
  if (typeof metadata !== "object")
    throw new TypeError(
      `Failed to construct '${owner}': Failed to read the 'metadata' property from '${owner}Options': The provided value is not of type '${owner}Metadata'.`,
    );
  const copy: Metadata = {};
  for (const key of Object.keys(metadata))
    copy[key] = Reflect.get(metadata, key);
  return copy;
}

function checkVideo(original: Metadata, next: Metadata): string | null {
  const prefix = "Cannot create a new VideoFrame: ";
  for (const key of [
    "rtpTimestamp",
    "width",
    "height",
    "spatialIndex",
    "temporalIndex",
  ])
    if (!hasKey(next, key))
      return `${prefix}new metadata has member(s) missing.`;
  if (hasKey(next, "dependencies")) {
    const frameId = Number(next.frameId ?? original.frameId);
    const dependencies = next.dependencies as Array<unknown>;
    if (
      !Array.isArray(dependencies) ||
      dependencies.some(
        (dependency) =>
          !Number.isFinite(frameId) ||
          Number(dependency) >= frameId ||
          Number(dependency) < frameId - (1 << 14),
      )
    )
      return `${prefix}new metadata has invalid frame dependencies.`;
  }
  for (const key of [
    "synchronizationSource",
    "contributingSources",
    "width",
    "height",
    "spatialIndex",
    "temporalIndex",
  ])
    if (!isSameValue(original[key], next[key]))
      return `${prefix}invalid modification of RTCEncodedVideoFrameMetadata.`;
  if (!isSameValue(original.payloadType, next.payloadType))
    return `${prefix}invalid modification of payloadType in RTCEncodedVideoFrameMetadata.`;
  return null;
}

function badAudio(key: string): string {
  return `Cannot create a new AudioFrame: Invalid modification of RTCEncodedAudioFrameMetadata. Bad ${key}`;
}

function checkAudio(original: Metadata, next: Metadata): string | null {
  for (const key of ["synchronizationSource", "contributingSources"])
    if (!hasKey(next, key) || !isSameValue(original[key], next[key]))
      return badAudio(key);
  if (!hasKey(next, "rtpTimestamp")) return badAudio("rtpTimestamp");
  for (const key of [
    "receiveTime",
    "senderCaptureTimeOffset",
    "sequenceNumber",
  ])
    if (hasKey(next, key) && !isSameValue(original[key], next[key]))
      return badAudio(key);
  return null;
}

function audioLevel(level: unknown): number {
  const value = Number(level);
  if (Number.isNaN(value) || value <= 0) return 127;
  return Math.min(127, Math.max(0, Math.round(-20 * Math.log10(value))));
}

function copyFrame(
  owner: string,
  args: Array<unknown>,
  isVideo: boolean,
): FrameSlot {
  if (args.length === 0) throw missingArguments(owner, 1, 0);
  const [original, options] = args;
  const source =
    typeof original === "object" && original !== null
      ? frameSlots.get(original)
      : undefined;
  if (source?.isVideo !== isVideo)
    throw new TypeError(
      `Failed to construct '${owner}': Overload resolution failed.`,
    );
  const next = readMetadata(options, owner);
  if (next != null) {
    const problem = isVideo
      ? checkVideo(source.metadata, next)
      : checkAudio(source.metadata, next);
    if (problem != null) throw invalid(owner, problem);
  }
  if (source.isConsumed)
    throw new DOMException(
      `Failed to construct '${owner}': The frame has been consumed.`,
      "InvalidStateError",
    );
  syncData(source);
  const wire = webrtcWire().number(source.handle);
  const timestamp = next?.rtpTimestamp;
  wire.flag(timestamp !== undefined).number(Number(timestamp ?? 0) >>> 0);
  if (isVideo) {
    const frameId = next?.frameId;
    const dependencies = next?.dependencies;
    wire.flag(frameId !== undefined).number(Number(frameId ?? 0));
    if (Array.isArray(dependencies)) {
      wire.number(dependencies.length);
      for (const dependency of dependencies) wire.number(Number(dependency));
    } else wire.number(-1);
  } else {
    const payloadType = next?.payloadType;
    const captureTime = next?.captureTime;
    const level = next?.audioLevel;
    wire.flag(payloadType !== undefined).number(Number(payloadType ?? 0));
    wire
      .flag(captureTime !== undefined)
      .number((Number(captureTime ?? 0) - performance.now()) * 1000);
    wire.flag(level !== undefined).number(audioLevel(level));
  }
  const handle = wire.call(OP.cloneFrame);
  if (handle === 0)
    throw new DOMException(
      `Failed to construct '${owner}': The frame could not be copied.`,
      "InvalidStateError",
    );
  const metadata = { ...source.metadata };
  const editable = isVideo
    ? ["rtpTimestamp", "frameId", "dependencies"]
    : ["rtpTimestamp", "payloadType", "captureTime", "audioLevel"];
  for (const key of editable)
    if (next != null && hasKey(next, key)) metadata[key] = next[key];
  if (next != null && hasKey(next, "audioLevel")) {
    const level = audioLevel(next.audioLevel);
    metadata.audioLevel = level === 127 ? 0 : 10 ** (-level / 20);
  }
  if (next != null && hasKey(next, "dependencies"))
    metadata.dependencies = (next.dependencies as Array<unknown>).map(Number);
  return {
    handle,
    isVideo,
    owner: null,
    counter: 0,
    data: null,
    metadata: ordered(metadata, isVideo),
    type: source.type,
    isConsumed: false,
  };
}

function sizeOf(slot: FrameSlot): number {
  return frameData(slot).byteLength;
}

export class RTCEncodedVideoFrame {
  constructor(...args: Array<unknown>) {
    const slot =
      args[0] === TOKEN && args.length === 2
        ? (args[1] as FrameSlot)
        : copyFrame("RTCEncodedVideoFrame", args, true);
    frameSlots.set(this, slot);
    if (args[0] !== TOKEN) released.register(this, slot.handle);
  }

  get type(): string {
    return slotOf(frameSlots, this).type;
  }

  get timestamp(): number {
    return Number(slotOf(frameSlots, this).metadata.rtpTimestamp ?? 0);
  }

  get data(): ArrayBuffer {
    return frameData(slotOf(frameSlots, this));
  }

  set data(value: unknown) {
    setFrameData(this, value, "RTCEncodedVideoFrame");
  }

  getMetadata(): Metadata {
    return ordered(slotOf(frameSlots, this).metadata, true);
  }

  toString(): string {
    const slot = slotOf(frameSlots, this);
    return `RTCEncodedVideoFrame{rtpTimestamp: ${String(slot.metadata.rtpTimestamp)}, size: ${sizeOf(slot)} bytes, type: ${slot.type}}`;
  }
}
idl(RTCEncodedVideoFrame);

export class RTCEncodedAudioFrame {
  constructor(...args: Array<unknown>) {
    const slot =
      args[0] === TOKEN && args.length === 2
        ? (args[1] as FrameSlot)
        : copyFrame("RTCEncodedAudioFrame", args, false);
    frameSlots.set(this, slot);
    if (args[0] !== TOKEN) released.register(this, slot.handle);
  }

  get timestamp(): number {
    return Number(slotOf(frameSlots, this).metadata.rtpTimestamp ?? 0);
  }

  get data(): ArrayBuffer {
    return frameData(slotOf(frameSlots, this));
  }

  set data(value: unknown) {
    setFrameData(this, value, "RTCEncodedAudioFrame");
  }

  getMetadata(): Metadata {
    return ordered(slotOf(frameSlots, this).metadata, false);
  }

  toString(): string {
    const slot = slotOf(frameSlots, this);
    return `RTCEncodedAudioFrame{rtpTimestamp: ${String(slot.metadata.rtpTimestamp)}, size: ${sizeOf(slot)}}`;
  }
}
idl(RTCEncodedAudioFrame);

for (const [name, isVideo] of [
  ["RTCEncodedVideoFrame", true],
  ["RTCEncodedAudioFrame", false],
] as const)
  registerHostType({
    name,
    matches: (value) => frameSlots.get(value)?.isVideo === isVideo,
    unstorable: `An ${name} cannot be serialized for storage.`,
    clone: (value) => {
      const slot = slotOf(frameSlots, value);
      if (slot.isConsumed) return [0];
      syncData(slot);
      webrtcWire().number(slot.handle).call(OP.retainFrame);
      return [slot.handle];
    },
    create: ([handle = 0]) => {
      if (handle === 0) return emptyFrame(isVideo);
      const found = readNative(handle);
      if (found == null)
        throw new DOMException(
          `${name} object could not be cloned.`,
          "DataCloneError",
        );
      return createFrame(handle, found.isVideo, found.parsed, null);
    },
  });

export class RTCRtpScriptTransform {
  constructor(...args: Array<unknown>) {
    if (args.length === 0)
      throw missingArguments("RTCRtpScriptTransform", 1, 0);
    const prefix = "Failed to construct 'RTCRtpScriptTransform': ";
    const [worker, options, transfer] = args;
    if (!workerTransform.isWorker(worker))
      throw new TypeError(`${prefix}parameter 1 is not of type 'Worker'.`);
    const list: Array<unknown> = [];
    if (transfer !== undefined) {
      if (
        typeof transfer !== "object" ||
        transfer === null ||
        typeof Reflect.get(transfer, Symbol.iterator) !== "function"
      )
        throw new TypeError(
          `${prefix}The provided value cannot be converted to a sequence.`,
        );
      for (const item of transfer as Iterable<unknown>) {
        if (
          item === null ||
          (typeof item !== "object" && typeof item !== "function")
        )
          throw new TypeError(`${prefix}Failed to convert value to 'object'.`);
        list.push(item);
      }
    }
    const id = webrtcWire().number(webrtcChannel()).call(OP.createTransform);
    workerTransform.post(worker, [id, options], prefix, list);
    transformSlots.set(this, { id, isUsed: false });
  }
}
idl(RTCRtpScriptTransform);

export function transformOf(target: object): RTCRtpScriptTransform | null {
  return assigned.get(target) ?? null;
}

export function assignTransform(
  target: object,
  value: unknown,
  prefix: string,
  attach: (id: number) => void,
): void {
  const current = assigned.get(target);
  if (value == null) {
    if (current == null) return;
    attach(0);
    assigned.delete(target);
    return;
  }
  const slot =
    typeof value === "object" ? transformSlots.get(value) : undefined;
  if (slot == null)
    throw new TypeError(
      `${prefix}Failed to convert value to 'RTCRtpScriptTransform'.`,
    );
  if (value === current) return;
  if (slot.isUsed)
    throw new DOMException(
      `${prefix}Transform cannot be reused`,
      "InvalidStateError",
    );
  slot.isUsed = true;
  attach(slot.id);
  assigned.set(target, value);
}

function enqueue(id: number, reader: Reader): void {
  const handle = reader.number();
  const isVideo = reader.flag();
  const slot = transformers.get(id);
  const controller = slot?.controller;
  if (
    slot == null ||
    controller == null ||
    (controller.desiredSize ?? 0) <= MIN_DESIRED_SIZE
  ) {
    releaseHandle(handle);
    return;
  }
  controller.enqueue(
    createFrame(handle, isVideo, parseFrame(reader, isVideo), slot),
  );
}

function writeFrame(slot: TransformerSlot, chunk: unknown): void {
  const frame =
    typeof chunk === "object" && chunk !== null
      ? frameSlots.get(chunk)
      : undefined;
  if (frame == null) throw new TypeError("Invalid frame");
  if (frame.owner !== slot || frame.isConsumed || frame.counter <= slot.written)
    return;
  slot.written = frame.counter;
  frame.isConsumed = true;
  const wire = webrtcWire().number(frame.handle);
  if (frame.data == null) {
    frame.data = detachedBuffer();
    wire.flag(false).call(OP.writeFrame);
    return;
  }
  const buffer = frame.data.detached
    ? new ArrayBuffer(0)
    : frame.data.transfer();
  const bytes = new Uint8Array(buffer);
  wire.flag(true).call(OP.writeFrame, bytes);
}

export class RTCRtpScriptTransformer {
  constructor(token?: symbol, id = 0, options?: unknown) {
    if (token !== TOKEN) throw new TypeError("Illegal constructor");
    const state: {
      controller: ReadableStreamDefaultController<unknown> | null;
    } = { controller: null };
    const readable = new ReadableStream<unknown>(
      {
        start: (controller) => {
          state.controller = controller;
        },
      },
      { highWaterMark: 0 },
    );
    const slot: TransformerSlot = {
      id,
      options,
      readable,
      writable: new WritableStream<unknown>({
        write: (chunk) => {
          writeFrame(slot, chunk);
        },
      }),
      controller: state.controller,
      counter: 0,
      written: 0,
    };
    transformerSlots.set(this, slot);
    transformers.set(id, slot);
    receiveFrames(enqueue);
    webrtcWire().number(id).number(webrtcChannel()).call(OP.bindTransform);
  }

  get readable(): ReadableStream<unknown> {
    return slotOf(transformerSlots, this).readable;
  }

  get writable(): WritableStream<unknown> {
    return slotOf(transformerSlots, this).writable;
  }

  get options(): unknown {
    return slotOf(transformerSlots, this).options;
  }

  async sendKeyFrameRequest(): Promise<undefined> {
    const slot = slotOf(transformerSlots, this);
    if (webrtcWire().number(slot.id).call(OP.keyFrameRequest) === 0)
      throw new DOMException(
        "Failed to execute 'sendKeyFrameRequest' on 'RTCRtpScriptTransformer': Not attached to a receiver.",
        "InvalidStateError",
      );
    return undefined;
  }
}
idl(RTCRtpScriptTransformer);

export class RTCTransformEvent extends Event {
  constructor(token?: symbol, transformer?: RTCRtpScriptTransformer) {
    if (token !== TOKEN || transformer == null)
      throw new TypeError("Illegal constructor");
    super("rtctransform");
    transformerEvents.set(this, transformer);
  }

  get transformer(): RTCRtpScriptTransformer {
    return slotOf(transformerEvents, this);
  }
}
idl(RTCTransformEvent);

export function startTransformer(
  value: unknown,
  fire: (event: Event) => void,
): void {
  if (!Array.isArray(value)) return;
  const [id, options] = value as [unknown, unknown];
  const transformer = new RTCRtpScriptTransformer(TOKEN, Number(id), options);
  fire(new RTCTransformEvent(TOKEN, transformer));
}
