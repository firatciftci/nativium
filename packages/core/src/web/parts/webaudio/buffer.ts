import { idl, illegal } from "#web/idl";
import {
  atLeast,
  checkChannels,
  checkLength,
  checkRate,
  constructing,
  dictionary,
  executing,
  float,
  float32Array,
  indexSize,
  reading,
  required,
  unsignedLong,
} from "./convert.ts";
import { audioHost, released } from "./host.ts";

type BufferSlot = {
  length: number;
  sampleRate: number;
  count: number;
  channels: Map<number, Float32Array>;
  native: Array<number>;
  isDirty: boolean;
  isLive: boolean;
};

const slots = new WeakMap<object, BufferSlot>();
const ADOPT = Symbol("adopt");

function slot(buffer: unknown): BufferSlot {
  const found = slots.get(buffer as object);
  if (found == null) throw illegal();
  return found;
}

export function isAudioBuffer(value: unknown): value is AudioBuffer {
  return slots.has(value as object);
}

function channelData(buffer: BufferSlot, index: number): Float32Array {
  const existing = buffer.channels.get(index);
  if (existing != null) return existing;
  const data = new Float32Array(buffer.length);
  const native = buffer.native[0];
  if (native != null)
    audioHost().readFloats(native, "channel", [index, 0], data);
  buffer.channels.set(index, data);
  return data;
}

function channelRange(
  buffer: BufferSlot,
  channel: unknown,
  offset: unknown,
  where: string,
): [number, number] {
  const index = unsignedLong(channel);
  if (index >= buffer.count)
    throw indexSize(
      `${where}The channelNumber provided (${index}) is outside the range [0, ${buffer.count - 1}].`,
    );
  return [index, unsignedLong(offset)];
}

export function checkedBuffer(
  channels: number,
  length: number,
  sampleRate: number,
  where: string,
): void {
  checkChannels(channels, where);
  checkLength(length, where);
  checkRate(sampleRate, where);
}

export class AudioBuffer {
  constructor(options?: unknown, adopted?: unknown) {
    if (options === ADOPT) {
      const [native = 0, length = 0, channels = 0, sampleRate = 0] =
        adopted as Array<number>;
      const created: BufferSlot = {
        length,
        sampleRate,
        count: channels,
        channels: new Map(),
        native: [native],
        isDirty: false,
        isLive: false,
      };
      slots.set(this, created);
      released.register(this, created.native);
      return;
    }
    const where = constructing("AudioBuffer");
    atLeast(arguments.length, 1, "AudioBuffer");
    const given = dictionary(options, where, "AudioBufferOptions");
    const length = unsignedLong(
      required(given, "length", where, "AudioBufferOptions"),
    );
    const channels =
      given.numberOfChannels === undefined
        ? 1
        : unsignedLong(given.numberOfChannels);
    const sampleRate = float(
      required(given, "sampleRate", where, "AudioBufferOptions"),
      reading(where, "sampleRate", "AudioBufferOptions"),
    );
    checkedBuffer(channels, length, sampleRate, where);
    slots.set(this, {
      length,
      sampleRate,
      count: channels,
      channels: new Map(),
      native: [],
      isDirty: true,
      isLive: false,
    });
  }

  get sampleRate(): number {
    return slot(this).sampleRate;
  }

  get length(): number {
    return slot(this).length;
  }

  get duration(): number {
    const { length, sampleRate } = slot(this);
    return length / sampleRate;
  }

  get numberOfChannels(): number {
    return slot(this).count;
  }

  getChannelData(channel: unknown): Float32Array {
    const self = slot(this);
    atLeast(arguments.length, 1, "AudioBuffer", "getChannelData");
    const index = unsignedLong(channel);
    if (index >= self.count)
      throw indexSize(
        `${executing("getChannelData", "AudioBuffer")}channel index (${index}) exceeds number of channels (${self.count})`,
      );
    self.isLive = true;
    return channelData(self, index);
  }

  copyFromChannel(
    destination: unknown,
    channelNumber: unknown,
    bufferOffset: unknown = 0,
  ): void {
    const self = slot(this);
    atLeast(arguments.length, 2, "AudioBuffer", "copyFromChannel");
    const where = executing("copyFromChannel", "AudioBuffer");
    const target = float32Array(destination, where, 1);
    const [index, offset] = channelRange(
      self,
      channelNumber,
      bufferOffset,
      where,
    );
    if (offset >= self.length) return;
    const source = channelData(self, index);
    const count = Math.min(target.length, self.length - offset);
    target.set(source.subarray(offset, offset + count));
  }

  copyToChannel(
    source: unknown,
    channelNumber: unknown,
    bufferOffset: unknown = 0,
  ): void {
    const self = slot(this);
    atLeast(arguments.length, 2, "AudioBuffer", "copyToChannel");
    const where = executing("copyToChannel", "AudioBuffer");
    const data = float32Array(source, where, 1);
    const [index, offset] = channelRange(
      self,
      channelNumber,
      bufferOffset,
      where,
    );
    if (offset >= self.length) return;
    const count = Math.min(data.length, self.length - offset);
    channelData(self, index).set(data.subarray(0, count), offset);
    self.isDirty = true;
  }
}
idl(AudioBuffer);

export function adoptBuffer(native: number): AudioBuffer {
  const host = audioHost();
  return new AudioBuffer(ADOPT, [
    native,
    host.call(native, "length", []),
    host.call(native, "numberOfChannels", []),
    host.call(native, "sampleRate", []),
  ]);
}

export function nativeBuffer(buffer: AudioBuffer): number {
  const self = slot(buffer);
  const current = self.native[0];
  if (current != null && !self.isDirty && !self.isLive) return current;
  if (current != null)
    for (let index = 0; index < self.count; index += 1)
      channelData(self, index);
  const host = audioHost();
  const id = host.create(
    0,
    "buffer",
    JSON.stringify({
      numberOfChannels: self.count,
      length: self.length,
      sampleRate: self.sampleRate,
    }),
  );
  for (const [index, data] of self.channels)
    host.write(id, "channel", [index, 0], data);
  for (const old of self.native.splice(0)) host.release(old);
  self.native.push(id);
  if (current == null && self.native.length === 1)
    released.register(buffer, self.native);
  self.isDirty = false;
  return id;
}
