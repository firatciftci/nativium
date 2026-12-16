import { dispatch, Event, trust, withEventHandlers } from "#web/events";
import { idl, illegal } from "#web/idl";
import { AudioBuffer, isAudioBuffer } from "./buffer.ts";
import {
  atLeast,
  constructing,
  dictionary,
  double,
  indexSize,
  notSupported,
  reading,
  required,
} from "./convert.ts";
import { audioHost, AUDIOPROCESS } from "./host.ts";
import { AudioNode, nodeId } from "./node.ts";
import { contextSlot, TOKEN } from "./slots.ts";

const MAX_CHANNELS = 32;

type EventSlot = {
  playbackTime: number;
  inputBuffer: AudioBuffer;
  outputBuffer: AudioBuffer;
};

const events = new WeakMap<object, EventSlot>();

function eventSlot(event: unknown): EventSlot {
  const found = events.get(event as object);
  if (found == null) throw illegal();
  return found;
}

function bufferMember(
  init: Record<string, unknown>,
  key: string,
  where: string,
): AudioBuffer {
  const name = "AudioProcessingEventInit";
  const value = required(init, key, where, name);
  if (!isAudioBuffer(value))
    throw new TypeError(
      `${reading(where, key, name)}The provided value is not of type 'AudioBuffer'.`,
    );
  return value;
}

export class AudioProcessingEvent extends Event {
  constructor(type: unknown, eventInitDict: unknown) {
    const where = constructing("AudioProcessingEvent");
    atLeast(arguments.length, 2, "AudioProcessingEvent");
    const init = dictionary(eventInitDict, where, "AudioProcessingEventInit");
    const inputBuffer = bufferMember(init, "inputBuffer", where);
    const outputBuffer = bufferMember(init, "outputBuffer", where);
    const playbackTime = double(
      required(init, "playbackTime", where, "AudioProcessingEventInit"),
      reading(where, "playbackTime", "AudioProcessingEventInit"),
    );
    super(String(type), init);
    events.set(this, { playbackTime, inputBuffer, outputBuffer });
  }

  get playbackTime(): number {
    return eventSlot(this).playbackTime;
  }

  get inputBuffer(): AudioBuffer {
    return eventSlot(this).inputBuffer;
  }

  get outputBuffer(): AudioBuffer {
    return eventSlot(this).outputBuffer;
  }
}
idl(AudioProcessingEvent);

type ScriptSlot = { size: number; inputs: number; outputs: number };

const scripts = new WeakMap<object, ScriptSlot>();

function scriptSlot(node: unknown): ScriptSlot {
  const found = scripts.get(node as object);
  if (found == null) throw illegal();
  return found;
}

function process(
  node: ScriptProcessorNode,
  playbackTime: number,
  renderTime: number,
): void {
  const { size, inputs, outputs } = scriptSlot(node);
  const host = audioHost();
  const id = nodeId(node);
  const context = contextSlot(node.context);
  const sampleRate = context?.sampleRate ?? 44_100;
  const block = new Float32Array(inputs * size);
  host.readFloats(id, "block", [], block);
  const inputBuffer = new AudioBuffer({
    length: size,
    numberOfChannels: Math.max(inputs, 1),
    sampleRate,
  });
  for (let channel = 0; channel < inputs; channel += 1)
    inputBuffer.copyToChannel(
      block.subarray(channel * size, (channel + 1) * size),
      channel,
    );
  const outputBuffer = new AudioBuffer({
    length: size,
    numberOfChannels: Math.max(outputs, 1),
    sampleRate,
  });
  const event = new AudioProcessingEvent("audioprocess", {
    playbackTime,
    inputBuffer,
    outputBuffer,
  });
  trust(event);
  if (context?.isOffline === true) context.renderTime = renderTime;
  try {
    dispatch(node, event);
  } finally {
    if (context != null) delete context.renderTime;
    const result = new Float32Array(outputs * size);
    for (let channel = 0; channel < outputs; channel += 1)
      result.set(outputBuffer.getChannelData(channel), channel * size);
    host.write(id, "block", [1], result);
  }
}

export function chooseBufferSize(context: object, isOffline: boolean): number {
  if (isOffline) return 256;
  const latency = Number(Reflect.get(context, "baseLatency") ?? 0);
  const rate = contextSlot(context)?.sampleRate ?? 44_100;
  const frames = Math.max(128, latency * rate);
  const size = 2 ** Math.round(Math.log2(4 * frames));
  return Math.min(16_384, Math.max(256, size));
}

export function checkScript(
  size: number,
  inputs: number,
  outputs: number,
  where: string,
): void {
  if (![0, 256, 512, 1024, 2048, 4096, 8192, 16_384].includes(size))
    throw indexSize(
      `${where}buffer size (${size}) must be 0 or a power of two between 256 and 16384.`,
    );
  if (inputs === 0 && outputs === 0)
    throw indexSize(
      `${where}number of input channels and output channels cannot both be zero.`,
    );
  if (inputs > MAX_CHANNELS)
    throw indexSize(
      `${where}number of input channels (${inputs}) exceeds maximum (${MAX_CHANNELS}).`,
    );
  if (outputs > MAX_CHANNELS)
    throw indexSize(
      `${where}number of output channels (${outputs}) exceeds maximum (${MAX_CHANNELS}).`,
    );
}

export class ScriptProcessorNode extends AudioNode {
  constructor(token?: symbol, init?: unknown) {
    if (token !== TOKEN || init == null)
      throw new TypeError("Illegal constructor");
    const { context, size, inputs, outputs } = init as {
      context: object;
      size: number;
      inputs: number;
      outputs: number;
    };
    super(TOKEN, {
      context,
      name: "ScriptProcessorNode",
      kind: "script",
      native: {
        bufferSize: size,
        numberOfInputChannels: inputs,
        numberOfOutputChannels: outputs,
      },
      inputs: 1,
      outputs: 1,
      channelCount: inputs,
      channelCountMode: "explicit",
      channelInterpretation: "speakers",
      check: (attribute, value, where) => {
        if (attribute === "count" && value !== inputs)
          throw notSupported(
            `${where}channelCount cannot be changed from ${inputs} to ${value}`,
          );
        if (attribute === "mode" && value !== "explicit")
          throw notSupported(
            `${where}channelCountMode cannot be changed from 'explicit' to '${value}'`,
          );
      },
    });
    scripts.set(this, { size, inputs, outputs });
    const slot = contextSlot(context);
    const ref = new WeakRef(this);
    slot?.keep.add(this);
    slot?.routes.set(nodeId(this), (kind, a, b) => {
      const self = ref.deref();
      if (kind === AUDIOPROCESS && self != null) process(self, a, b);
    });
  }

  get bufferSize(): number {
    return scriptSlot(this).size;
  }
}
withEventHandlers(ScriptProcessorNode, ["audioprocess"]);
idl(ScriptProcessorNode);
