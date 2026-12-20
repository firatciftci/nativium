import {
  document,
  elementById,
  flush,
  nativeHost,
  setAnimator,
  slots,
  SNDocument,
  SNElement,
} from "#renderer";
import {
  dispatch,
  DOMException,
  Event,
  EventTarget,
  family,
  missingArguments,
  readOn,
  trust,
  withEventHandlers,
} from "#web/events";
import { idl, slotted } from "#web/idl";
import { clockBase, rawTime } from "#web/performance";
import { pumpTiming, setTimingCore } from "#web/rendering";
import { registerProperty } from "./css-rules.ts";
import { highlightRegistry } from "./highlight.ts";
import {
  cssNamespace,
  CSSNumericValue,
  CSSStyleValue,
  CSSUnitValue,
  percent,
} from "./typed-om.ts";

type Wire = number | string | null;
type WireTiming = {
  delay: Wire;
  endDelay: Wire;
  fill: FillMode;
  iterationStart: Wire;
  iterations: Wire;
  duration: Wire;
  direction: PlaybackDirection;
  easing: string;
};
type State = {
  id: number;
  kind: "script" | "css-animation" | "css-transition";
  name: string;
  target: number | null;
  pseudo?: string;
  playState: AnimationPlayState;
  pending: boolean;
  currentTime: Wire;
  startTime: Wire;
  playbackRate: Wire;
  replaceState: AnimationReplaceState;
  timing: WireTiming;
  composite: CompositeOperation;
  timeline: "document" | "scroll";
  range: [number, number] | null;
  computed: {
    duration: Wire;
    activeDuration: Wire;
    endTime: Wire;
    localTime: Wire;
    progress: Wire;
    currentIteration: Wire;
  };
};
type WireEvent = {
  id: number;
  type: string;
  target: number | null;
  name: string;
  elapsedTime: number;
  currentTime: Wire;
  timelineTime: number;
};
type WireFrame = {
  offset: number | null;
  easing: string;
  composite: string;
  values: Record<string, string>;
};
type FillMode = "none" | "forwards" | "backwards" | "both" | "auto";
type PlaybackDirection =
  | "normal"
  | "reverse"
  | "alternate"
  | "alternate-reverse";
type AnimationPlayState = "idle" | "running" | "paused" | "finished";
type AnimationReplaceState = "active" | "removed" | "persisted";
type Timing = {
  delay: number;
  endDelay: number;
  fill: FillMode;
  iterationStart: number;
  iterations: number;
  duration: number | "auto";
  direction: PlaybackDirection;
  easing: string;
};
type Numberish = number | CSSUnitValue;
type ComputedTiming = Omit<Timing, "duration"> & {
  duration: Numberish;
  activeDuration: Numberish;
  endTime: Numberish;
  localTime: Numberish | null;
  progress: number | null;
  currentIteration: number | null;
};
type TimelineWire =
  | { type: "scroll"; source: number | null; axis: ScrollAxis }
  | { type: "view"; subject: number; axis: ScrollAxis; inset: string };
type ScrollAxis = "block" | "inline" | "x" | "y";
type Keyframe = Record<string, unknown>;
type Handler = ((event: Event) => void) | null;

const TIMING_KEYS = [
  "delay",
  "endDelay",
  "fill",
  "iterationStart",
  "iterations",
  "duration",
  "direction",
  "easing",
] as const;

function decode(value: Wire): number | null {
  if (value == null) return null;
  if (typeof value === "number") return value;
  if (value === "Infinity") return Infinity;
  if (value === "-Infinity") return -Infinity;
  return Number(value);
}

function encode(value: unknown): unknown {
  if (typeof value !== "number") return value;
  if (value === Infinity) return "Infinity";
  if (value === -Infinity) return "-Infinity";
  return value;
}

function isFailure(value: unknown): value is { error: string } {
  return (
    typeof value === "object" &&
    value != null &&
    "error" in value &&
    typeof value.error === "string"
  );
}

function fail(error: string, context: string): never {
  const split = error.indexOf(": ");
  const name = error.slice(0, split);
  const message = `${context}${error.slice(split + 2)}`;
  if (name === "TypeError") throw new TypeError(message);
  throw new DOMException(message, name);
}

function executing(method: string, owner: string): string {
  return `Failed to execute '${method}' on '${owner}': `;
}

function setting(property: string): string {
  return `Failed to set the '${property}' property on 'Animation': `;
}

function finiteOf(value: unknown, context: string): number {
  const number = Number(value);
  if (!Number.isFinite(number))
    throw new TypeError(`${context}The provided double value is non-finite.`);
  return number;
}

const creating = { context: "Failed to construct 'KeyframeEffect': " };

const pump = { isQueued: false };

function call(body: Record<string, unknown>, context = ""): unknown {
  const host = nativeHost();
  if (host?.animations == null)
    throw new DOMException(
      "This host cannot run animations.",
      "NotSupportedError",
    );
  flush();
  const result = JSON.parse(host.animations(JSON.stringify(body))) as unknown;
  if (!pump.isQueued && body.op !== "events") {
    pump.isQueued = true;
    queueMicrotask(pumpEvents);
  }
  if (isFailure(result)) fail(result.error, context);
  return result;
}

function stateOf(id: number): State | null {
  return call({ op: "state", id }) as State | null;
}

function scale(state: State): number {
  return (state.range?.[1] ?? 100) / 100;
}

function timeOf(state: State, value: Wire): Numberish | null {
  const time = decode(value);
  if (time == null || state.timeline === "document") return time;
  return percent(time * scale(state));
}

function kebab(name: string): string {
  if (name === "cssFloat") return "float";
  if (name === "cssOffset") return "offset";
  if (name.startsWith("--")) return name;
  return name.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

function camel(name: string): string {
  if (name === "float") return "cssFloat";
  if (name === "offset") return "cssOffset";
  if (name.startsWith("--")) return name;
  return name.replaceAll(/-([a-z])/g, (_, letter: string) =>
    letter.toUpperCase(),
  );
}

const RESERVED = new Set(["offset", "easing", "composite"]);

const FRAME_COMPOSITES = new Set(["replace", "add", "accumulate", "auto"]);

function offsetOf(value: unknown, context: string): number | null {
  if (value == null) return null;
  if (typeof value !== "number")
    throw new TypeError(
      `${context}timeline offset must be of the form [timeline-range-name] <percentage>`,
    );
  return value;
}

function frameCompositeOf(
  value: unknown,
  owner: string,
  context: string,
): string {
  if (value == null) return "auto";
  const text = String(value);
  if (FRAME_COMPOSITES.has(text)) return text;
  throw new TypeError(
    `${context}Failed to read the 'composite' property from '${owner}': The provided value '${text}' is not a valid enum value of type CompositeOperationOrAuto.`,
  );
}

function frameOf(keyframe: Keyframe, context: string): WireFrame {
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(keyframe)) {
    if (value == null || RESERVED.has(key)) continue;
    values[kebab(key)] = String(value);
  }
  const { offset, easing, composite } = keyframe;
  return {
    offset: offsetOf(offset, context),
    easing: easing == null ? "linear" : String(easing),
    composite: frameCompositeOf(composite, "BaseKeyframe", context),
    values,
  };
}

function listOf(value: unknown): Array<unknown> {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function spacedOffset(index: number, count: number): number {
  return count === 1 ? 1 : index / (count - 1);
}

function indexedFrames(keyframes: Keyframe, context: string): Array<WireFrame> {
  const composites = listOf(keyframes.composite).map((value) =>
    frameCompositeOf(value, "BasePropertyIndexedKeyframe", context),
  );
  const byOffset = new Map<number, WireFrame>();
  for (const [key, raw] of Object.entries(keyframes)) {
    if (raw == null || RESERVED.has(key)) continue;
    const values = listOf(raw);
    for (const [index, value] of values.entries()) {
      const at = spacedOffset(index, values.length);
      const frame = byOffset.get(at) ?? frameOf({}, context);
      frame.values[kebab(key)] = String(value);
      byOffset.set(at, frame);
    }
  }
  const offsets = listOf(keyframes.offset).map((value) =>
    offsetOf(value, context),
  );
  const easings = listOf(keyframes.easing);
  const ordered = [...byOffset].toSorted(([a], [b]) => a - b);
  for (const [index, [at, frame]] of ordered.entries()) {
    const easing = easings[index % Math.max(1, easings.length)];
    const composite = composites[index % Math.max(1, composites.length)];
    frame.offset = offsets[index] ?? at;
    if (easing != null) frame.easing = String(easing);
    if (composite != null) frame.composite = composite;
  }
  return ordered.map(([, frame]) => frame);
}

function framesOf(keyframes: unknown, context: string): Array<WireFrame> {
  if (keyframes == null) return [];
  if (typeof keyframes !== "object")
    throw new TypeError(`${context}parameter 1 is not of type 'object'.`);
  if (!Array.isArray(keyframes))
    return indexedFrames(keyframes as Keyframe, context);
  const out: Array<WireFrame> = [];
  for (const keyframe of keyframes as Array<unknown>) {
    if (keyframe != null && typeof keyframe !== "object")
      throw new TypeError(
        `${context}Keyframes must be objects, or null or undefined`,
      );
    out.push(frameOf((keyframe ?? {}) as Keyframe, context));
  }
  return out;
}

const COMPOSITES: Array<CompositeOperation> = ["replace", "add", "accumulate"];

function compositeOf(value: unknown): CompositeOperation | null {
  return COMPOSITES.find((composite) => composite === String(value)) ?? null;
}

const NUMERIC_TIMING = new Set([
  "delay",
  "endDelay",
  "iterationStart",
  "iterations",
]);

function timingOf(options: unknown): Partial<Record<string, unknown>> {
  if (typeof options === "number") return { duration: encode(options) };
  if (typeof options !== "object" || options == null) return {};
  const out: Partial<Record<string, unknown>> = {};
  for (const key of TIMING_KEYS) {
    const value: unknown = Reflect.get(options, key);
    if (value === undefined) continue;
    const isNumeric =
      NUMERIC_TIMING.has(key) ||
      (key === "duration" && typeof value !== "string");
    out[key] = isNumeric ? encode(Number(value)) : String(value);
  }
  return out;
}

function validate(
  frames: Array<WireFrame>,
  timing: Partial<Record<string, unknown>>,
  context: string,
): void {
  call({ op: "validate", frames, timing }, context);
}

function timingFrom(wire: WireTiming): Timing {
  const duration =
    wire.duration === "auto" ? "auto" : (decode(wire.duration) ?? 0);
  return {
    delay: decode(wire.delay) ?? 0,
    endDelay: decode(wire.endDelay) ?? 0,
    fill: wire.fill,
    iterationStart: decode(wire.iterationStart) ?? 0,
    iterations: decode(wire.iterations) ?? 1,
    duration,
    direction: wire.direction,
    easing: wire.easing,
  };
}

const DEFAULT_TIMING: Timing = {
  delay: 0,
  endDelay: 0,
  fill: "auto",
  iterationStart: 0,
  iterations: 1,
  duration: "auto",
  direction: "normal",
  easing: "linear",
};

function ignore(): void {}

class Deferred<T> {
  private resolver: (value: T) => void = ignore;
  private rejecter: (reason: unknown) => void = ignore;
  readonly promise: Promise<T>;
  isSettled = false;

  constructor() {
    this.promise = new Promise<T>((resolve, reject) => {
      this.resolver = resolve;
      this.rejecter = reject;
    });
    void Promise.allSettled([this.promise]);
  }

  resolve(value: T): void {
    if (this.isSettled) return;
    this.isSettled = true;
    this.resolver(value);
  }

  reject(reason: unknown): void {
    if (this.isSettled) return;
    this.isSettled = true;
    this.rejecter(reason);
  }
}

const wrappers = new Map<number, WeakRef<SNAnimation> | SNAnimation>();

function remember(animation: SNAnimation, id: number): void {
  wrappers.set(
    id,
    typeof WeakRef === "function" ? new WeakRef(animation) : animation,
  );
}

function wrapperOf(id: number): SNAnimation | undefined {
  const entry = wrappers.get(id);
  const found = entry instanceof SNAnimation ? entry : entry?.deref();
  if (entry != null && found == null) wrappers.delete(id);
  return found;
}

class AnimationTimeline {
  get currentTime(): Numberish | null {
    const result = call({ op: "time", raw: rawTime() }) as { now: number };
    return result.now;
  }

  get duration(): Numberish | null {
    return null;
  }
}

class DocumentTimeline extends AnimationTimeline {}

const documentTimeline = new DocumentTimeline();

const AXES: Array<ScrollAxis> = ["block", "inline", "x", "y"];
const LENGTH = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?(?:%|[a-z]+)$/i;

function axisOf(value: unknown, name: string): ScrollAxis {
  if (value === undefined) return "block";
  const found = AXES.find((axis) => axis === String(value));
  if (found != null) return found;
  throw new TypeError(
    `Failed to construct '${name}': Failed to read the 'axis' property from '${name}Options': The provided value '${String(value)}' is not a valid enum value of type ScrollAxis.`,
  );
}

function isInsetPart(part: unknown): boolean {
  if (part instanceof CSSUnitValue) return part.unit !== "number";
  return (
    part === "auto" ||
    (typeof part === "string" && (part === "0" || LENGTH.test(part)))
  );
}

function insetOf(value: unknown): string {
  if (value === undefined) return "auto";
  const parts: Array<unknown> = Array.isArray(value)
    ? value
    : String(value).trim().split(/\s+/);
  if (
    parts.length === 0 ||
    parts.length > 2 ||
    parts.some((part) => !isInsetPart(part))
  )
    throw new TypeError("Failed to construct 'ViewTimeline': Invalid inset");
  return parts.map(String).join(" ");
}

function option(options: unknown, key: string): unknown {
  return typeof options === "object" && options != null
    ? (Reflect.get(options, key) as unknown)
    : undefined;
}

type TimelineSlot = {
  source: SNElement | null;
  axis: ScrollAxis;
  view: { subject: SNElement; inset: string } | null;
};

const timelines = slotted<TimelineSlot>();

function timelineWire(timeline: object): TimelineWire {
  const { source, axis, view } = timelines.slot(timeline);
  return view == null
    ? { type: "scroll", source: slots(source)?.nodeId ?? null, axis }
    : {
        type: "view",
        subject: slots(view.subject).nodeId,
        axis,
        inset: view.inset,
      };
}

function query(timeline: object): {
  time: number | null;
  source?: number | null;
  start?: number;
  end?: number;
} {
  return call({ op: "timeline", ...timelineWire(timeline) }) as {
    time: number | null;
  };
}

class ScrollTimeline extends AnimationTimeline {
  constructor(options: unknown = {}) {
    super();
    const source = option(options, "source");
    timelines.slots.set(this, {
      source:
        source === undefined
          ? document.scrollingElement
          : (source as SNElement | null),
      axis: axisOf(option(options, "axis"), "ScrollTimeline"),
      view: null,
    });
  }

  get source(): SNElement | null {
    return timelines.slot(this).source;
  }

  get axis(): ScrollAxis {
    return timelines.slot(this).axis;
  }

  override get currentTime(): CSSUnitValue | null {
    const { time } = query(this);
    return time == null ? null : percent(time);
  }

  override get duration(): CSSUnitValue {
    timelines.slot(this);
    return percent(100);
  }
}

class ViewTimeline extends ScrollTimeline {
  constructor(...args: Array<unknown>) {
    const prefix = "Failed to construct 'ViewTimeline': ";
    if (args.length === 0)
      throw new TypeError(`${prefix}1 argument required, but only 0 present.`);
    const [options] = args;
    super({
      source: null,
      axis: axisOf(option(options, "axis"), "ViewTimeline"),
    });
    const subject = option(options, "subject");
    if (subject === undefined)
      throw new TypeError(`${prefix}Missing subject in ViewTimelineOptions`);
    if (
      typeof subject !== "object" ||
      subject == null ||
      !(subject instanceof SNElement)
    )
      throw new TypeError(
        `${prefix}Failed to read the 'subject' property from 'ViewTimelineOptions': Failed to convert value to 'Element'.`,
      );
    timelines.slot(this).view = {
      subject,
      inset: insetOf(option(options, "inset")),
    };
  }

  get subject(): SNElement | null {
    return timelines.slot(this).view?.subject ?? null;
  }

  override get source(): SNElement | null {
    const { source } = query(this);
    return source == null ? null : (elementById(source) ?? null);
  }

  get startOffset(): CSSUnitValue {
    return new CSSUnitValue(query(this).start ?? 0, "px");
  }

  get endOffset(): CSSUnitValue {
    return new CSSUnitValue(query(this).end ?? 0, "px");
  }
}

function rangeOf(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "string") return value;
  const name = option(value, "rangeName");
  const offset = option(value, "offset");
  return [name ?? "", offset == null ? "" : String(offset)]
    .filter((part) => part !== "")
    .join(" ");
}

type EffectSlot = {
  element: SNElement | null;
  pseudo: string | null;
  frames: Array<WireFrame>;
  timing: Partial<Record<string, unknown>>;
  composite: CompositeOperation;
  owner: SNAnimation | null;
};

const effects = slotted<EffectSlot>();

type AnimationSlot = {
  effect: AnimationEffect | null;
  finished: Deferred<SNAnimation>;
  ready: Deferred<SNAnimation>;
  coreId: number | null;
  id: string;
  timeline: AnimationTimeline | null;
  range: { rangeStart?: string; rangeEnd?: string };
  name: string;
};

const animations = slotted<AnimationSlot>();

function boundId(slot: EffectSlot): number | null {
  return slot.owner == null ? null : animations.slot(slot.owner).coreId;
}

class AnimationEffect {
  getTiming(): Timing {
    const slot = effects.slot(this);
    const id = boundId(slot);
    const state = id == null ? null : stateOf(id);
    if (state == null) {
      const local = { ...DEFAULT_TIMING };
      for (const [key, value] of Object.entries(slot.timing))
        Reflect.set(
          local,
          key,
          typeof value === "string" && !value.endsWith("Infinity")
            ? value
            : decode(value as Wire),
        );
      return local;
    }
    return timingFrom(state.timing);
  }

  getComputedTiming(): ComputedTiming {
    const id = boundId(effects.slot(this));
    const state = id == null ? null : stateOf(id);
    const specified = this.getTiming();
    const timing = {
      ...specified,
      fill: specified.fill === "auto" ? "none" : specified.fill,
    } satisfies Timing;
    if (state == null) {
      const duration =
        typeof timing.duration === "number" ? timing.duration : 0;
      const active = duration === 0 ? 0 : (duration / 1000) * timing.iterations;
      const end = timing.delay / 1000 + active + timing.endDelay / 1000;
      return {
        ...timing,
        duration,
        activeDuration: active * 1000,
        endTime: Math.max(end, 0) * 1000,
        localTime: null,
        progress: null,
        currentIteration: null,
      };
    }
    return {
      ...timing,
      duration: timeOf(state, state.computed.duration) ?? 0,
      activeDuration: timeOf(state, state.computed.activeDuration) ?? 0,
      endTime: timeOf(state, state.computed.endTime) ?? 0,
      localTime: timeOf(state, state.computed.localTime),
      progress: decode(state.computed.progress),
      currentIteration: decode(state.computed.currentIteration),
    };
  }

  updateTiming(timing: Partial<Timing> = {}): void {
    const slot = effects.slot(this);
    const context = executing("updateTiming", "AnimationEffect");
    const next = timingOf(timing);
    const id = boundId(slot);
    if (id == null) {
      validate(slot.frames, { ...slot.timing, ...next }, context);
      Object.assign(slot.timing, next);
      return;
    }
    call({ op: "timing", id, value: next }, context);
  }
}

function effectWire(effect: KeyframeEffect): {
  target: number | null;
  frames: Array<WireFrame>;
  timing: Partial<Record<string, unknown>>;
  composite: CompositeOperation;
} {
  const { element, frames, timing, composite } = effects.slot(effect);
  return { target: slots(element)?.nodeId ?? null, frames, timing, composite };
}

class KeyframeEffect extends AnimationEffect {
  constructor(target: SNElement | null, keyframes: unknown, options?: unknown) {
    super();
    const { context } = creating;
    const slot: EffectSlot = {
      element: target,
      pseudo: null,
      frames: framesOf(keyframes, context),
      timing: timingOf(options),
      composite: "replace",
      owner: null,
    };
    const composite = option(options, "composite");
    if (composite !== undefined) {
      const found = compositeOf(composite);
      if (found == null)
        throw new TypeError(
          `${context}Failed to read the 'composite' property from 'KeyframeEffectOptions': The provided value '${String(composite)}' is not a valid enum value of type CompositeOperation.`,
        );
      slot.composite = found;
    }
    validate(slot.frames, slot.timing, context);
    effects.slots.set(this, slot);
  }

  get target(): SNElement | null {
    return effects.slot(this).element;
  }

  set target(target: SNElement | null) {
    effects.slot(this).element = target;
  }

  get pseudoElement(): string | null {
    return effects.slot(this).pseudo;
  }

  get composite(): CompositeOperation {
    const slot = effects.slot(this);
    const id = boundId(slot);
    return (id == null ? null : stateOf(id)?.composite) ?? slot.composite;
  }

  set composite(composite: CompositeOperation) {
    const slot = effects.slot(this);
    const found = compositeOf(composite);
    if (found == null) return;
    slot.composite = found;
    const id = boundId(slot);
    if (id != null) call({ op: "composite", id, value: found });
  }

  getKeyframes(): Array<Record<string, unknown>> {
    const slot = effects.slot(this);
    const id = boundId(slot);
    const frames =
      id == null
        ? slot.frames.map((frame) => ({
            ...frame,
            computedOffset: frame.offset,
          }))
        : (call({ op: "keyframes", id }) as Array<
            WireFrame & { computedOffset: number }
          >);
    return frames.map((frame) => {
      const out: Record<string, unknown> = {
        offset: frame.offset,
        computedOffset: frame.computedOffset,
        easing: frame.easing,
        composite: frame.composite,
      };
      for (const [name, value] of Object.entries(frame.values))
        out[camel(name)] = value;
      return out;
    });
  }

  setKeyframes(keyframes: unknown): void {
    const slot = effects.slot(this);
    const context = executing("setKeyframes", "KeyframeEffect");
    const frames = framesOf(keyframes, context);
    const id = boundId(slot);
    if (id == null) validate(frames, slot.timing, context);
    else call({ op: "frames", id, value: frames }, context);
    slot.frames = frames;
  }
}

type CompositeOperation = "replace" | "add" | "accumulate";

const playback = family<{
  currentTime: number | null;
  timelineTime: number | null;
}>("timelineTime");

class AnimationPlaybackEvent extends Event {
  constructor(
    type: string,
    init: { currentTime?: number | null; timelineTime?: number | null } = {},
  ) {
    if (arguments.length === 0)
      throw missingArguments("AnimationPlaybackEvent", 1, 0);
    super(type);
    playback.init(this, {
      currentTime: init.currentTime ?? null,
      timelineTime: init.timelineTime ?? null,
    });
  }

  get currentTime(): number | null {
    return playback.of(this).currentTime;
  }

  get timelineTime(): number | null {
    return playback.of(this).timelineTime;
  }
}

type AnimationEventInit = {
  elapsedTime?: number;
  pseudoElement?: string;
  bubbles?: boolean;
  cancelable?: boolean;
};

const animationEvent = family<{
  animationName: string;
  elapsedTime: number;
  pseudoElement: string;
}>("animationName");

class AnimationEvent extends Event {
  constructor(
    type: string,
    init: AnimationEventInit & { animationName?: string } = {},
  ) {
    if (arguments.length === 0) throw missingArguments("AnimationEvent", 1, 0);
    super(type, init);
    animationEvent.init(this, {
      animationName: init.animationName ?? "",
      elapsedTime: init.elapsedTime ?? 0,
      pseudoElement: init.pseudoElement ?? "",
    });
  }

  get animationName(): string {
    return animationEvent.of(this).animationName;
  }

  get elapsedTime(): number {
    return animationEvent.of(this).elapsedTime;
  }

  get pseudoElement(): string {
    return animationEvent.of(this).pseudoElement;
  }

  get pseudoTarget(): null {
    animationEvent.of(this);
    return null;
  }

  get animation(): null {
    animationEvent.of(this);
    return null;
  }
}

const transitionEvent = family<{
  propertyName: string;
  elapsedTime: number;
  pseudoElement: string;
}>("propertyName");

class TransitionEvent extends Event {
  constructor(
    type: string,
    init: AnimationEventInit & { propertyName?: string } = {},
  ) {
    if (arguments.length === 0) throw missingArguments("TransitionEvent", 1, 0);
    super(type, init);
    transitionEvent.init(this, {
      propertyName: init.propertyName ?? "",
      elapsedTime: init.elapsedTime ?? 0,
      pseudoElement: init.pseudoElement ?? "",
    });
  }

  get propertyName(): string {
    return transitionEvent.of(this).propertyName;
  }

  get elapsedTime(): number {
    return transitionEvent.of(this).elapsedTime;
  }

  get pseudoElement(): string {
    return transitionEvent.of(this).pseudoElement;
  }

  get pseudoTarget(): null {
    transitionEvent.of(this);
    return null;
  }

  get animation(): null {
    transitionEvent.of(this);
    return null;
  }
}

function animationState(slot: AnimationSlot): State | null {
  return slot.coreId == null ? null : stateOf(slot.coreId);
}

function animationTimelineWire(slot: AnimationSlot): Record<string, unknown> {
  return slot.timeline instanceof ScrollTimeline
    ? { timeline: timelineWire(slot.timeline), ...slot.range }
    : {};
}

function bind(animation: SNAnimation, id: number): void {
  animations.slot(animation).coreId = id;
  remember(animation, id);
}

function refresh(slot: AnimationSlot, state: State): void {
  if (state.pending && slot.ready.isSettled) slot.ready = new Deferred();
  if (state.playState !== "finished" && slot.finished.isSettled)
    slot.finished = new Deferred();
}

function ensureCore(animation: SNAnimation, context: string): number | null {
  const slot = animations.slot(animation);
  if (slot.coreId != null) return slot.coreId;
  if (!(slot.effect instanceof KeyframeEffect)) return null;
  const state = call(
    {
      op: "animate",
      play: false,
      ...effectWire(slot.effect),
      ...animationTimelineWire(slot),
    },
    context,
  ) as State;
  bind(animation, state.id);
  return state.id;
}

function act(
  animation: SNAnimation,
  op: string,
  context: string,
  value?: unknown,
): void {
  const id = ensureCore(animation, context);
  if (id == null) return;
  const state = call({ op, id, value: encode(value) }, context) as State | null;
  if (state != null) refresh(animations.slot(animation), state);
}

function coreTime(
  slot: AnimationSlot,
  value: Numberish | null,
  name: string,
): number | null {
  if (value == null) return null;
  if (!(value instanceof CSSUnitValue)) finiteOf(value, setting(name));
  const state = animationState(slot);
  const isProgress =
    state?.timeline === "scroll" || slot.timeline instanceof ScrollTimeline;
  if (value instanceof CSSUnitValue) {
    if (!isProgress || value.unit !== "percent")
      throw new TypeError(
        `Failed to set the '${name}' property on 'Animation': Invalid ${name}. CSSNumericValue must be either a number or a time value for time based animations.`,
      );
    return value.value / (state == null ? 1 : scale(state));
  }
  if (isProgress)
    throw new TypeError(
      `Failed to set the '${name}' property on 'Animation': Invalid ${name}. Setting ${name} using absolute time values is not supported for progress based animations.`,
    );
  return value;
}

function abortFinished(animation: SNAnimation): void {
  const slot = animations.slot(animation);
  slot.finished.reject(
    new DOMException("The user aborted a request.", "AbortError"),
  );
  slot.finished = new Deferred();
}

function abortReady(animation: SNAnimation): void {
  const slot = animations.slot(animation);
  slot.ready.reject(
    new DOMException("The user aborted a request.", "AbortError"),
  );
  slot.ready = new Deferred();
  slot.ready.resolve(animation);
}

class SNAnimation extends EventTarget {
  declare onfinish: Handler;
  declare oncancel: Handler;
  declare onremove: Handler;

  constructor(
    effect: AnimationEffect | null = null,
    timeline: AnimationTimeline | null = documentTimeline,
  ) {
    super();
    const ready = new Deferred<SNAnimation>();
    animations.slots.set(this, {
      effect,
      finished: new Deferred(),
      ready,
      coreId: null,
      id: "",
      timeline,
      range: {},
      name: "",
    });
    ready.resolve(this);
    if (effect instanceof KeyframeEffect) effects.slot(effect).owner = this;
  }

  get id(): string {
    return animations.slot(this).id;
  }

  set id(value: unknown) {
    animations.slot(this).id = String(value);
  }

  get effect(): AnimationEffect | null {
    return animations.slot(this).effect;
  }

  set effect(effect: AnimationEffect | null) {
    const slot = animations.slot(this);
    if (effect === slot.effect) return;
    if (effect == null && slot.coreId != null) act(this, "detach", "");
    slot.effect = effect;
  }

  get timeline(): AnimationTimeline | null {
    return animations.slot(this).timeline;
  }

  get playState(): AnimationPlayState {
    return animationState(animations.slot(this))?.playState ?? "idle";
  }

  get pending(): boolean {
    return animationState(animations.slot(this))?.pending ?? false;
  }

  get replaceState(): AnimationReplaceState {
    return animationState(animations.slot(this))?.replaceState ?? "active";
  }

  get currentTime(): Numberish | null {
    const state = animationState(animations.slot(this));
    return state == null ? null : timeOf(state, state.currentTime);
  }

  get overallProgress(): number | null {
    const slot = animations.slot(this);
    const state = animationState(slot);
    if (state == null || slot.effect == null) return null;
    const current = decode(state.currentTime);
    if (current == null) return null;
    const end = decode(state.computed.endTime) ?? 0;
    if (end === 0) return current < 0 ? 0 : 1;
    if (!Number.isFinite(end)) return 0;
    return Math.min(Math.max(current / end, 0), 1);
  }

  set currentTime(value: Numberish | null) {
    act(
      this,
      "currentTime",
      setting("currentTime"),
      coreTime(animations.slot(this), value, "currentTime"),
    );
  }

  get startTime(): Numberish | null {
    const state = animationState(animations.slot(this));
    if (state == null || state.timeline === "document")
      return state == null ? null : decode(state.startTime);
    return state.startTime == null || state.range == null
      ? null
      : percent(state.range[0]);
  }

  set startTime(value: Numberish | null) {
    act(
      this,
      "startTime",
      setting("startTime"),
      coreTime(animations.slot(this), value, "startTime"),
    );
  }

  get playbackRate(): number {
    const state = animationState(animations.slot(this));
    return state == null ? 1 : (decode(state.playbackRate) ?? 1);
  }

  set playbackRate(value: number) {
    const context = setting("playbackRate");
    act(this, "playbackRate", context, finiteOf(value, context));
  }

  get finished(): Promise<SNAnimation> {
    const slot = animations.slot(this);
    const state = animationState(slot);
    if (state != null) refresh(slot, state);
    return slot.finished.promise;
  }

  get ready(): Promise<SNAnimation> {
    const slot = animations.slot(this);
    const state = animationState(slot);
    if (state != null) refresh(slot, state);
    return slot.ready.promise;
  }

  play(): void {
    act(this, "play", executing("play", "Animation"));
  }

  pause(): void {
    act(this, "pause", executing("pause", "Animation"));
  }

  reverse(): void {
    act(this, "reverse", executing("reverse", "Animation"));
  }

  finish(): void {
    act(this, "finish", executing("finish", "Animation"));
  }

  cancel(): void {
    if (animations.slot(this).coreId != null) act(this, "cancel", "");
  }

  persist(): void {
    act(this, "persist", "");
  }

  updatePlaybackRate(rate: number): void {
    const context = executing("updatePlaybackRate", "Animation");
    act(this, "updatePlaybackRate", context, finiteOf(rate, context));
  }

  commitStyles(): void {
    const { effect } = animations.slot(this);
    if (!(effect instanceof KeyframeEffect)) return;
    const target = effect.target;
    const host = nativeHost();
    if (target == null || host?.computed == null) return;
    const names = new Set<string>();
    for (const frame of effect.getKeyframes())
      for (const key of Object.keys(frame))
        if (!["offset", "computedOffset", "easing", "composite"].includes(key))
          names.add(kebab(key));
    for (const name of names) {
      const value = host.computed(slots(target).nodeId, name);
      if (value != null)
        (readOn(target, "style") as CSSStyleDeclaration).setProperty(
          name,
          value,
        );
    }
  }
}

class CSSAnimation extends SNAnimation {
  constructor(effect: AnimationEffect | null, name: string) {
    super(effect);
    animations.slot(this).name = name;
  }

  get animationName(): string {
    return animations.slot(this).name;
  }
}

class CSSTransition extends SNAnimation {
  constructor(effect: AnimationEffect | null, property: string) {
    super(effect);
    animations.slot(this).name = property;
  }

  get transitionProperty(): string {
    return animations.slot(this).name;
  }
}

function wrap(effect: KeyframeEffect, state: State): SNAnimation {
  if (state.kind === "css-animation")
    return new CSSAnimation(effect, state.name);
  if (state.kind === "css-transition")
    return new CSSTransition(effect, state.name);
  return new SNAnimation(effect);
}

function adopt(state: State): SNAnimation {
  const existing = wrapperOf(state.id);
  if (existing != null) return existing;
  const target = state.target == null ? null : elementById(state.target);
  const effect = new KeyframeEffect(target ?? null, null);
  effects.slot(effect).pseudo = state.pseudo ?? null;
  const animation = wrap(effect, state);
  bind(animation, state.id);
  refresh(animations.slot(animation), state);
  if (state.playState === "finished")
    animations.slot(animation).finished.resolve(animation);
  return animation;
}

function deliver(event: WireEvent): void {
  if (
    event.type.startsWith("transition") ||
    event.type.startsWith("animation")
  ) {
    const target = event.target == null ? null : elementById(event.target);
    if (target == null) return;
    const init = {
      bubbles: true,
      elapsedTime: event.elapsedTime,
      pseudoElement: "",
    };
    const dom = event.type.startsWith("transition")
      ? new TransitionEvent(event.type, { ...init, propertyName: event.name })
      : new AnimationEvent(event.type, { ...init, animationName: event.name });
    trust(dom);
    dispatch(target, dom);
    return;
  }
  const animation = wrapperOf(event.id);
  if (animation == null) return;
  const playbackEvent = (): AnimationPlaybackEvent => {
    const out = new AnimationPlaybackEvent(event.type, {
      currentTime: decode(event.currentTime),
      timelineTime: event.timelineTime,
    });
    trust(out);
    return out;
  };
  switch (event.type) {
    case "ready": {
      animations.slot(animation).ready.resolve(animation);
      break;
    }
    case "abort": {
      abortReady(animation);
      break;
    }
    case "finish": {
      animations.slot(animation).finished.resolve(animation);
      dispatch(animation, playbackEvent());
      break;
    }
    case "cancel": {
      abortFinished(animation);
      dispatch(animation, playbackEvent());
      break;
    }
    case "remove": {
      dispatch(animation, playbackEvent());
      break;
    }
    default: {
      break;
    }
  }
}

export function pumpEvents(): void {
  pump.isQueued = false;
  if (nativeHost()?.animations == null) return;
  const events = call({ op: "events" }) as Array<WireEvent>;
  for (const event of events) deliver(event);
  pumpTiming();
}

export function stepAnimations(time: number): void {
  call({ op: "tick", time });
  pumpEvents();
}

export function setTimelineClock(time: number | null, offset = 0): void {
  call({ op: "clock", time, offset: offset - clockBase() });
}

function animate(
  element: SNElement,
  keyframes: unknown,
  options: unknown,
): SNAnimation {
  const context = executing("animate", "Element");
  creating.context = context;
  let effect: KeyframeEffect;
  try {
    effect = new KeyframeEffect(element, keyframes, options);
  } finally {
    creating.context = "Failed to construct 'KeyframeEffect': ";
  }
  const timeline = option(options, "timeline");
  const animation = new SNAnimation(
    effect,
    timeline instanceof AnimationTimeline ? timeline : documentTimeline,
  );
  const slot = animations.slot(animation);
  const id = option(options, "id");
  if (typeof id === "string") slot.id = id;
  const rangeStart = rangeOf(option(options, "rangeStart"));
  const rangeEnd = rangeOf(option(options, "rangeEnd"));
  if (rangeStart != null) slot.range.rangeStart = rangeStart;
  if (rangeEnd != null) slot.range.rangeEnd = rangeEnd;
  const state = call(
    {
      op: "animate",
      play: true,
      ...effectWire(effect),
      ...animationTimelineWire(slot),
    },
    context,
  ) as State;
  bind(animation, state.id);
  refresh(slot, state);
  return animation;
}

function list(scope: SNElement | null, isSubtree: boolean): Array<SNAnimation> {
  if (nativeHost()?.animations == null) return [];
  const states = call({
    op: "list",
    target: slots(scope)?.nodeId ?? null,
    subtree: isSubtree,
  }) as Array<State>;
  return states.map((state) => adopt(state));
}

export function timelineTime(): number {
  return (call({ op: "time", raw: rawTime() }) as { now: number }).now;
}

export function smilAnimate(
  target: SNElement,
  keyframes: Array<Record<string, string | number>>,
  options: Record<string, unknown>,
): number | null {
  if (nativeHost()?.animations == null) return null;
  try {
    const effect = new KeyframeEffect(target, keyframes, options);
    const state = call({
      op: "animate",
      play: false,
      smil: true,
      ...effectWire(effect),
    }) as State;
    return state.id;
  } catch {
    return null;
  }
}

export function smilControl(id: number, op: string, value?: number): void {
  call({ op, id, value: encode(value) });
}

export function installAnimations(): Record<string, unknown> {
  setAnimator({
    animate,
    list,
    now: () =>
      nativeHost()?.animations == null ? performance.now() : timelineTime(),
  });
  Object.defineProperty(SNDocument.prototype, "timeline", {
    configurable: true,
    enumerable: true,
    get: () => documentTimeline,
  });
  const host = nativeHost();
  if (host != null) host.animationEvents = pumpEvents;
  const animations = host?.animations;
  if (animations != null)
    setTimingCore((body) => JSON.parse(animations(JSON.stringify(body))));
  host?.animations?.(JSON.stringify({ op: "clock", offset: -clockBase() }));
  return {
    Animation: SNAnimation,
    AnimationEffect,
    KeyframeEffect,
    AnimationTimeline,
    DocumentTimeline,
    ScrollTimeline,
    ViewTimeline,
    CSSStyleValue,
    CSSNumericValue,
    CSSUnitValue,
    CSS: Object.defineProperty(
      {
        ...cssNamespace(
          (name, value) =>
            nativeHost()?.animations != null &&
            (call(
              value === undefined
                ? { op: "supports", condition: name }
                : { op: "supports", name, value },
            ) as boolean),
        ),
        registerProperty,
      },
      "highlights",
      { get: () => highlightRegistry, enumerable: true, configurable: true },
    ),
    CSSAnimation,
    CSSTransition,
    AnimationEvent,
    TransitionEvent,
    AnimationPlaybackEvent,
  };
}

withEventHandlers(SNAnimation, ["finish", "cancel", "remove"]);
idl(SNAnimation, {}, "Animation");
for (const type of [
  AnimationTimeline,
  DocumentTimeline,
  ScrollTimeline,
  ViewTimeline,
  AnimationEffect,
  KeyframeEffect,
  AnimationPlaybackEvent,
  AnimationEvent,
  TransitionEvent,
  CSSAnimation,
  CSSTransition,
])
  idl(type);
