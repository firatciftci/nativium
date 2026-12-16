import {
  dispatch,
  DOMException,
  Event,
  EventTarget,
  isAutoplayAllowed,
  missingArguments,
  trust,
  withEventHandlers,
} from "#web/events";
import { idl, illegal } from "#web/idl";
import { mediaTaps } from "#web/media-tap";
import { MediaStream } from "#web/parts/mediastream";
import type { AudioEvents } from "./host.ts";
import type { AudioParam } from "./param.ts";
import type { ContextSlot, ContextState } from "./slots.ts";
import type { AudioWorklet } from "./worklet.ts";
import {
  adoptBuffer,
  AudioBuffer,
  checkedBuffer,
  isAudioBuffer,
} from "./buffer.ts";
import {
  atLeast,
  checkChannels,
  checkFrames,
  checkRate,
  constructing,
  dictionary,
  double,
  enumValue,
  executing,
  float,
  indexSize,
  invalidState,
  notType,
  reading,
  required,
  sequence,
  unsignedLong,
} from "./convert.ts";
import {
  audioHost,
  COMPLETE,
  DECODED,
  DONE,
  FAILED,
  released,
} from "./host.ts";
import {
  AnalyserNode,
  AudioBufferSourceNode,
  AudioDestinationNode,
  AudioListener,
  BiquadFilterNode,
  ChannelMergerNode,
  ChannelSplitterNode,
  checkDelay,
  checkIIR,
  checkPorts,
  ConstantSourceNode,
  ConvolverNode,
  DelayNode,
  DynamicsCompressorNode,
  GainNode,
  IIRFilterNode,
  LISTENER_PARAMS,
  OscillatorNode,
  PannerNode,
  PeriodicWave,
  StereoPannerNode,
  WaveShaperNode,
} from "./nodes.ts";
import { createParam } from "./param.ts";
import {
  checkScript,
  chooseBufferSize,
  ScriptProcessorNode,
} from "./script.ts";
import { contextSlot, registerContext, TOKEN } from "./slots.ts";
import {
  checkElement,
  MediaElementAudioSourceNode,
  MediaStreamAudioDestinationNode,
  MediaStreamAudioSourceNode,
} from "./streams.ts";
import { audioWorkletOf } from "./worklet.ts";

type Pending = { resolve: () => void; reject: (error: unknown) => void };

type Decode = {
  resolve: (buffer: AudioBuffer) => void;
  reject: (error: unknown) => void;
  success: unknown;
  failure: unknown;
};

type ContextExtra = {
  destination: AudioDestinationNode | null;
  worklet?: AudioWorklet;
  listener: AudioListener | null;
  channels: number;
  length: number;
  requests: Map<number, Pending>;
  decodes: Map<number, Decode>;
  next: number;
  isRendering: boolean;
  suspends: Set<number>;
  rendered: ((buffer: AudioBuffer) => void) | null;
  abort: ((error: unknown) => void) | null;
};

type Owner = { context: BaseAudioContext | null };

const extras = new WeakMap<object, ContextExtra>();
const renderedBuffers = new WeakMap<object, AudioBuffer>();
const LATENCY = ["balanced", "interactive", "playback"] as const;

function slot(context: unknown): ContextSlot {
  const found = contextSlot(context);
  if (found == null) throw illegal();
  return found;
}

function extra(context: unknown): ContextExtra {
  const found = extras.get(context as object);
  if (found == null) throw illegal();
  return found;
}

function fire(target: EventTarget, event: Event): void {
  trust(event);
  dispatch(target, event);
}

function setState(context: BaseAudioContext, state: ContextState): void {
  const self = slot(context);
  if (self.state === state) return;
  self.state = state;
  setTimeout(() => fire(context, new Event("statechange")), 0);
}

async function request(
  context: BaseAudioContext,
  method: string,
  args: Array<number> = [],
): Promise<void> {
  const self = slot(context);
  const more = extra(context);
  more.next += 1;
  const id = more.next;
  return new Promise<void>((resolve, reject) => {
    more.requests.set(id, { resolve, reject });
    audioHost().call(self.id, method, [id, ...args]);
  });
}

function take(buffer: ArrayBuffer): Uint8Array {
  const transfer: unknown = Reflect.get(buffer, "transfer");
  if (typeof transfer === "function")
    return new Uint8Array(Reflect.apply(transfer, buffer, []) as ArrayBuffer);
  const copy = new Uint8Array(new Uint8Array(buffer));
  structuredClone(buffer, { transfer: [buffer] });
  return copy;
}

function isDetached(buffer: ArrayBuffer): boolean {
  const detached: unknown = Reflect.get(buffer, "detached");
  return detached === true;
}

function settleDecode(
  more: ContextExtra,
  kind: number,
  request: number,
  buffer: number,
): void {
  const pending = more.decodes.get(request);
  more.decodes.delete(request);
  if (pending == null) return;
  if (kind === DECODED) {
    const decoded = adoptBuffer(buffer);
    if (typeof pending.success === "function")
      Reflect.apply(pending.success, undefined, [decoded]);
    pending.resolve(decoded);
    return;
  }
  const error = new DOMException(
    "Unable to decode audio data",
    "EncodingError",
  );
  if (typeof pending.failure === "function")
    Reflect.apply(pending.failure, undefined, [error]);
  pending.reject(error);
}

function handle(
  context: BaseAudioContext,
  kind: number,
  a: number,
  b: number,
): void {
  const more = extra(context);
  if (kind === DONE) {
    const pending = more.requests.get(a);
    more.requests.delete(a);
    pending?.resolve();
    return;
  }
  if (kind === DECODED || kind === FAILED) {
    settleDecode(more, kind, a, b);
    return;
  }
  if (kind === COMPLETE) more.rendered?.(adoptBuffer(a));
}

function events(owner: Owner): AudioEvents {
  return (target, kind, a, b) => {
    const context = owner.context;
    if (context == null) return;
    const self = slot(context);
    if (target === self.id) {
      handle(context, kind, a, b);
      return;
    }
    self.routes.get(target)?.(kind, a, b);
  };
}

export class BaseAudioContext extends EventTarget {
  constructor(
    token?: symbol,
    id?: number,
    isOffline = false,
    channels = 2,
    length = 0,
  ) {
    if (token !== TOKEN || id == null)
      throw new TypeError("Illegal constructor");
    super();
    registerContext(this, {
      id,
      isOffline,
      sampleRate: Math.fround(audioHost().call(id, "sampleRate", [])),
      state: "suspended",
      routes: new Map(),
      keep: new Set(),
    });
    extras.set(this, {
      destination: null,
      listener: null,
      channels,
      length,
      requests: new Map(),
      decodes: new Map(),
      next: 0,
      isRendering: false,
      suspends: new Set(),
      rendered: null,
      abort: null,
    });
  }

  get audioWorklet(): AudioWorklet {
    const more = extra(this);
    more.worklet ??= audioWorkletOf(this);
    return more.worklet;
  }

  get destination(): AudioDestinationNode {
    const more = extra(this);
    more.destination ??= new AudioDestinationNode(
      TOKEN,
      this,
      more.channels,
      slot(this).isOffline,
    );
    return more.destination;
  }

  get sampleRate(): number {
    return slot(this).sampleRate;
  }

  get currentTime(): number {
    const self = slot(this);
    return self.renderTime ?? audioHost().call(self.id, "currentTime", []);
  }

  get listener(): AudioListener {
    const self = slot(this);
    const more = extra(this);
    if (more.listener == null) {
      const host = audioHost();
      const id = host.create(self.id, "listener", "{}");
      const params = new Map<string, AudioParam>();
      const ids = [id];
      for (const spec of LISTENER_PARAMS) {
        const param = host.call(id, `param:${spec.name}`, []);
        ids.push(param);
        params.set(spec.name, createParam(param, this, spec));
      }
      more.listener = new AudioListener(TOKEN, params);
      released.register(more.listener, ids);
    }
    return more.listener;
  }

  get state(): string {
    return slot(this).state;
  }

  get renderQuantumSize(): number {
    slot(this);
    return 128;
  }

  createAnalyser(): AnalyserNode {
    return new AnalyserNode(this);
  }

  createBiquadFilter(): BiquadFilterNode {
    return new BiquadFilterNode(this);
  }

  createBuffer(
    numberOfChannels: unknown,
    length: unknown,
    sampleRate: unknown,
  ): AudioBuffer {
    slot(this);
    const where = executing("createBuffer", "BaseAudioContext");
    atLeast(arguments.length, 3, "BaseAudioContext", "createBuffer");
    const channels = unsignedLong(numberOfChannels);
    const frames = unsignedLong(length);
    const rate = float(sampleRate, where);
    checkedBuffer(channels, frames, rate, where);
    return new AudioBuffer({
      numberOfChannels: channels,
      length: frames,
      sampleRate: rate,
    });
  }

  createBufferSource(): AudioBufferSourceNode {
    return new AudioBufferSourceNode(this);
  }

  createChannelMerger(numberOfInputs: unknown = 6): ChannelMergerNode {
    const inputs = unsignedLong(numberOfInputs);
    checkPorts(
      inputs,
      "inputs",
      executing("createChannelMerger", "BaseAudioContext"),
    );
    return new ChannelMergerNode(this, { numberOfInputs: inputs });
  }

  createChannelSplitter(numberOfOutputs: unknown = 6): ChannelSplitterNode {
    const outputs = unsignedLong(numberOfOutputs);
    checkPorts(
      outputs,
      "outputs",
      executing("createChannelSplitter", "BaseAudioContext"),
    );
    return new ChannelSplitterNode(this, { numberOfOutputs: outputs });
  }

  createConstantSource(): ConstantSourceNode {
    return new ConstantSourceNode(this);
  }

  createConvolver(): ConvolverNode {
    return new ConvolverNode(this);
  }

  createDelay(maxDelayTime: unknown = 1): DelayNode {
    const where = executing("createDelay", "BaseAudioContext");
    const time = double(maxDelayTime, where);
    checkDelay(time, where);
    return new DelayNode(this, { maxDelayTime: time });
  }

  createDynamicsCompressor(): DynamicsCompressorNode {
    return new DynamicsCompressorNode(this);
  }

  createGain(): GainNode {
    return new GainNode(this);
  }

  createScriptProcessor(
    bufferSize: unknown = 0,
    numberOfInputChannels: unknown = 2,
    numberOfOutputChannels: unknown = 2,
  ): ScriptProcessorNode {
    const self = slot(this);
    const size = unsignedLong(bufferSize);
    const inputs = unsignedLong(numberOfInputChannels);
    const outputs = unsignedLong(numberOfOutputChannels);
    checkScript(
      size,
      inputs,
      outputs,
      executing("createScriptProcessor", "BaseAudioContext"),
    );
    return new ScriptProcessorNode(TOKEN, {
      context: this,
      size: size === 0 ? chooseBufferSize(this, self.isOffline) : size,
      inputs,
      outputs,
    });
  }

  createIIRFilter(feedforward: unknown, feedback: unknown): IIRFilterNode {
    slot(this);
    const where = executing("createIIRFilter", "BaseAudioContext");
    atLeast(arguments.length, 2, "BaseAudioContext", "createIIRFilter");
    const forward = sequence(feedforward, where, (item) => double(item, where));
    const back = sequence(feedback, where, (item) => double(item, where));
    checkIIR(forward, back, where);
    return new IIRFilterNode(this, { feedforward: forward, feedback: back });
  }

  createOscillator(): OscillatorNode {
    return new OscillatorNode(this);
  }

  createPanner(): PannerNode {
    return new PannerNode(this);
  }

  createPeriodicWave(
    real: unknown,
    imag: unknown,
    constraints?: unknown,
  ): PeriodicWave {
    slot(this);
    const where = executing("createPeriodicWave", "BaseAudioContext");
    atLeast(arguments.length, 2, "BaseAudioContext", "createPeriodicWave");
    const reals = sequence(real, where, (item) => float(item, where));
    const imags = sequence(imag, where, (item) => float(item, where));
    const options = dictionary(constraints, where, "PeriodicWaveConstraints");
    if (reals.length !== imags.length)
      throw indexSize(
        `${where}length of real array (${reals.length}) and length of imaginary array (${imags.length}) must match.`,
      );
    if (reals.length < 2)
      throw indexSize(
        `${where}The length of the real array provided (${reals.length}) is less than the minimum bound (2).`,
      );
    return new PeriodicWave(this, {
      real: reals,
      imag: imags,
      disableNormalization: options.disableNormalization,
    });
  }

  createStereoPanner(): StereoPannerNode {
    return new StereoPannerNode(this);
  }

  createWaveShaper(): WaveShaperNode {
    return new WaveShaperNode(this);
  }

  async decodeAudioData(
    audioData: unknown,
    successCallback?: unknown,
    errorCallback?: unknown,
  ): Promise<AudioBuffer> {
    const self = slot(this);
    const more = extra(this);
    atLeast(arguments.length, 1, "BaseAudioContext", "decodeAudioData");
    const where = executing("decodeAudioData", "BaseAudioContext");
    if (!(audioData instanceof ArrayBuffer))
      throw notType(where, 1, "ArrayBuffer");
    for (const [index, callback] of [successCallback, errorCallback].entries())
      if (callback != null && typeof callback !== "function")
        throw new TypeError(
          `${where}The callback provided as parameter ${index + 2} is not a function.`,
        );
    if (isDetached(audioData))
      throw new DOMException(
        `${where}Cannot decode detached ArrayBuffer`,
        "DataCloneError",
      );
    const bytes = take(audioData);
    more.next += 1;
    const id = more.next;
    return new Promise<AudioBuffer>((resolve, reject) => {
      more.decodes.set(id, {
        resolve,
        reject,
        success: successCallback,
        failure: errorCallback,
      });
      audioHost().decode(self.id, id, bytes);
    });
  }
}
withEventHandlers(BaseAudioContext, ["statechange"]);
idl(BaseAudioContext);

type Waiting = { resolve: () => void; reject: (error: unknown) => void };
type Autoplay = {
  isBlocked: boolean;
  isSuspendedByUser: boolean;
  waiting: Array<Waiting>;
};

const BLOCKED =
  "The AudioContext was not allowed to start. It must be resumed (or created) after a user gesture on the page. https://developer.chrome.com/blog/autoplay/#web_audio";
const autoplays = new WeakMap<object, Autoplay>();

function autoplayOf(context: unknown): Autoplay {
  const found = autoplays.get(context as object);
  if (found == null) throw illegal();
  return found;
}

async function startRendering(context: AudioContext): Promise<void> {
  await request(context, "resume");
  if (slot(context).state === "closed") return;
  setState(context, "running");
  for (const { resolve } of autoplayOf(context).waiting.splice(0)) resolve();
}

function latencyHint(value: unknown, where: string): number | string {
  if (value === undefined) return "interactive";
  const at = reading(where, "latencyHint", "AudioContextOptions");
  if (typeof value === "number") return double(value, at);
  return enumValue(value, LATENCY, "AudioContextLatencyCategory", at);
}

const SINK_TYPES = ["none"] as const;
const STATS = [
  "underrunDuration",
  "underrunEvents",
  "totalDuration",
  "averageLatency",
  "minimumLatency",
  "maximumLatency",
] as const;
const sinkTypes = new WeakMap<object, (typeof SINK_TYPES)[number]>();
const sinks = new WeakMap<object, string | AudioSinkInfo>();
const statsContexts = new WeakMap<object, number>();
const playbackStats = new WeakMap<object, AudioPlaybackStats>();

export class AudioSinkInfo {
  constructor(token?: symbol, type?: (typeof SINK_TYPES)[number]) {
    if (token !== TOKEN || type == null)
      throw new TypeError("Illegal constructor");
    sinkTypes.set(this, type);
  }

  get type(): string {
    const found = sinkTypes.get(this);
    if (found == null) throw illegal();
    return found;
  }
}
idl(AudioSinkInfo);

function stat(stats: object, index: number): number {
  const id = statsContexts.get(stats);
  if (id == null) throw illegal();
  return audioHost().call(id, "stats", [index]);
}

export class AudioPlaybackStats {
  constructor(token?: symbol, id?: number) {
    if (token !== TOKEN || id == null)
      throw new TypeError("Illegal constructor");
    statsContexts.set(this, id);
  }

  get underrunDuration(): number {
    return stat(this, 0);
  }

  get underrunEvents(): number {
    return stat(this, 1);
  }

  get totalDuration(): number {
    return stat(this, 2);
  }

  get averageLatency(): number {
    return stat(this, 3);
  }

  get minimumLatency(): number {
    return stat(this, 4);
  }

  get maximumLatency(): number {
    return stat(this, 5);
  }

  resetLatency(): undefined {
    stat(this, STATS.length);
  }

  toJSON(): Record<string, number> {
    const result: Record<string, number> = {};
    for (const [index, name] of STATS.entries())
      result[name] = stat(this, index);
    return result;
  }
}
idl(AudioPlaybackStats);

export class AudioContext extends BaseAudioContext {
  constructor(contextOptions?: unknown) {
    const where = constructing("AudioContext");
    const options = dictionary(contextOptions, where, "AudioContextOptions");
    const hint = latencyHint(options.latencyHint, where);
    const sampleRate =
      options.sampleRate === undefined
        ? undefined
        : float(
            options.sampleRate,
            reading(where, "sampleRate", "AudioContextOptions"),
          );
    if (sampleRate != null) checkRate(sampleRate, where);
    const owner: Owner = { context: null };
    const isAllowed = isAutoplayAllowed();
    const id = audioHost().context(
      JSON.stringify({ latencyHint: hint, sampleRate, suspended: !isAllowed }),
      events(owner),
    );
    super(TOKEN, id, false, 2);
    owner.context = this;
    const autoplay: Autoplay = {
      isBlocked: !isAllowed,
      isSuspendedByUser: false,
      waiting: [],
    };
    autoplays.set(this, autoplay);
    slot(this).onSourceStart = () => {
      if (!autoplay.isBlocked) return;
      if (!isAutoplayAllowed()) {
        console.warn(BLOCKED);
        return;
      }
      if (autoplay.isSuspendedByUser || slot(this).state !== "suspended")
        return;
      autoplay.isBlocked = false;
      void startRendering(this);
    };
    if (isAllowed) setState(this, "running");
  }

  get baseLatency(): number {
    return audioHost().call(slot(this).id, "baseLatency", []);
  }

  get outputLatency(): number {
    return audioHost().call(slot(this).id, "outputLatency", []);
  }

  get sinkId(): string | AudioSinkInfo {
    slot(this);
    return sinks.get(this) ?? "";
  }

  get playbackStats(): AudioPlaybackStats {
    const self = slot(this);
    let found = playbackStats.get(this);
    if (found == null) {
      found = new AudioPlaybackStats(TOKEN, self.id);
      playbackStats.set(this, found);
    }
    return found;
  }

  async setSinkId(sinkId: unknown): Promise<undefined> {
    atLeast(arguments.length, 1, "AudioContext", "setSinkId");
    const where = executing("setSinkId", "AudioContext");
    let next: string | AudioSinkInfo = "";
    if (
      sinkId == null ||
      typeof sinkId === "object" ||
      typeof sinkId === "function"
    ) {
      const name = "AudioSinkOptions";
      const options = dictionary(sinkId, where, name);
      const type = required(options, "type", where, name);
      next = new AudioSinkInfo(
        TOKEN,
        enumValue(
          type,
          SINK_TYPES,
          "AudioSinkType",
          reading(where, "type", name),
        ),
      );
    } else if (String(sinkId) !== "") {
      throw new DOMException(
        `AudioContext.setSinkId(): failed: the device ${String(sinkId)} is not found.`,
        "NotFoundError",
      );
    }
    if (slot(this).state === "closed")
      throw invalidState("Cannot proceed setSinkId on a closed AudioContext.");
    await request(this, "setSinkId", [typeof next === "string" ? 0 : 1]);
    sinks.set(this, next);
    fire(this, new Event("sinkchange"));
    return undefined;
  }

  createMediaStreamDestination(): MediaStreamAudioDestinationNode {
    return new MediaStreamAudioDestinationNode(this);
  }

  createMediaElementSource(mediaElement: unknown): MediaElementAudioSourceNode {
    if (arguments.length === 0)
      throw missingArguments("AudioContext", 1, 0, "createMediaElementSource");
    if (!mediaTaps.isMedia(mediaElement))
      throw new TypeError(
        "Failed to execute 'createMediaElementSource' on 'AudioContext': parameter 1 is not of type 'HTMLMediaElement'.",
      );
    checkElement(
      mediaElement,
      "Failed to execute 'createMediaElementSource' on 'AudioContext': ",
    );
    return new MediaElementAudioSourceNode(this, { mediaElement });
  }

  createMediaStreamSource(mediaStream: unknown): MediaStreamAudioSourceNode {
    if (arguments.length === 0)
      throw missingArguments("AudioContext", 1, 0, "createMediaStreamSource");
    if (!(mediaStream instanceof MediaStream))
      throw new TypeError(
        "Failed to execute 'createMediaStreamSource' on 'AudioContext': parameter 1 is not of type 'MediaStream'.",
      );
    return new MediaStreamAudioSourceNode(this, { mediaStream });
  }

  getOutputTimestamp(): { contextTime: number; performanceTime: number } {
    const self = slot(this);
    if (self.state !== "running") return { contextTime: 0, performanceTime: 0 };
    const contextTime = audioHost().call(self.id, "currentTime", []);
    return { contextTime, performanceTime: performance.now() };
  }

  async resume(): Promise<undefined> {
    const self = slot(this);
    if (self.state === "closed")
      throw invalidState(
        `${executing("resume", "AudioContext")}Cannot resume a closed AudioContext.`,
      );
    const autoplay = autoplayOf(this);
    autoplay.isSuspendedByUser = false;
    if (autoplay.isBlocked && !isAutoplayAllowed()) {
      console.warn(BLOCKED);
      await new Promise<void>((resolve, reject) => {
        autoplay.waiting.push({ resolve, reject });
      });
      return undefined;
    }
    autoplay.isBlocked = false;
    await startRendering(this);
    return undefined;
  }

  async suspend(): Promise<undefined> {
    const self = slot(this);
    if (self.state === "closed")
      throw invalidState(
        `${executing("suspend", "AudioContext")}Cannot suspend a closed AudioContext.`,
      );
    autoplayOf(this).isSuspendedByUser = true;
    await request(this, "suspend");
    if (slot(this).state !== "closed") setState(this, "suspended");
    return undefined;
  }

  async close(): Promise<undefined> {
    const self = slot(this);
    if (self.state === "closed")
      throw invalidState(
        `${executing("close", "AudioContext")}Cannot close a closed AudioContext.`,
      );
    await request(this, "close");
    setState(this, "closed");
    self.keep.clear();
    for (const { reject } of autoplayOf(this).waiting.splice(0))
      reject(invalidState("Audio context is going away"));
    return undefined;
  }
}
withEventHandlers(AudioContext, ["error", "sinkchange"]);
idl(AudioContext);

export class OfflineAudioCompletionEvent extends Event {
  constructor(type: unknown, eventInitDict: unknown) {
    const where = constructing("OfflineAudioCompletionEvent");
    atLeast(arguments.length, 2, "OfflineAudioCompletionEvent");
    const name = "OfflineAudioCompletionEventInit";
    const init = dictionary(eventInitDict, where, name);
    const buffer = required(init, "renderedBuffer", where, name);
    if (!isAudioBuffer(buffer))
      throw new TypeError(
        `${reading(where, "renderedBuffer", name)}The provided value is not of type 'AudioBuffer'.`,
      );
    super(String(type), init);
    renderedBuffers.set(this, buffer);
  }

  get renderedBuffer(): AudioBuffer {
    const found = renderedBuffers.get(this);
    if (found == null) throw illegal();
    return found;
  }
}
idl(OfflineAudioCompletionEvent);

function offlineArguments(args: Array<unknown>): [number, number, number] {
  const where = constructing("OfflineAudioContext");
  const [first] = args;
  if (first != null && typeof first === "object" && args.length === 1) {
    const options = first as Record<string, unknown>;
    const name = "OfflineAudioContextOptions";
    const length = unsignedLong(required(options, "length", where, name));
    const channels =
      options.numberOfChannels === undefined
        ? 1
        : unsignedLong(options.numberOfChannels);
    const rate = float(
      required(options, "sampleRate", where, name),
      reading(where, "sampleRate", name),
    );
    return [channels, length, rate];
  }
  atLeast(args.length, 1, "OfflineAudioContext");
  if (args.length < 3)
    throw new TypeError(`${where}Overload resolution failed.`);
  return [unsignedLong(args[0]), unsignedLong(args[1]), float(args[2], where)];
}

export class OfflineAudioContext extends BaseAudioContext {
  constructor(...args: Array<unknown>) {
    const where = constructing("OfflineAudioContext");
    const [channels, frames, rate] = offlineArguments(args);
    checkChannels(channels, where);
    checkFrames(frames, where);
    checkRate(rate, where, "sampleRate");
    const owner: Owner = { context: null };
    const id = audioHost().offline(channels, frames, rate, events(owner));
    super(TOKEN, id, true, channels, frames);
    owner.context = this;
    released.register(this, [id]);
  }

  get length(): number {
    return extra(this).length;
  }

  async startRendering(): Promise<AudioBuffer> {
    const self = slot(this);
    const more = extra(this);
    const where = executing("startRendering", "OfflineAudioContext");
    if (more.isRendering)
      throw invalidState(
        `${where}cannot call startRendering on an OfflineAudioContext that has already rendered all frames.`,
      );
    if (self.state === "closed")
      throw invalidState(
        `${where}cannot call startRendering on an OfflineAudioContext in a stopped state.`,
      );
    more.isRendering = true;
    const rendered = new Promise<AudioBuffer>((resolve, reject) => {
      more.abort = reject;
      more.rendered = (buffer) => {
        setTimeout(() => {
          setState(this, "closed");
          fire(
            this,
            new OfflineAudioCompletionEvent("complete", {
              renderedBuffer: buffer,
            }),
          );
          resolve(buffer);
        }, 0);
      };
    });
    setState(this, "running");
    audioHost().call(self.id, "startRendering", []);
    return rendered;
  }

  async close(): Promise<undefined> {
    if (slot(this).state === "closed")
      throw invalidState(
        `${executing("close", "OfflineAudioContext")}cannot close a closed offline context`,
      );
    const more = extra(this);
    more.rendered = null;
    more.abort?.(new DOMException("Audio context is going away", "AbortError"));
    more.abort = null;
    setState(this, "closed");
    return undefined;
  }

  async resume(): Promise<undefined> {
    const self = slot(this);
    const more = extra(this);
    const where = executing("resume", "OfflineAudioContext");
    if (self.state === "closed")
      throw invalidState(`${where}cannot resume a closed offline context`);
    if (!more.isRendering)
      throw invalidState(
        `${where}cannot resume an offline context that has not started`,
      );
    if (self.state === "running") return undefined;
    setState(this, "running");
    await request(this, "resume");
    return undefined;
  }

  async suspend(suspendTime: unknown): Promise<undefined> {
    const self = slot(this);
    const more = extra(this);
    atLeast(arguments.length, 1, "OfflineAudioContext", "suspend");
    const where = executing("suspend", "OfflineAudioContext");
    const time = double(suspendTime, where);
    if (time < 0)
      throw invalidState(
        `${where}negative suspend time (${time}) is not allowed`,
      );
    const frame = Math.ceil((time * self.sampleRate) / 128) * 128;
    if (frame >= more.length)
      throw invalidState(
        `${where}cannot schedule a suspend at ${time} seconds because it is greater than or equal to the total render duration of ${more.length} frames (${Math.fround(more.length / self.sampleRate)} seconds)`,
      );
    const current = Math.round(this.currentTime * self.sampleRate);
    const isCurrent = more.isRendering && frame > 0 && frame === current;
    if (isCurrent || frame < current)
      throw invalidState(
        `${where}suspend(${time}) failed to suspend at frame ${frame} because it is earlier than the current frame of ${current}`,
      );
    if (more.suspends.has(frame))
      throw invalidState(
        `${where}cannot schedule more than one suspend at frame ${frame} (${time} seconds)`,
      );
    more.suspends.add(frame);
    await request(this, "suspend", [frame / self.sampleRate]);
    more.suspends.delete(frame);
    setState(this, "suspended");
    return undefined;
  }
}
withEventHandlers(OfflineAudioContext, ["complete"]);
idl(OfflineAudioContext);
