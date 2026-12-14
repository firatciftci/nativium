import { dispatch, Event, trust, withEventHandlers } from "#web/events";
import { idl, illegal } from "#web/idl";
import type { AudioBuffer } from "./buffer.ts";
import type { ChannelAttribute, NodeInit } from "./node.ts";
import type { AudioParam } from "./param.ts";
import { isAudioBuffer, nativeBuffer } from "./buffer.ts";
import {
  atLeast,
  constructing,
  dictionary,
  double,
  enumValue,
  executing,
  float,
  float32Array,
  indexSize,
  invalidAccess,
  invalidState,
  notSupported,
  notType,
  reading,
  required,
  sequence,
  setting,
  unsignedLong,
} from "./convert.ts";
import { audioHost, ENDED } from "./host.ts";
import {
  AudioNode,
  contextFor,
  contextOf,
  nodeId,
  optionsFor,
  paramOf,
} from "./node.ts";
import { contextSlot, TOKEN } from "./slots.ts";

const DETUNE_MAX = 153_600;
const GAIN_MAX = 1541.273681640625;

function nyquist(context: object): number {
  return (contextSlot(context)?.sampleRate ?? 48_000) / 2;
}

function floatMember(
  options: Record<string, unknown>,
  key: string,
  fallback: number,
  where: string,
  name: string,
): number {
  const value = options[key];
  return value === undefined
    ? fallback
    : float(value, reading(where, key, name));
}

function doubleMember(
  options: Record<string, unknown>,
  key: string,
  fallback: number,
  where: string,
  name: string,
): number {
  const value = options[key];
  return value === undefined
    ? fallback
    : double(value, reading(where, key, name));
}

function enumMember<T extends string>(
  options: Record<string, unknown>,
  key: string,
  values: ReadonlyArray<T>,
  fallback: T,
  type: string,
  where: string,
  name: string,
): T {
  const value = options[key];
  return value === undefined
    ? fallback
    : enumValue(value, values, type, reading(where, key, name));
}

function base(
  context: object,
  name: string,
  kind: string,
  native: Record<string, unknown>,
  options: Record<string, unknown>,
  rest: Partial<NodeInit> = {},
): NodeInit {
  return {
    context,
    name,
    kind,
    native,
    inputs: 1,
    outputs: 1,
    channelCount: 2,
    channelCountMode: "max",
    channelInterpretation: "speakers",
    options,
    ...rest,
  };
}

function stereoOnly(modeMessage: string): NonNullable<NodeInit["check"]> {
  return (
    attribute: ChannelAttribute,
    value: number | string,
    where: string,
  ) => {
    if (attribute === "count" && typeof value === "number" && value > 2)
      throw notSupported(
        `${where}The channelCount provided (${value}) is outside the range [1, 2].`,
      );
    if (attribute === "mode" && value === "max")
      throw notSupported(`${where}${modeMessage}`);
  };
}

function fire(target: AudioNode, type: string): void {
  const event = new Event(type);
  trust(event);
  dispatch(target, event);
}

type SourceSlot = { started: boolean; stopped: boolean };

const sources = new WeakMap<object, SourceSlot>();

function sourceSlot(node: unknown): SourceSlot {
  const found = sources.get(node as object);
  if (found == null) throw illegal();
  return found;
}

export class AudioScheduledSourceNode extends AudioNode {
  constructor(token?: symbol, init?: NodeInit) {
    if (token !== TOKEN || init == null)
      throw new TypeError("Illegal constructor");
    super(token, { ...init, inputs: 0 });
    sources.set(this, { started: false, stopped: false });
    const context = contextSlot(init.context);
    const ref = new WeakRef(this);
    const id = nodeId(this);
    context?.routes.set(id, (kind) => {
      if (kind !== ENDED) return;
      context.routes.delete(id);
      const self = ref.deref();
      if (self == null) return;
      context.keep.delete(self);
      fire(self, "ended");
    });
  }

  start(when: unknown = 0): void {
    startSource(this, "AudioScheduledSourceNode", [
      double(when, executing("start", "AudioScheduledSourceNode")),
    ]);
  }

  stop(when: unknown = 0): void {
    const self = sourceSlot(this);
    const where = executing("stop", "AudioScheduledSourceNode");
    const time = double(when, where);
    if (!self.started)
      throw invalidState(
        `${where}cannot call stop without calling start first.`,
      );
    if (time < 0)
      throw new RangeError(
        `${where}The stop time provided (${time}) is less than the minimum bound (0).`,
      );
    self.stopped = true;
    audioHost().call(nodeId(this), "stop", [time]);
  }
}
withEventHandlers(AudioScheduledSourceNode, ["ended"]);
idl(AudioScheduledSourceNode);

function startSource(
  node: AudioNode,
  owner: string,
  args: Array<number>,
): void {
  const self = sourceSlot(node);
  const where = executing("start", owner);
  const [when = 0] = args;
  if (self.started)
    throw invalidState(`${where}cannot call start more than once.`);
  if (when < 0)
    throw new RangeError(
      `${where}The start time provided (${when}) is less than the minimum bound (0).`,
    );
  self.started = true;
  const context = contextSlot(contextOf(node));
  context?.keep.add(node);
  context?.onSourceStart?.();
  audioHost().call(nodeId(node), "start", args);
}

type BufferSourceSlot = {
  buffer: AudioBuffer | null;
  hasBuffer: boolean;
  loop: boolean;
  loopStart: number;
  loopEnd: number;
};

const bufferSources = new WeakMap<object, BufferSourceSlot>();

function bufferSlot(node: unknown): BufferSourceSlot {
  const found = bufferSources.get(node as object);
  if (found == null) throw illegal();
  return found;
}

function bufferMember(value: unknown, where: string): AudioBuffer | null {
  if (value == null) return null;
  if (!isAudioBuffer(value))
    throw new TypeError(
      `${where}The provided value is not of type 'AudioBuffer'.`,
    );
  return value;
}

export class AudioBufferSourceNode extends AudioScheduledSourceNode {
  constructor(context: unknown, options?: unknown) {
    const owner = "AudioBufferSourceNode";
    const found = contextFor(context, owner, arguments.length);
    const where = constructing(owner);
    const given = optionsFor(options, owner, "AudioBufferSourceOptions");
    const name = "AudioBufferSourceOptions";
    const buffer = bufferMember(given.buffer, reading(where, "buffer", name));
    const detune = floatMember(given, "detune", 0, where, name);
    const isLoop = Boolean(given.loop);
    const loopEnd = doubleMember(given, "loopEnd", 0, where, name);
    const loopStart = doubleMember(given, "loopStart", 0, where, name);
    const playbackRate = floatMember(given, "playbackRate", 1, where, name);
    super(
      TOKEN,
      base(
        found,
        owner,
        "bufferSource",
        {
          buffer: buffer == null ? 0 : nativeBuffer(buffer),
          detune,
          loop: isLoop,
          loopEnd,
          loopStart,
          playbackRate,
        },
        {},
        {
          params: [
            {
              name: "playbackRate",
              defaultValue: 1,
              rate: "k-rate",
              fixedBy: "AudioBufferSource",
            },
            {
              name: "detune",
              defaultValue: 0,
              rate: "k-rate",
              fixedBy: "AudioBufferSource",
            },
          ],
        },
      ),
    );
    bufferSources.set(this, {
      buffer,
      hasBuffer: buffer != null,
      loop: isLoop,
      loopStart,
      loopEnd,
    });
  }

  get buffer(): AudioBuffer | null {
    return bufferSlot(this).buffer;
  }

  set buffer(value: unknown) {
    const self = bufferSlot(this);
    const where = setting("buffer", "AudioBufferSourceNode");
    const buffer = bufferMember(value, where);
    if (buffer != null && self.hasBuffer)
      throw invalidState(
        `${where}Cannot set buffer to non-null after it has been already been set to a non-null buffer`,
      );
    self.buffer = buffer;
    if (buffer == null) return;
    self.hasBuffer = true;
    audioHost().call(nodeId(this), "setBuffer", [nativeBuffer(buffer)]);
  }

  get playbackRate(): AudioParam {
    return paramOf(this, "playbackRate");
  }

  get detune(): AudioParam {
    return paramOf(this, "detune");
  }

  get loop(): boolean {
    return bufferSlot(this).loop;
  }

  set loop(value: unknown) {
    const self = bufferSlot(this);
    self.loop = Boolean(value);
    audioHost().call(nodeId(this), "setLoop", [self.loop ? 1 : 0]);
  }

  get loopStart(): number {
    return bufferSlot(this).loopStart;
  }

  set loopStart(value: unknown) {
    const self = bufferSlot(this);
    self.loopStart = double(
      value,
      setting("loopStart", "AudioBufferSourceNode"),
    );
    audioHost().call(nodeId(this), "setLoopStart", [self.loopStart]);
  }

  get loopEnd(): number {
    return bufferSlot(this).loopEnd;
  }

  set loopEnd(value: unknown) {
    const self = bufferSlot(this);
    self.loopEnd = double(value, setting("loopEnd", "AudioBufferSourceNode"));
    audioHost().call(nodeId(this), "setLoopEnd", [self.loopEnd]);
  }

  override start(
    when: unknown = 0,
    offset?: unknown,
    duration?: unknown,
  ): void {
    bufferSlot(this);
    const where = executing("start", "AudioBufferSourceNode");
    const args = [double(when, where)];
    if (arguments.length >= 2) {
      const value = double(offset, where);
      if (value < 0)
        throw new RangeError(
          `${where}The offset provided (${value}) is less than the minimum bound (0).`,
        );
      args.push(value);
    }
    if (arguments.length >= 3) {
      const value = double(duration, where);
      if (value < 0)
        throw new RangeError(
          `${where}The duration provided (${value}) is less than the minimum bound (0).`,
        );
      args.push(value);
    }
    startSource(this, "AudioBufferSourceNode", args);
  }
}
idl(AudioBufferSourceNode);

export class ConstantSourceNode extends AudioScheduledSourceNode {
  constructor(context: unknown, options?: unknown) {
    const owner = "ConstantSourceNode";
    const found = contextFor(context, owner, arguments.length);
    const where = constructing(owner);
    const given = optionsFor(options, owner, "ConstantSourceOptions");
    const offset = floatMember(
      given,
      "offset",
      1,
      where,
      "ConstantSourceOptions",
    );
    super(
      TOKEN,
      base(
        found,
        owner,
        "constant",
        { offset },
        {},
        { params: [{ name: "offset", defaultValue: 1 }] },
      ),
    );
  }

  get offset(): AudioParam {
    return paramOf(this, "offset");
  }
}
idl(ConstantSourceNode);

const OSCILLATOR_TYPES = [
  "sine",
  "square",
  "sawtooth",
  "triangle",
  "custom",
] as const;
type OscillatorType = (typeof OSCILLATOR_TYPES)[number];
const oscillatorTypes = new WeakMap<object, OscillatorType>();

export class OscillatorNode extends AudioScheduledSourceNode {
  constructor(context: unknown, options?: unknown) {
    const owner = "OscillatorNode";
    const found = contextFor(context, owner, arguments.length);
    const where = constructing(owner);
    const name = "OscillatorOptions";
    const given = optionsFor(options, owner, name);
    const detune = floatMember(given, "detune", 0, where, name);
    const frequency = floatMember(given, "frequency", 440, where, name);
    const wave = given.periodicWave;
    if (wave !== undefined && !(wave instanceof PeriodicWave))
      throw new TypeError(
        `${reading(where, "periodicWave", name)}The provided value is not of type 'PeriodicWave'.`,
      );
    const type = enumMember(
      given,
      "type",
      OSCILLATOR_TYPES,
      "sine",
      "OscillatorType",
      where,
      name,
    );
    if (type === "custom" && wave === undefined)
      throw invalidState(
        `${where}A PeriodicWave must be specified if the type is set to "custom"`,
      );
    const effective = wave === undefined ? type : "custom";
    super(
      TOKEN,
      base(
        found,
        owner,
        "oscillator",
        {
          type: OSCILLATOR_TYPES.indexOf(effective),
          frequency,
          detune,
          periodicWave: wave === undefined ? 0 : waveId(wave),
        },
        given,
        {
          params: [
            {
              name: "frequency",
              defaultValue: 440,
              minValue: -nyquist(found),
              maxValue: nyquist(found),
            },
            {
              name: "detune",
              defaultValue: 0,
              minValue: -DETUNE_MAX,
              maxValue: DETUNE_MAX,
            },
          ],
        },
      ),
    );
    oscillatorTypes.set(this, effective);
  }

  get type(): string {
    const found = oscillatorTypes.get(this);
    if (found == null) throw illegal();
    return found;
  }

  set type(value: unknown) {
    if (!oscillatorTypes.has(this)) throw illegal();
    const text = String(value);
    const type = OSCILLATOR_TYPES.find((candidate) => candidate === text);
    if (type == null) return;
    if (type === "custom")
      throw invalidState(
        `${setting("type", "OscillatorNode")}'type' cannot be set directly to 'custom'.  Use setPeriodicWave() to create a custom Oscillator type.`,
      );
    oscillatorTypes.set(this, type);
    audioHost().call(nodeId(this), "setType", [OSCILLATOR_TYPES.indexOf(type)]);
  }

  get frequency(): AudioParam {
    return paramOf(this, "frequency");
  }

  get detune(): AudioParam {
    return paramOf(this, "detune");
  }

  setPeriodicWave(periodicWave: unknown): void {
    if (!oscillatorTypes.has(this)) throw illegal();
    const where = executing("setPeriodicWave", "OscillatorNode");
    atLeast(arguments.length, 1, "OscillatorNode", "setPeriodicWave");
    if (!(periodicWave instanceof PeriodicWave))
      throw notType(where, 1, "PeriodicWave");
    oscillatorTypes.set(this, "custom");
    audioHost().call(nodeId(this), "setPeriodicWave", [waveId(periodicWave)]);
  }
}
idl(OscillatorNode);

export class GainNode extends AudioNode {
  constructor(context: unknown, options?: unknown) {
    const owner = "GainNode";
    const found = contextFor(context, owner, arguments.length);
    const where = constructing(owner);
    const given = optionsFor(options, owner, "GainOptions");
    const gain = floatMember(given, "gain", 1, where, "GainOptions");
    super(
      TOKEN,
      base(found, owner, "gain", { gain }, given, {
        params: [{ name: "gain", defaultValue: 1 }],
      }),
    );
  }

  get gain(): AudioParam {
    return paramOf(this, "gain");
  }
}
idl(GainNode);

export class DelayNode extends AudioNode {
  constructor(context: unknown, options?: unknown) {
    const owner = "DelayNode";
    const found = contextFor(context, owner, arguments.length);
    const where = constructing(owner);
    const name = "DelayOptions";
    const given = optionsFor(options, owner, name);
    const delayTime = doubleMember(given, "delayTime", 0, where, name);
    const maxDelayTime = doubleMember(given, "maxDelayTime", 1, where, name);
    checkDelay(maxDelayTime, where);
    super(
      TOKEN,
      base(found, owner, "delay", { delayTime, maxDelayTime }, given, {
        params: [
          {
            name: "delayTime",
            defaultValue: 0,
            minValue: 0,
            maxValue: maxDelayTime,
          },
        ],
      }),
    );
  }

  get delayTime(): AudioParam {
    return paramOf(this, "delayTime");
  }
}
idl(DelayNode);

export function checkDelay(maxDelayTime: number, where: string): void {
  if (!(maxDelayTime > 0 && maxDelayTime < 180))
    throw notSupported(
      `${where}The max delay time provided (${maxDelayTime}) is outside the range (0, 180).`,
    );
}

const BIQUAD_TYPES = [
  "lowpass",
  "highpass",
  "bandpass",
  "lowshelf",
  "highshelf",
  "peaking",
  "notch",
  "allpass",
] as const;
type BiquadType = (typeof BIQUAD_TYPES)[number];
const biquadTypes = new WeakMap<object, BiquadType>();

function frequencyResponse(
  node: AudioNode,
  owner: string,
  count: number,
  frequencies: unknown,
  magnitudes: unknown,
  phases: unknown,
): void {
  atLeast(count, 3, owner, "getFrequencyResponse");
  const where = executing("getFrequencyResponse", owner);
  const hz = float32Array(frequencies, where, 1);
  const magnitude = float32Array(magnitudes, where, 2);
  const phase = float32Array(phases, where, 3);
  for (const [label, array] of [
    ["magResponse", magnitude],
    ["phaseResponse", phase],
  ] as const)
    if (array.length !== hz.length)
      throw invalidAccess(
        `${where}The ${label} length provided (${array.length}) is outside the range [${hz.length}, ${hz.length}].`,
      );
  const scratch = new Float32Array(hz.length * 3);
  scratch.set(hz);
  audioHost().readFloats(nodeId(node), "frequencyResponse", [], scratch);
  magnitude.set(scratch.subarray(hz.length, hz.length * 2));
  phase.set(scratch.subarray(hz.length * 2));
}

export class BiquadFilterNode extends AudioNode {
  constructor(context: unknown, options?: unknown) {
    const owner = "BiquadFilterNode";
    const found = contextFor(context, owner, arguments.length);
    const where = constructing(owner);
    const name = "BiquadFilterOptions";
    const given = optionsFor(options, owner, name);
    const q = floatMember(given, "Q", 1, where, name);
    const detune = floatMember(given, "detune", 0, where, name);
    const frequency = floatMember(given, "frequency", 350, where, name);
    const gain = floatMember(given, "gain", 0, where, name);
    const type = enumMember(
      given,
      "type",
      BIQUAD_TYPES,
      "lowpass",
      "BiquadFilterType",
      where,
      name,
    );
    super(
      TOKEN,
      base(
        found,
        owner,
        "biquad",
        { Q: q, detune, frequency, gain, type: BIQUAD_TYPES.indexOf(type) },
        given,
        {
          params: [
            {
              name: "frequency",
              defaultValue: 350,
              minValue: 0,
              maxValue: nyquist(found),
            },
            {
              name: "detune",
              defaultValue: 0,
              minValue: -DETUNE_MAX,
              maxValue: DETUNE_MAX,
            },
            { name: "Q", defaultValue: 1 },
            { name: "gain", defaultValue: 0, maxValue: GAIN_MAX },
          ],
        },
      ),
    );
    biquadTypes.set(this, type);
  }

  get type(): string {
    const found = biquadTypes.get(this);
    if (found == null) throw illegal();
    return found;
  }

  set type(value: unknown) {
    if (!biquadTypes.has(this)) throw illegal();
    const text = String(value);
    const type = BIQUAD_TYPES.find((candidate) => candidate === text);
    if (type == null) return;
    biquadTypes.set(this, type);
    audioHost().call(nodeId(this), "setType", [BIQUAD_TYPES.indexOf(type)]);
  }

  get frequency(): AudioParam {
    return paramOf(this, "frequency");
  }

  get detune(): AudioParam {
    return paramOf(this, "detune");
  }

  get Q(): AudioParam {
    return paramOf(this, "Q");
  }

  get gain(): AudioParam {
    return paramOf(this, "gain");
  }

  getFrequencyResponse(
    frequencyHz: unknown,
    magResponse: unknown,
    phaseResponse: unknown,
  ): void {
    if (!biquadTypes.has(this)) throw illegal();
    frequencyResponse(
      this,
      "BiquadFilterNode",
      arguments.length,
      frequencyHz,
      magResponse,
      phaseResponse,
    );
  }
}
idl(BiquadFilterNode);

const iirNodes = new WeakSet<object>();

export class IIRFilterNode extends AudioNode {
  constructor(context: unknown, options?: unknown) {
    const owner = "IIRFilterNode";
    const found = contextFor(context, owner, arguments.length, 2);
    const where = constructing(owner);
    const name = "IIRFilterOptions";
    const given = optionsFor(options, owner, name);
    const feedback = sequence(
      required(given, "feedback", where, name),
      reading(where, "feedback", name),
      (item) => double(item, reading(where, "feedback", name)),
    );
    const feedforward = sequence(
      required(given, "feedforward", where, name),
      reading(where, "feedforward", name),
      (item) => double(item, reading(where, "feedforward", name)),
    );
    checkIIR(feedforward, feedback, where);
    super(TOKEN, base(found, owner, "iir", { feedforward, feedback }, given));
    iirNodes.add(this);
  }

  getFrequencyResponse(
    frequencyHz: unknown,
    magResponse: unknown,
    phaseResponse: unknown,
  ): void {
    if (!iirNodes.has(this)) throw illegal();
    frequencyResponse(
      this,
      "IIRFilterNode",
      arguments.length,
      frequencyHz,
      magResponse,
      phaseResponse,
    );
  }
}
idl(IIRFilterNode);

export function checkIIR(
  feedforward: Array<number>,
  feedback: Array<number>,
  where: string,
): void {
  if (feedforward.length === 0 || feedforward.length > 20)
    throw notSupported(
      `${where}The number of feedforward coefficients provided (${feedforward.length}) is outside the range [1, 20].`,
    );
  if (feedback.length === 0 || feedback.length > 20)
    throw notSupported(
      `${where}The number of feedback coefficients provided (${feedback.length}) is outside the range [1, 20].`,
    );
  if (feedforward.every((value) => value === 0))
    throw invalidState(
      `${where}At least one feedforward coefficient must be non-zero.`,
    );
  if (feedback[0] === 0)
    throw invalidState(`${where}First feedback coefficient cannot be zero.`);
}

export class StereoPannerNode extends AudioNode {
  constructor(context: unknown, options?: unknown) {
    const owner = "StereoPannerNode";
    const found = contextFor(context, owner, arguments.length);
    const where = constructing(owner);
    const given = optionsFor(options, owner, "StereoPannerOptions");
    const pan = floatMember(given, "pan", 0, where, "StereoPannerOptions");
    super(
      TOKEN,
      base(found, owner, "stereoPanner", { pan }, given, {
        channelCountMode: "clamped-max",
        params: [{ name: "pan", defaultValue: 0, minValue: -1, maxValue: 1 }],
        check: stereoOnly("StereoPanner: 'max' is not allowed"),
      }),
    );
  }

  get pan(): AudioParam {
    return paramOf(this, "pan");
  }
}
idl(StereoPannerNode);

const PANNING_MODELS = ["equalpower", "HRTF"] as const;
const DISTANCE_MODELS = ["linear", "inverse", "exponential"] as const;

type PannerSlot = {
  panningModel: (typeof PANNING_MODELS)[number];
  distanceModel: (typeof DISTANCE_MODELS)[number];
  refDistance: number;
  maxDistance: number;
  rolloffFactor: number;
  coneInnerAngle: number;
  coneOuterAngle: number;
  coneOuterGain: number;
};

const panners = new WeakMap<object, PannerSlot>();

function pannerSlot(node: unknown): PannerSlot {
  const found = panners.get(node as object);
  if (found == null) throw illegal();
  return found;
}

function checkPanner(
  key: keyof PannerSlot,
  value: number,
  where: string,
): void {
  if ((key === "refDistance" || key === "rolloffFactor") && value < 0)
    throw new RangeError(
      `${where}The ${key} provided (${value}) is less than the minimum bound (0).`,
    );
  if (key === "maxDistance" && value <= 0)
    throw new RangeError(
      `${where}The maxDistance provided (${value}) is less than or equal to the minimum bound (0).`,
    );
  if (key === "coneOuterGain" && (value < 0 || value > 1))
    throw invalidState(
      `${where}The coneOuterGain provided (${value}) is outside the range [0, 1].`,
    );
}

const PANNER_SETTERS: Record<string, string> = {
  refDistance: "setRefDistance",
  maxDistance: "setMaxDistance",
  rolloffFactor: "setRolloffFactor",
  coneInnerAngle: "setConeInnerAngle",
  coneOuterAngle: "setConeOuterAngle",
  coneOuterGain: "setConeOuterGain",
};

function setPannerNumber(
  node: AudioNode,
  key: keyof PannerSlot,
  value: unknown,
): void {
  const self = pannerSlot(node);
  const where = setting(key, "PannerNode");
  const number = double(value, where);
  checkPanner(key, number, where);
  Reflect.set(self, key, number);
  audioHost().call(nodeId(node), PANNER_SETTERS[key] ?? "", [number]);
}

export class PannerNode extends AudioNode {
  constructor(context: unknown, options?: unknown) {
    const owner = "PannerNode";
    const found = contextFor(context, owner, arguments.length);
    const where = constructing(owner);
    const name = "PannerOptions";
    const given = optionsFor(options, owner, name);
    const settings: PannerSlot = {
      coneInnerAngle: doubleMember(given, "coneInnerAngle", 360, where, name),
      coneOuterAngle: doubleMember(given, "coneOuterAngle", 360, where, name),
      coneOuterGain: doubleMember(given, "coneOuterGain", 0, where, name),
      distanceModel: enumMember(
        given,
        "distanceModel",
        DISTANCE_MODELS,
        "inverse",
        "DistanceModelType",
        where,
        name,
      ),
      maxDistance: doubleMember(given, "maxDistance", 10_000, where, name),
      panningModel: "equalpower",
      refDistance: 1,
      rolloffFactor: 1,
    };
    const positions = {
      orientationX: floatMember(given, "orientationX", 1, where, name),
      orientationY: floatMember(given, "orientationY", 0, where, name),
      orientationZ: floatMember(given, "orientationZ", 0, where, name),
    };
    settings.panningModel = enumMember(
      given,
      "panningModel",
      PANNING_MODELS,
      "equalpower",
      "PanningModelType",
      where,
      name,
    );
    const position = {
      positionX: floatMember(given, "positionX", 0, where, name),
      positionY: floatMember(given, "positionY", 0, where, name),
      positionZ: floatMember(given, "positionZ", 0, where, name),
    };
    settings.refDistance = doubleMember(given, "refDistance", 1, where, name);
    settings.rolloffFactor = doubleMember(
      given,
      "rolloffFactor",
      1,
      where,
      name,
    );
    for (const key of [
      "refDistance",
      "maxDistance",
      "rolloffFactor",
      "coneOuterGain",
    ] as const)
      checkPanner(key, settings[key], where);
    super(
      TOKEN,
      base(
        found,
        owner,
        "panner",
        {
          ...settings,
          ...positions,
          ...position,
          panningModel: PANNING_MODELS.indexOf(settings.panningModel),
          distanceModel: DISTANCE_MODELS.indexOf(settings.distanceModel),
        },
        given,
        {
          channelCountMode: "clamped-max",
          check: stereoOnly("Panner: 'max' is not allowed"),
          params: [
            { name: "positionX", defaultValue: 0 },
            { name: "positionY", defaultValue: 0 },
            { name: "positionZ", defaultValue: 0 },
            { name: "orientationX", defaultValue: 1 },
            { name: "orientationY", defaultValue: 0 },
            { name: "orientationZ", defaultValue: 0 },
          ],
        },
      ),
    );
    panners.set(this, settings);
  }

  get panningModel(): string {
    return pannerSlot(this).panningModel;
  }

  set panningModel(value: unknown) {
    const self = pannerSlot(this);
    const text = String(value);
    const model = PANNING_MODELS.find((candidate) => candidate === text);
    if (model == null) return;
    self.panningModel = model;
    audioHost().call(nodeId(this), "setPanningModel", [
      PANNING_MODELS.indexOf(model),
    ]);
  }

  get distanceModel(): string {
    return pannerSlot(this).distanceModel;
  }

  set distanceModel(value: unknown) {
    const self = pannerSlot(this);
    const text = String(value);
    const model = DISTANCE_MODELS.find((candidate) => candidate === text);
    if (model == null) return;
    self.distanceModel = model;
    audioHost().call(nodeId(this), "setDistanceModel", [
      DISTANCE_MODELS.indexOf(model),
    ]);
  }

  get positionX(): AudioParam {
    return paramOf(this, "positionX");
  }

  get positionY(): AudioParam {
    return paramOf(this, "positionY");
  }

  get positionZ(): AudioParam {
    return paramOf(this, "positionZ");
  }

  get orientationX(): AudioParam {
    return paramOf(this, "orientationX");
  }

  get orientationY(): AudioParam {
    return paramOf(this, "orientationY");
  }

  get orientationZ(): AudioParam {
    return paramOf(this, "orientationZ");
  }

  get refDistance(): number {
    return pannerSlot(this).refDistance;
  }

  set refDistance(value: unknown) {
    setPannerNumber(this, "refDistance", value);
  }

  get maxDistance(): number {
    return pannerSlot(this).maxDistance;
  }

  set maxDistance(value: unknown) {
    setPannerNumber(this, "maxDistance", value);
  }

  get rolloffFactor(): number {
    return pannerSlot(this).rolloffFactor;
  }

  set rolloffFactor(value: unknown) {
    setPannerNumber(this, "rolloffFactor", value);
  }

  get coneInnerAngle(): number {
    return pannerSlot(this).coneInnerAngle;
  }

  set coneInnerAngle(value: unknown) {
    setPannerNumber(this, "coneInnerAngle", value);
  }

  get coneOuterAngle(): number {
    return pannerSlot(this).coneOuterAngle;
  }

  set coneOuterAngle(value: unknown) {
    setPannerNumber(this, "coneOuterAngle", value);
  }

  get coneOuterGain(): number {
    return pannerSlot(this).coneOuterGain;
  }

  set coneOuterGain(value: unknown) {
    setPannerNumber(this, "coneOuterGain", value);
  }

  setPosition(x: unknown, y: unknown, z: unknown): void {
    pannerSlot(this);
    setTriple(
      this,
      "setPosition",
      "PannerNode",
      ["positionX", "positionY", "positionZ"],
      arguments.length,
      [x, y, z],
    );
  }

  setOrientation(x: unknown, y: unknown, z: unknown): void {
    pannerSlot(this);
    setTriple(
      this,
      "setOrientation",
      "PannerNode",
      ["orientationX", "orientationY", "orientationZ"],
      arguments.length,
      [x, y, z],
    );
  }
}
idl(PannerNode);

export function setTriple(
  owner: object,
  method: string,
  name: string,
  params: Array<string>,
  count: number,
  args: Array<unknown>,
  paramFor: (owner: object, name: string) => AudioParam = paramOf,
): void {
  atLeast(count, params.length, name, method);
  const where = executing(method, name);
  const values = params.map((_, index) => float(args[index], where));
  for (const [index, param] of params.entries())
    paramFor(owner, param).value = values[index];
}

const shapers = new WeakMap<
  object,
  { curve: Float32Array | null; oversample: string }
>();
const OVERSAMPLES = ["none", "2x", "4x"] as const;

function shaperSlot(node: unknown): {
  curve: Float32Array | null;
  oversample: string;
} {
  const found = shapers.get(node as object);
  if (found == null) throw illegal();
  return found;
}

export class WaveShaperNode extends AudioNode {
  constructor(context: unknown, options?: unknown) {
    const owner = "WaveShaperNode";
    const found = contextFor(context, owner, arguments.length);
    const where = constructing(owner);
    const name = "WaveShaperOptions";
    const given = optionsFor(options, owner, name);
    const curve =
      given.curve === undefined
        ? null
        : Float32Array.from(
            sequence(given.curve, reading(where, "curve", name), (item) =>
              float(item, reading(where, "curve", name)),
            ),
          );
    const oversample = enumMember(
      given,
      "oversample",
      OVERSAMPLES,
      "none",
      "OverSampleType",
      where,
      name,
    );
    if (curve != null && curve.length < 2)
      throw invalidAccess(
        `${where}The curve length provided (${curve.length}) is less than the minimum bound (2).`,
      );
    super(
      TOKEN,
      base(
        found,
        owner,
        "waveShaper",
        {
          curve: curve == null ? null : [...curve],
          oversample: OVERSAMPLES.indexOf(oversample),
        },
        given,
      ),
    );
    shapers.set(this, { curve, oversample });
  }

  get curve(): Float32Array | null {
    return shaperSlot(this).curve;
  }

  set curve(value: unknown) {
    const self = shaperSlot(this);
    if (value == null) {
      self.curve = null;
      audioHost().write(nodeId(this), "curve", [], new Float32Array(0));
      return;
    }
    const where = setting("curve", "WaveShaperNode");
    if (!(value instanceof Float32Array))
      throw new TypeError(
        `${where}The provided value is not of type 'Float32Array'.`,
      );
    if (value.length < 2)
      throw invalidAccess(
        `${where}The curve length provided (${value.length}) is less than the minimum bound (2).`,
      );
    self.curve = new Float32Array(value);
    audioHost().write(nodeId(this), "curve", [], self.curve);
  }

  get oversample(): string {
    return shaperSlot(this).oversample;
  }

  set oversample(value: unknown) {
    const self = shaperSlot(this);
    const text = String(value);
    const oversample = OVERSAMPLES.find((candidate) => candidate === text);
    if (oversample == null) return;
    self.oversample = oversample;
    audioHost().call(nodeId(this), "setOversample", [
      OVERSAMPLES.indexOf(oversample),
    ]);
  }
}
idl(WaveShaperNode);

type AnalyserSlot = {
  fftSize: number;
  minDecibels: number;
  maxDecibels: number;
  smoothingTimeConstant: number;
};

const analysers = new WeakMap<object, AnalyserSlot>();

function analyserSlot(node: unknown): AnalyserSlot {
  const found = analysers.get(node as object);
  if (found == null) throw illegal();
  return found;
}

function checkFftSize(size: number, where: string): void {
  if (size < 32 || size > 32_768)
    throw indexSize(
      `${where}The FFT size provided (${size}) is outside the range [32, 32768].`,
    );
  if ((size & (size - 1)) !== 0)
    throw indexSize(
      `${where}The value provided (${size}) is not a power of two.`,
    );
}

function checkSmoothing(value: number, where: string): void {
  if (value < 0 || value > 1)
    throw indexSize(
      `${where}The smoothing value provided (${value}) is outside the range [0, 1].`,
    );
}

function analyserData(
  node: AudioNode,
  method: string,
  array: unknown,
  kind: "frequency" | "time",
  isFloat: boolean,
): void {
  const self = analyserSlot(node);
  const where = executing(method, "AnalyserNode");
  const type = isFloat ? Float32Array : Uint8Array;
  if (!(array instanceof type))
    throw notType(where, 1, isFloat ? "Float32Array" : "Uint8Array");
  const size = kind === "frequency" ? self.fftSize / 2 : self.fftSize;
  const count = Math.min(array.length, size);
  if (count === 0) return;
  const host = audioHost();
  if (isFloat) {
    const scratch = new Float32Array(size);
    host.readFloats(nodeId(node), kind, [], scratch);
    (array as Float32Array).set(scratch.subarray(0, count));
    return;
  }
  const scratch = new Uint8Array(size);
  host.readBytes(nodeId(node), kind, scratch);
  (array as Uint8Array).set(scratch.subarray(0, count));
}

export class AnalyserNode extends AudioNode {
  constructor(context: unknown, options?: unknown) {
    const owner = "AnalyserNode";
    const found = contextFor(context, owner, arguments.length);
    const where = constructing(owner);
    const name = "AnalyserOptions";
    const given = optionsFor(options, owner, name);
    const fftSize =
      given.fftSize === undefined ? 2048 : unsignedLong(given.fftSize);
    const maxDecibels = doubleMember(given, "maxDecibels", -30, where, name);
    const minDecibels = doubleMember(given, "minDecibels", -100, where, name);
    const smoothingTimeConstant = doubleMember(
      given,
      "smoothingTimeConstant",
      0.8,
      where,
      name,
    );
    checkFftSize(fftSize, where);
    if (minDecibels >= maxDecibels)
      throw indexSize(
        `${where}maxDecibels (${maxDecibels}) must be greater than or equal to minDecibels (${minDecibels}).`,
      );
    checkSmoothing(smoothingTimeConstant, where);
    super(
      TOKEN,
      base(
        found,
        owner,
        "analyser",
        { fftSize, maxDecibels, minDecibels, smoothingTimeConstant },
        given,
      ),
    );
    analysers.set(this, {
      fftSize,
      minDecibels,
      maxDecibels,
      smoothingTimeConstant,
    });
  }

  get fftSize(): number {
    return analyserSlot(this).fftSize;
  }

  set fftSize(value: unknown) {
    const self = analyserSlot(this);
    const size = unsignedLong(value);
    checkFftSize(size, setting("fftSize", "AnalyserNode"));
    self.fftSize = size;
    audioHost().call(nodeId(this), "setFftSize", [size]);
  }

  get frequencyBinCount(): number {
    return analyserSlot(this).fftSize / 2;
  }

  get minDecibels(): number {
    return analyserSlot(this).minDecibels;
  }

  set minDecibels(value: unknown) {
    const self = analyserSlot(this);
    const where = setting("minDecibels", "AnalyserNode");
    const number = double(value, where);
    if (number >= self.maxDecibels)
      throw indexSize(
        `${where}The minDecibels provided (${number}) is greater than the maximum bound (${self.maxDecibels}).`,
      );
    self.minDecibels = number;
    audioHost().call(nodeId(this), "setMinDecibels", [number]);
  }

  get maxDecibels(): number {
    return analyserSlot(this).maxDecibels;
  }

  set maxDecibels(value: unknown) {
    const self = analyserSlot(this);
    const where = setting("maxDecibels", "AnalyserNode");
    const number = double(value, where);
    if (number <= self.minDecibels)
      throw indexSize(
        `${where}The maxDecibels provided (${number}) is less than the minimum bound (${self.minDecibels}).`,
      );
    self.maxDecibels = number;
    audioHost().call(nodeId(this), "setMaxDecibels", [number]);
  }

  get smoothingTimeConstant(): number {
    return analyserSlot(this).smoothingTimeConstant;
  }

  set smoothingTimeConstant(value: unknown) {
    const self = analyserSlot(this);
    const where = setting("smoothingTimeConstant", "AnalyserNode");
    const number = double(value, where);
    checkSmoothing(number, where);
    self.smoothingTimeConstant = number;
    audioHost().call(nodeId(this), "setSmoothingTimeConstant", [number]);
  }

  getFloatFrequencyData(array: unknown): void {
    atLeast(arguments.length, 1, "AnalyserNode", "getFloatFrequencyData");
    analyserData(this, "getFloatFrequencyData", array, "frequency", true);
  }

  getByteFrequencyData(array: unknown): void {
    atLeast(arguments.length, 1, "AnalyserNode", "getByteFrequencyData");
    analyserData(this, "getByteFrequencyData", array, "frequency", false);
  }

  getFloatTimeDomainData(array: unknown): void {
    atLeast(arguments.length, 1, "AnalyserNode", "getFloatTimeDomainData");
    analyserData(this, "getFloatTimeDomainData", array, "time", true);
  }

  getByteTimeDomainData(array: unknown): void {
    atLeast(arguments.length, 1, "AnalyserNode", "getByteTimeDomainData");
    analyserData(this, "getByteTimeDomainData", array, "time", false);
  }
}
idl(AnalyserNode);

export class ChannelMergerNode extends AudioNode {
  constructor(context: unknown, options?: unknown) {
    const owner = "ChannelMergerNode";
    const found = contextFor(context, owner, arguments.length);
    const where = constructing(owner);
    const given = optionsFor(options, owner, "ChannelMergerOptions");
    const inputs =
      given.numberOfInputs === undefined
        ? 6
        : unsignedLong(given.numberOfInputs);
    checkPorts(inputs, "inputs", where);
    super(
      TOKEN,
      base(found, owner, "merger", { numberOfInputs: inputs }, given, {
        inputs,
        channelCount: 1,
        channelCountMode: "explicit",
        check: (attribute, value, at) => {
          if (attribute === "count" && value !== 1)
            throw invalidState(
              `${at}ChannelMerger: channelCount cannot be changed from 1`,
            );
          if (attribute === "mode" && value !== "explicit")
            throw invalidState(
              `${at}ChannelMerger: channelCountMode cannot be changed from 'explicit'`,
            );
        },
      }),
    );
  }
}
idl(ChannelMergerNode);

export function checkPorts(
  count: number,
  label: "inputs" | "outputs",
  where: string,
): void {
  if (count < 1 || count > 32)
    throw indexSize(
      `${where}The number of ${label} provided (${count}) is outside the range [1, 32].`,
    );
}

export class ChannelSplitterNode extends AudioNode {
  constructor(context: unknown, options?: unknown) {
    const owner = "ChannelSplitterNode";
    const found = contextFor(context, owner, arguments.length);
    const where = constructing(owner);
    const given = optionsFor(options, owner, "ChannelSplitterOptions");
    const outputs =
      given.numberOfOutputs === undefined
        ? 6
        : unsignedLong(given.numberOfOutputs);
    checkPorts(outputs, "outputs", where);
    super(
      TOKEN,
      base(found, owner, "splitter", { numberOfOutputs: outputs }, given, {
        outputs,
        channelCount: outputs,
        channelCountMode: "explicit",
        channelInterpretation: "discrete",
        check: (attribute, value, at) => {
          if (attribute === "count" && value !== outputs)
            throw invalidState(
              `${at}ChannelSplitter: channelCount cannot be changed from ${outputs}`,
            );
          if (attribute === "mode" && value !== "explicit")
            throw invalidState(
              `${at}ChannelSplitter: channelCountMode cannot be changed from 'explicit'`,
            );
          if (attribute === "interpretation" && value !== "discrete")
            throw invalidState(
              `${at}ChannelSplitter: channelInterpretation cannot be changed from 'discrete'`,
            );
        },
      }),
    );
  }
}
idl(ChannelSplitterNode);

const convolvers = new WeakMap<
  object,
  { buffer: AudioBuffer | null; normalize: boolean }
>();

function convolverSlot(node: unknown): {
  buffer: AudioBuffer | null;
  normalize: boolean;
} {
  const found = convolvers.get(node as object);
  if (found == null) throw illegal();
  return found;
}

function checkConvolverBuffer(
  buffer: AudioBuffer,
  context: object,
  where: string,
): void {
  const channels = buffer.numberOfChannels;
  if (channels !== 1 && channels !== 2 && channels !== 4)
    throw notSupported(
      `${where}The buffer must have 1, 2, or 4 channels, not ${channels}`,
    );
  const rate = contextSlot(context)?.sampleRate ?? 0;
  if (buffer.sampleRate !== rate)
    throw notSupported(
      `${where}The buffer sample rate of ${buffer.sampleRate} does not match the context rate of ${rate} Hz.`,
    );
}

export class ConvolverNode extends AudioNode {
  constructor(context: unknown, options?: unknown) {
    const owner = "ConvolverNode";
    const found = contextFor(context, owner, arguments.length);
    const where = constructing(owner);
    const name = "ConvolverOptions";
    const given = optionsFor(options, owner, name);
    const buffer = bufferMember(given.buffer, reading(where, "buffer", name));
    const isNormalizationDisabled = Boolean(given.disableNormalization);
    if (buffer != null) checkConvolverBuffer(buffer, found, where);
    super(
      TOKEN,
      base(
        found,
        owner,
        "convolver",
        {
          buffer: buffer == null ? 0 : nativeBuffer(buffer),
          disableNormalization: isNormalizationDisabled,
        },
        given,
        {
          channelCountMode: "clamped-max",
          check: stereoOnly(
            "ConvolverNode: channelCountMode cannot be changed to 'max'",
          ),
        },
      ),
    );
    convolvers.set(this, { buffer, normalize: !isNormalizationDisabled });
  }

  get buffer(): AudioBuffer | null {
    return convolverSlot(this).buffer;
  }

  set buffer(value: unknown) {
    const self = convolverSlot(this);
    const where = setting("buffer", "ConvolverNode");
    const buffer = bufferMember(value, where);
    if (buffer != null) checkConvolverBuffer(buffer, contextOf(this), where);
    self.buffer = buffer;
    audioHost().call(nodeId(this), "setBuffer", [
      buffer == null ? 0 : nativeBuffer(buffer),
    ]);
  }

  get normalize(): boolean {
    return convolverSlot(this).normalize;
  }

  set normalize(value: unknown) {
    const self = convolverSlot(this);
    self.normalize = Boolean(value);
    audioHost().call(nodeId(this), "setNormalize", [self.normalize ? 1 : 0]);
  }
}
idl(ConvolverNode);

export class DynamicsCompressorNode extends AudioNode {
  constructor(context: unknown, options?: unknown) {
    const owner = "DynamicsCompressorNode";
    const found = contextFor(context, owner, arguments.length);
    const where = constructing(owner);
    const name = "DynamicsCompressorOptions";
    const given = optionsFor(options, owner, name);
    const attack = floatMember(given, "attack", 0.003, where, name);
    const knee = floatMember(given, "knee", 30, where, name);
    const ratio = floatMember(given, "ratio", 12, where, name);
    const release = floatMember(given, "release", 0.25, where, name);
    const threshold = floatMember(given, "threshold", -24, where, name);
    super(
      TOKEN,
      base(
        found,
        owner,
        "compressor",
        { attack, knee, ratio, release, threshold },
        given,
        {
          channelCountMode: "clamped-max",
          check: stereoOnly(
            "The provided value 'max' is not an allowed value for ChannelCountMode",
          ),
          params: [
            {
              name: "threshold",
              defaultValue: -24,
              minValue: -100,
              maxValue: 0,
              rate: "k-rate",
              fixedBy: "DynamicsCompressor",
            },
            {
              name: "knee",
              defaultValue: 30,
              minValue: 0,
              maxValue: 40,
              rate: "k-rate",
              fixedBy: "DynamicsCompressor",
            },
            {
              name: "ratio",
              defaultValue: 12,
              minValue: 1,
              maxValue: 20,
              rate: "k-rate",
              fixedBy: "DynamicsCompressor",
            },
            {
              name: "attack",
              defaultValue: 0.003,
              minValue: 0,
              maxValue: 1,
              rate: "k-rate",
              fixedBy: "DynamicsCompressor",
            },
            {
              name: "release",
              defaultValue: 0.25,
              minValue: 0,
              maxValue: 1,
              rate: "k-rate",
              fixedBy: "DynamicsCompressor",
            },
          ],
        },
      ),
    );
  }

  get threshold(): AudioParam {
    return paramOf(this, "threshold");
  }

  get knee(): AudioParam {
    return paramOf(this, "knee");
  }

  get ratio(): AudioParam {
    return paramOf(this, "ratio");
  }

  get reduction(): number {
    return Math.fround(audioHost().call(nodeId(this), "reduction", []));
  }

  get attack(): AudioParam {
    return paramOf(this, "attack");
  }

  get release(): AudioParam {
    return paramOf(this, "release");
  }
}
idl(DynamicsCompressorNode);

const waves = new WeakMap<object, number>();

function waveId(wave: PeriodicWave): number {
  const found = waves.get(wave);
  if (found == null) throw illegal();
  return found;
}

export function makeWave(
  context: object,
  real: Array<number> | undefined,
  imag: Array<number> | undefined,
  isNormalizationDisabled: boolean,
  where: string,
): number {
  if (real != null && imag != null && real.length !== imag.length)
    throw indexSize(
      `${where}length of real array (${real.length}) and length of imaginary array (${imag.length}) must match.`,
    );
  const length = real?.length ?? imag?.length ?? 2;
  if (length < 2)
    throw indexSize(
      `${where}The length of the ${real == null ? "imag" : "real"} array provided (${length}) is less than the minimum bound (2).`,
    );
  const context_ = contextSlot(context);
  if (context_ == null) throw illegal();
  const fallbackImag = Array.from({ length }, (_, index) =>
    index === 1 ? 1 : 0,
  );
  return audioHost().create(
    context_.id,
    "wave",
    JSON.stringify({
      real: real ?? [...new Float32Array(length)],
      imag:
        imag ?? (real == null ? fallbackImag : [...new Float32Array(length)]),
      disableNormalization: isNormalizationDisabled,
    }),
  );
}

export class PeriodicWave {
  constructor(context: unknown, options?: unknown) {
    const owner = "PeriodicWave";
    const found = contextFor(context, owner, arguments.length);
    const where = constructing(owner);
    const name = "PeriodicWaveOptions";
    const given = dictionary(options, where, name);
    const isNormalizationDisabled = Boolean(given.disableNormalization);
    const imag =
      given.imag === undefined
        ? undefined
        : sequence(given.imag, reading(where, "imag", name), (item) =>
            float(item, reading(where, "imag", name)),
          );
    const real =
      given.real === undefined
        ? undefined
        : sequence(given.real, reading(where, "real", name), (item) =>
            float(item, reading(where, "real", name)),
          );
    waves.set(
      this,
      makeWave(found, real, imag, isNormalizationDisabled, where),
    );
  }
}
idl(PeriodicWave);

export function adoptWave(id: number): PeriodicWave {
  const wave = Object.create(PeriodicWave.prototype) as PeriodicWave;
  waves.set(wave, id);
  return wave;
}

const destinations = new WeakMap<object, number>();

export class AudioDestinationNode extends AudioNode {
  constructor(
    token?: symbol,
    context?: object,
    channels?: number,
    isOffline?: boolean,
  ) {
    if (token !== TOKEN || context == null || channels == null)
      throw new TypeError("Illegal constructor");
    super(token, {
      context,
      name: "AudioDestinationNode",
      kind: "destination",
      native: {},
      inputs: 1,
      outputs: 0,
      channelCount: isOffline === true ? channels : 2,
      channelCountMode: "explicit",
      channelInterpretation: "speakers",
      check: (attribute, value, where) => {
        if (attribute !== "count" || typeof value !== "number") return;
        if (isOffline === true && value !== channels)
          throw invalidState(
            `${where}Cannot change channel count on the OfflineAudioDestinationNode`,
          );
        if (value > channels)
          throw indexSize(
            `${where}The channel count provided (${value}) is outside the range [1, ${channels}].`,
          );
      },
    });
    destinations.set(this, channels);
  }

  get maxChannelCount(): number {
    const found = destinations.get(this);
    if (found == null) throw illegal();
    return found;
  }
}
idl(AudioDestinationNode);

const listeners = new WeakMap<object, Map<string, AudioParam>>();

function listenerParam(listener: object, name: string): AudioParam {
  const found = listeners.get(listener)?.get(name);
  if (found == null) throw illegal();
  return found;
}

export class AudioListener {
  constructor(token?: symbol, params?: Map<string, AudioParam>) {
    if (token !== TOKEN || params == null)
      throw new TypeError("Illegal constructor");
    listeners.set(this, params);
  }

  get positionX(): AudioParam {
    return listenerParam(this, "positionX");
  }

  get positionY(): AudioParam {
    return listenerParam(this, "positionY");
  }

  get positionZ(): AudioParam {
    return listenerParam(this, "positionZ");
  }

  get forwardX(): AudioParam {
    return listenerParam(this, "forwardX");
  }

  get forwardY(): AudioParam {
    return listenerParam(this, "forwardY");
  }

  get forwardZ(): AudioParam {
    return listenerParam(this, "forwardZ");
  }

  get upX(): AudioParam {
    return listenerParam(this, "upX");
  }

  get upY(): AudioParam {
    return listenerParam(this, "upY");
  }

  get upZ(): AudioParam {
    return listenerParam(this, "upZ");
  }

  setPosition(x: unknown, y: unknown, z: unknown): void {
    if (!listeners.has(this)) throw illegal();
    setTriple(
      this,
      "setPosition",
      "AudioListener",
      ["positionX", "positionY", "positionZ"],
      arguments.length,
      [x, y, z],
      listenerParam,
    );
  }

  setOrientation(
    x: unknown,
    y: unknown,
    z: unknown,
    xUp: unknown,
    yUp: unknown,
    zUp: unknown,
  ): void {
    if (!listeners.has(this)) throw illegal();
    setTriple(
      this,
      "setOrientation",
      "AudioListener",
      ["forwardX", "forwardY", "forwardZ", "upX", "upY", "upZ"],
      arguments.length,
      [x, y, z, xUp, yUp, zUp],
      listenerParam,
    );
  }
}
idl(AudioListener);

export const LISTENER_PARAMS: Array<{ name: string; defaultValue: number }> = [
  { name: "positionX", defaultValue: 0 },
  { name: "positionY", defaultValue: 0 },
  { name: "positionZ", defaultValue: 0 },
  { name: "forwardX", defaultValue: 0 },
  { name: "forwardY", defaultValue: 0 },
  { name: "forwardZ", defaultValue: -1 },
  { name: "upX", defaultValue: 0 },
  { name: "upY", defaultValue: 1 },
  { name: "upZ", defaultValue: 0 },
];
