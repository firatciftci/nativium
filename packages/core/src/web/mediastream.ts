import { nativeHost } from "#connection";
import {
  dispatch,
  DOMException,
  Event,
  EventTarget,
  missingArguments,
  trust,
  withEventHandlers,
} from "#web/events";
import { idl } from "#web/idl";

export type TrackSettings = {
  width: number;
  height: number;
  frameRate: number;
  sampleRate: number;
  channelCount: number;
};

export type TrackHost = {
  clone: (track: number) => number;
  stop: (track: number) => void;
  release: (track: number) => void;
  adopt: (track: number) => void;
  live: () => number;
  setEnabled: (track: number, isEnabled: boolean) => void;
  state: (track: number) => number;
  kind: (track: number) => number;
  settings: (track: number) => TrackSettings;
  observe: (track: number, callback: (event: number) => void) => number;
  unobserve: (track: number, observer: number) => void;
  captureCanvas?: (frameRate: number) => [number, number];
  pushCanvas?: (source: number, canvas: number) => boolean;
  audioSource?: (sampleRate: number, channels: number) => [number, number];
  isFakeCapture?: boolean;
  fakeReconfigure?: (
    track: number,
    width: number,
    height: number,
    frameRate: number,
  ) => boolean;
  fakeCapture?: (
    kind: number,
    width: number,
    height: number,
    frameRate: number,
    sampleRate: number,
    channels: number,
  ) => number;
};

export type CaptureDevice = {
  kind: "audioinput" | "audiooutput" | "videoinput";
  id: string;
  label: string;
  group: string;
  facing: string;
  formats: Array<Array<number>>;
  settings?: Record<string, unknown>;
  capabilities?: Record<string, unknown>;
};

export type CaptureRequest = {
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  frameRate: number;
  sampleRate: number;
  channelCount: number;
  isProcessed: boolean;
};

export type TrackInit = {
  id?: string;
  label?: string;
  settings?: (measured: TrackSettings) => Record<string, unknown>;
  capabilities?: () => Record<string, unknown>;
  cloned?: (copy: MediaStreamTrack) => TrackInit | undefined;
  apply?: (constraints: Record<string, unknown>) => Record<string, unknown>;
  constraints?: Record<string, unknown>;
  output?: (volume: number) => void;
};

const TOKEN = Symbol("mediastream");
const STATE_ENDED = 1;
const STATE_MUTED = 2;
const EVENT_ENDED = 0;
const EVENT_MUTE = 1;
const LIVE_VIDEO = new Set([
  "width",
  "height",
  "aspectRatio",
  "frameRate",
  "resizeMode",
  "facingMode",
]);
const AUDIO_HINTS = ["speech", "speech-recognition", "music"];
const VIDEO_HINTS = ["motion", "detail", "text"];

type TrackSlot = {
  id: number;
  uuid: string;
  kind: "audio" | "video";
  label: string;
  enabled: boolean;
  muted: boolean;
  ended: boolean;
  final: Record<string, unknown> | null;
  contentHint: string;
  constraints: Record<string, unknown>;
  init: TrackInit;
  streams: Set<MediaStream>;
};

type StreamSlot = {
  id: string;
  tracks: Array<MediaStreamTrack>;
  active: boolean;
  observers: Set<StreamObserver>;
};

export type StreamObserver = (change: "added" | "removed" | "ended") => void;

const trackSlots = new WeakMap<object, TrackSlot>();
const outputs = new WeakMap<object, Map<object, number>>();
const streamSlots = new WeakMap<object, StreamSlot>();
const released = new FinalizationRegistry<number>((id) => {
  tracks().release(id);
});

const mediaAccess = { isGranted: false };

export function grantMediaAccess(): void {
  mediaAccess.isGranted = true;
}

export function hasMediaAccess(): boolean {
  return mediaAccess.isGranted;
}

export function tracks(): TrackHost {
  const found = nativeHost()?.tracks;
  if (found == null)
    throw new DOMException(
      "Media tracks are unavailable.",
      "NotSupportedError",
    );
  return found;
}

function fire(target: EventTarget, event: Event): void {
  trust(event);
  dispatch(target, event);
}

function trackSlot(track: unknown): TrackSlot {
  const found = trackSlots.get(track as object);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

function streamSlot(stream: unknown): StreamSlot {
  const found = streamSlots.get(stream as object);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

function isActive(slot: StreamSlot): boolean {
  return slot.tracks.some((track) => !trackSlot(track).ended);
}

function refreshActive(stream: MediaStream): void {
  const slot = streamSlot(stream);
  const isNowActive = isActive(slot);
  if (isNowActive === slot.active) return;
  slot.active = isNowActive;
  if (!isNowActive) queueMicrotask(() => fire(stream, new Event("inactive")));
}

function liveSettings(slot: TrackSlot): Record<string, unknown> {
  const settings = tracks().settings(slot.id);
  const extra = slot.init.settings?.(settings) ?? {};
  const measured: Record<string, unknown> = {};
  if (slot.kind === "video") {
    if (settings.width > 0 && settings.height > 0) {
      measured.width = settings.width;
      measured.height = settings.height;
      measured.aspectRatio = settings.width / settings.height;
    }
    if (settings.frameRate > 0) measured.frameRate = settings.frameRate;
  } else {
    if (settings.sampleRate > 0) measured.sampleRate = settings.sampleRate;
    if (settings.channelCount > 0)
      measured.channelCount = settings.channelCount;
  }
  return { ...measured, ...extra };
}

function ended(
  track: MediaStreamTrack,
  slot: TrackSlot,
  shouldFire: boolean,
): void {
  if (slot.ended) return;
  slot.final ??= liveSettings(slot);
  slot.ended = true;
  if (shouldFire) fire(track, new Event("ended"));
  for (const stream of slot.streams) {
    refreshActive(stream);
    notify(stream, "ended");
  }
}

function notify(
  stream: MediaStream,
  change: "added" | "removed" | "ended",
): void {
  for (const observer of streamSlot(stream).observers) observer(change);
}

export function observeStream(
  stream: MediaStream,
  observer: StreamObserver,
): () => void {
  const { observers } = streamSlot(stream);
  observers.add(observer);
  return () => observers.delete(observer);
}

function track(argument: unknown, method: string): MediaStreamTrack {
  if (!(argument instanceof MediaStreamTrack))
    throw new TypeError(
      `Failed to execute '${method}' on 'MediaStream': parameter 1 is not of type 'MediaStreamTrack'.`,
    );
  return argument;
}

export function trackFromHost(
  id: number,
  init: TrackInit = {},
): MediaStreamTrack {
  return new MediaStreamTrack(TOKEN, id, init);
}

export function setOutput(
  track: MediaStreamTrack,
  owner: object,
  volume: number,
): void {
  const { init } = trackSlot(track);
  if (init.output == null) return;
  const owners = outputs.get(track) ?? new Map<object, number>();
  outputs.set(track, owners);
  const before = [...owners.values()];
  if (volume > 0) owners.set(owner, volume);
  else owners.delete(owner);
  let total = 0;
  for (const value of owners.values()) total += value;
  let previous = 0;
  for (const value of before) previous += value;
  if (total !== previous) init.output(total);
}

export function hostTrack(track: MediaStreamTrack): number {
  return trackSlot(track).id;
}

export function endRemoteTrack(track: MediaStreamTrack): void {
  setTimeout(() => ended(track, trackSlot(track), true), 0);
}

export function remoteStream(id: string): MediaStream {
  const stream = new MediaStream();
  streamSlot(stream).id = id;
  return stream;
}

export function addRemoteTrack(
  stream: MediaStream,
  added: MediaStreamTrack,
  isFiring: boolean,
): void {
  const slot = streamSlot(stream);
  if (slot.tracks.includes(added)) return;
  slot.tracks.push(added);
  trackSlot(added).streams.add(stream);
  notify(stream, "added");
  slot.active = isActive(slot);
  if (isFiring)
    fire(stream, new MediaStreamTrackEvent("addtrack", { track: added }));
}

export function removeRemoteTrack(
  stream: MediaStream,
  removed: MediaStreamTrack,
): void {
  const slot = streamSlot(stream);
  const index = slot.tracks.indexOf(removed);
  if (index === -1) return;
  slot.tracks.splice(index, 1);
  trackSlot(removed).streams.delete(stream);
  notify(stream, "removed");
  fire(stream, new MediaStreamTrackEvent("removetrack", { track: removed }));
  refreshActive(stream);
}

export class MediaStreamTrack extends EventTarget {
  constructor(token?: symbol, id?: number, init?: TrackInit) {
    if (token !== TOKEN || id == null)
      throw new TypeError(
        "Failed to construct 'MediaStreamTrack': Illegal constructor",
      );
    super();
    const host = tracks();
    host.adopt(id);
    const state = host.state(id);
    const slot: TrackSlot = {
      id,
      uuid: init?.id ?? crypto.randomUUID(),
      kind: host.kind(id) === 1 ? "video" : "audio",
      label: init?.label ?? "",
      enabled: true,
      muted: (state & STATE_MUTED) !== 0,
      ended: (state & STATE_ENDED) !== 0,
      final: null,
      contentHint: "",
      constraints: init?.constraints ?? {},
      init: init ?? {},
      streams: new Set(),
    };
    trackSlots.set(this, slot);
    const ref = new WeakRef(this);
    host.observe(id, (event) => {
      const self = ref.deref();
      if (self == null) return;
      if (event === EVENT_ENDED) {
        ended(self, slot, true);
        return;
      }
      const isMuted = event === EVENT_MUTE;
      if (slot.ended || slot.muted === isMuted) return;
      slot.muted = isMuted;
      fire(self, new Event(isMuted ? "mute" : "unmute"));
    });
    released.register(this, id);
  }

  get kind(): string {
    return trackSlot(this).kind;
  }

  get id(): string {
    return trackSlot(this).uuid;
  }

  get label(): string {
    return trackSlot(this).label;
  }

  get enabled(): boolean {
    return trackSlot(this).enabled;
  }

  set enabled(value: boolean) {
    const slot = trackSlot(this);
    slot.enabled = value;
    tracks().setEnabled(slot.id, slot.enabled);
  }

  get muted(): boolean {
    return trackSlot(this).muted;
  }

  get readyState(): string {
    return trackSlot(this).ended ? "ended" : "live";
  }

  get contentHint(): string {
    return trackSlot(this).contentHint;
  }

  set contentHint(value: string) {
    const slot = trackSlot(this);
    const hint = value;
    const allowed = slot.kind === "audio" ? AUDIO_HINTS : VIDEO_HINTS;
    if (hint === "" || allowed.includes(hint)) slot.contentHint = hint;
  }

  clone(): MediaStreamTrack {
    const slot = trackSlot(this);
    const copy = Reflect.construct(
      MediaStreamTrack,
      [TOKEN, tracks().clone(slot.id), slot.init],
      this.constructor,
    ) as MediaStreamTrack;
    const copied = trackSlot(copy);
    copied.init = slot.init.cloned?.(copy) ?? slot.init;
    copied.enabled = slot.enabled;
    copied.muted = slot.muted;
    copied.ended = slot.ended;
    copied.final = slot.final;
    copied.contentHint = slot.contentHint;
    copied.constraints = structuredClone(slot.constraints);
    return copy;
  }

  stop(): void {
    const slot = trackSlot(this);
    if (slot.ended) return;
    slot.final = liveSettings(slot);
    tracks().stop(slot.id);
    ended(this, slot, false);
  }

  getCapabilities(): Record<string, unknown> {
    return trackSlot(this).init.capabilities?.() ?? {};
  }

  getConstraints(): Record<string, unknown> {
    return structuredClone(trackSlot(this).constraints);
  }

  getSettings(): Record<string, unknown> {
    const slot = trackSlot(this);
    if (!slot.ended) return liveSettings(slot);
    const settings = slot.final ?? liveSettings(slot);
    if (slot.kind !== "video") return { ...settings };
    return Object.fromEntries(
      Object.entries(settings).filter(([key]) => !LIVE_VIDEO.has(key)),
    );
  }

  async applyConstraints(constraints?: unknown): Promise<undefined> {
    if (constraints != null && typeof constraints !== "object")
      throw new TypeError(
        "Failed to execute 'applyConstraints' on 'MediaStreamTrack': The provided value is not of type 'MediaTrackConstraints'.",
      );
    const slot = trackSlot(this);
    const given = (constraints ?? {}) as Record<string, unknown>;
    slot.constraints =
      slot.init.apply == null ? structuredClone(given) : slot.init.apply(given);
    return undefined;
  }
}
withEventHandlers(MediaStreamTrack, ["mute", "unmute", "ended"]);
idl(MediaStreamTrack);

export class MediaStream extends EventTarget {
  constructor(source?: unknown) {
    super();
    const slot: StreamSlot = {
      id: crypto.randomUUID(),
      tracks: [],
      active: false,
      observers: new Set(),
    };
    streamSlots.set(this, slot);
    let initial: Array<MediaStreamTrack> = [];
    if (source instanceof MediaStream) initial = streamSlot(source).tracks;
    else if (source !== undefined) {
      if (
        source == null ||
        typeof (source as { [Symbol.iterator]?: unknown })[Symbol.iterator] !==
          "function"
      )
        throw new TypeError(
          "Failed to construct 'MediaStream': Overload resolution failed.",
        );
      for (const item of source as Iterable<unknown>) {
        if (!(item instanceof MediaStreamTrack))
          throw new TypeError(
            "Failed to construct 'MediaStream': Failed to convert value to 'MediaStreamTrack'.",
          );
        initial.push(item);
      }
    }
    for (const item of initial)
      if (!slot.tracks.includes(item)) {
        slot.tracks.push(item);
        trackSlot(item).streams.add(this);
      }
    slot.active = isActive(slot);
  }

  get id(): string {
    return streamSlot(this).id;
  }

  get active(): boolean {
    return streamSlot(this).active;
  }

  getAudioTracks(): Array<MediaStreamTrack> {
    return streamSlot(this).tracks.filter(
      (item) => trackSlot(item).kind === "audio",
    );
  }

  getVideoTracks(): Array<MediaStreamTrack> {
    return streamSlot(this).tracks.filter(
      (item) => trackSlot(item).kind === "video",
    );
  }

  getTracks(): Array<MediaStreamTrack> {
    return [...this.getAudioTracks(), ...this.getVideoTracks()];
  }

  getTrackById(trackId: unknown): MediaStreamTrack | null {
    if (arguments.length === 0)
      throw missingArguments("MediaStream", 1, 0, "getTrackById");
    const wanted = String(trackId);
    return (
      streamSlot(this).tracks.find((item) => trackSlot(item).uuid === wanted) ??
      null
    );
  }

  addTrack(added: unknown): void {
    if (arguments.length === 0)
      throw missingArguments("MediaStream", 1, 0, "addTrack");
    const item = track(added, "addTrack");
    const slot = streamSlot(this);
    if (slot.tracks.includes(item)) return;
    slot.tracks.push(item);
    trackSlot(item).streams.add(this);
    notify(this, "added");
    if (slot.active || trackSlot(item).ended) {
      return;
    }

    slot.active = true;
    queueMicrotask(() => fire(this, new Event("active")));
  }

  removeTrack(removed: unknown): void {
    if (arguments.length === 0)
      throw missingArguments("MediaStream", 1, 0, "removeTrack");
    const item = track(removed, "removeTrack");
    const slot = streamSlot(this);
    const index = slot.tracks.indexOf(item);
    if (index === -1) return;
    slot.tracks.splice(index, 1);
    trackSlot(item).streams.delete(this);
    notify(this, "removed");
    refreshActive(this);
  }

  clone(): MediaStream {
    return new MediaStream(streamSlot(this).tracks.map((item) => item.clone()));
  }
}
withEventHandlers(MediaStream, [
  "addtrack",
  "removetrack",
  "active",
  "inactive",
]);
idl(MediaStream);

const trackEventSlots = new WeakMap<object, MediaStreamTrack>();

export class MediaStreamTrackEvent extends Event {
  constructor(type: unknown, init: unknown) {
    if (arguments.length < 2)
      throw missingArguments("MediaStreamTrackEvent", 2, arguments.length);
    const dict = (init ?? {}) as { track?: unknown };
    if (typeof init !== "object" || init == null || dict.track === undefined)
      throw new TypeError(
        "Failed to construct 'MediaStreamTrackEvent': Failed to read the 'track' property from 'MediaStreamTrackEventInit': Required member is undefined.",
      );
    if (!(dict.track instanceof MediaStreamTrack))
      throw new TypeError(
        "Failed to construct 'MediaStreamTrackEvent': Failed to read the 'track' property from 'MediaStreamTrackEventInit': Failed to convert value to 'MediaStreamTrack'.",
      );
    super(String(type), init);
    trackEventSlots.set(this, dict.track);
  }

  get track(): MediaStreamTrack {
    const found = trackEventSlots.get(this);
    if (found == null) throw new TypeError("Illegal invocation");
    return found;
  }
}
idl(MediaStreamTrackEvent);

type Capture = {
  canvas: object;
  source: number;
  isRequested: boolean;
  width: number;
  height: number;
};

const captures = new WeakMap<object, Capture>();

function captureOf(track: unknown): Capture {
  const found = captures.get(track as object);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

function randomLabel(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(64));
  let text = "";
  for (const byte of bytes) text += String.fromCodePoint(byte);
  return btoa(text);
}

export class CanvasCaptureMediaStreamTrack extends MediaStreamTrack {
  get canvas(): object {
    return captureOf(this).canvas;
  }

  requestFrame(): void {
    captureOf(this).isRequested = true;
  }
}
idl(CanvasCaptureMediaStreamTrack);

export function captureCanvas(
  canvas: object,
  size: () => { width: number; height: number },
  surface: () => number,
  requested?: unknown,
): MediaStream {
  const frameRate = requested === undefined ? undefined : Number(requested);
  if (frameRate != null && !Number.isFinite(frameRate))
    throw new TypeError(
      "Failed to execute 'captureStream' on 'HTMLCanvasElement': The provided double value is non-finite.",
    );
  if (frameRate != null && frameRate < 0)
    throw new DOMException(
      "Failed to execute 'captureStream' on 'HTMLCanvasElement': Given frame rate is not supported.",
      "NotSupportedError",
    );
  const host = tracks();
  if (host.captureCanvas == null || host.pushCanvas == null)
    throw new DOMException(
      "Failed to execute 'captureStream' on 'HTMLCanvasElement': Canvas capture is unavailable.",
      "NotSupportedError",
    );
  const { pushCanvas } = host;
  const rate = frameRate ?? 60;
  const [source, id] = host.captureCanvas(rate);
  const label = randomLabel();
  const capture: Capture = { canvas, source, isRequested: false, ...size() };
  const init: TrackInit = {
    label,
    settings: () => {
      const { width, height } = capture;
      return {
        aspectRatio: width / height,
        deviceId: label,
        frameRate: rate,
        height,
        resizeMode: "none",
        width,
      };
    },
    capabilities: () => {
      const { width, height } = capture;
      return {
        aspectRatio: { max: width, min: 1 / height },
        deviceId: label,
        facingMode: [],
        frameRate: { max: rate, min: 0 },
        height: { max: height, min: 1 },
        resizeMode: ["none", "crop-and-scale"],
        width: { max: width, min: 1 },
      };
    },
    cloned: (copy) => {
      captures.set(copy, capture);
    },
  };
  const track = new CanvasCaptureMediaStreamTrack(TOKEN, id, init);
  captures.set(track, capture);
  const ref = new WeakRef(track);
  let last = -Infinity;
  const tick = (now: number): void => {
    const live = ref.deref();
    if (live == null || live.readyState === "ended") return;
    const isDue =
      frameRate == null || (rate > 0 && now - last >= 1000 / rate - 1);
    if (isDue || capture.isRequested) {
      capture.isRequested = false;
      if (pushCanvas(source, surface())) {
        last = now;
        Object.assign(capture, size());
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return new MediaStream([track]);
}
