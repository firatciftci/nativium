import type { SourceLink, SourceSink } from "#web/media-source-link";
import type {
  MediaMetadata,
  MediaPoster,
  Media as MediaSpec,
} from "#web/media.native";
import type { MediaStreamTrack } from "#web/mediastream";
import { hasFamily, useFamily } from "#native/linked";
import { mountView } from "#native/view";
import {
  childElements,
  document,
  interfaces,
  onFlush,
  setNaturalSize,
  slots,
  SNElement,
  watchAttributes,
  watchElements,
} from "#renderer";
import { audioSessionMediaChanged } from "#web/audio-session";
import { held } from "#web/callback-realms";
import { addImageSource } from "#web/canvas-sources";
import { isAllowedURL } from "#web/csp";
import {
  DOMException,
  Event,
  isAutoplayAllowed,
  report,
  userActivation,
} from "#web/events";
import { idl, slotted } from "#web/idl";
import { mediaPlaybackChanged } from "#web/media-session";
import {
  handleLink,
  newTimeRanges,
  sizeAt,
  sourceAt,
  TimeRanges,
} from "#web/media-source-link";
import { mediaTaps } from "#web/media-tap";
import MediaView from "#web/media.native";
import { hostTrack, MediaStream, setOutput, tracks } from "#web/mediastream";
import { playability } from "#web/playability";
import { imageLoaded } from "#web/rendering";
import type { Presenter } from "./picture-in-picture.ts";
import { presentation } from "./canvas.ts";
import { elementPolicies } from "./csp.ts";
import {
  fullscreenExits,
  installFullscreen,
  nativeFullscreen,
} from "./fullscreen.ts";
import {
  checkAllowed,
  exitPictureInPictureOf,
  pictureInPictureChanged,
  PictureInPictureEvent,
  PictureInPictureWindow,
  requestPictureInPicture,
} from "./picture-in-picture.ts";
import {
  addTextTrackTo,
  displayCues,
  displayHooks,
  installTextTracks,
  textTrackInterfaces,
  textTracksEmptied,
  textTracksOf,
  textTracksSeeked,
  timeMarchesOn,
} from "./text-tracks.ts";

type View = NonNullable<ReturnType<typeof mountView<MediaSpec>>>;

const unlinked = { isReported: false };
const EMPTY = 0;
const IDLE = 1;
const LOADING = 2;
const NO_SOURCE = 3;
const NOTHING = 0;
const METADATA = 1;
const CURRENT = 2;
const FUTURE = 3;
const ENOUGH = 4;
const MEDIA_ERR_SRC_NOT_SUPPORTED = 4;
const REJECTED = "MEDIA_ELEMENT_ERROR: Media load rejected by URL safety check";

const CONSTANTS = {
  NETWORK_EMPTY: EMPTY,
  NETWORK_IDLE: IDLE,
  NETWORK_LOADING: LOADING,
  NETWORK_NO_SOURCE: NO_SOURCE,
  HAVE_NOTHING: NOTHING,
  HAVE_METADATA: METADATA,
  HAVE_CURRENT_DATA: CURRENT,
  HAVE_FUTURE_DATA: FUTURE,
  HAVE_ENOUGH_DATA: ENOUGH,
};

type Range = [number, number];
type Task = { media: Media; run: () => void };
type Waiter = { resolve: () => void; reject: (error: unknown) => void };
type Frame = { id: number; width: number; height: number };

const MEDIA = Symbol("media");
const mediaErrors = slotted<{ code: number; message: string }>();

function illegalConstructor(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

class MediaError {
  declare static readonly MEDIA_ERR_ABORTED: 1;
  declare static readonly MEDIA_ERR_NETWORK: 2;
  declare static readonly MEDIA_ERR_DECODE: 3;
  declare static readonly MEDIA_ERR_SRC_NOT_SUPPORTED: 4;
  declare readonly MEDIA_ERR_ABORTED: 1;
  declare readonly MEDIA_ERR_NETWORK: 2;
  declare readonly MEDIA_ERR_DECODE: 3;
  declare readonly MEDIA_ERR_SRC_NOT_SUPPORTED: 4;

  constructor(token?: symbol, code = 0, message = "") {
    if (token !== MEDIA) throw illegalConstructor("MediaError");
    mediaErrors.slots.set(this, { code, message });
  }

  get code(): number {
    return mediaErrors.slot(this).code;
  }

  get message(): string {
    return mediaErrors.slot(this).message;
  }
}

idl(MediaError, {
  MEDIA_ERR_ABORTED: 1,
  MEDIA_ERR_NETWORK: 2,
  MEDIA_ERR_DECODE: 3,
  MEDIA_ERR_SRC_NOT_SUPPORTED: 4,
});

const sourceIds = { next: 0 };

function sourceLevel(
  range: Range | null,
  time: number,
  isEnded: boolean,
): number {
  if (range == null) return METADATA;
  const ahead = range[1] - time;
  if (isEnded || ahead >= 0.25) return ENOUGH;
  return ahead > 0.04 ? FUTURE : CURRENT;
}

function containing(ranges: Array<Range>, time: number): Range | null {
  return (
    ranges.find(([start, end]) => time >= start - 1e-6 && time < end) ?? null
  );
}

const tasks: Array<Task> = [];
const watched = [watchElements("video"), watchElements("audio")];
const states = new WeakMap<SNElement, Media>();
const released = new FinalizationRegistry<View>((view) => {
  view.close();
});
const installed = { isDone: false, isScheduled: false };

function runTasks(): void {
  installed.isScheduled = false;
  const task = tasks.shift();
  if (tasks.length > 0) {
    installed.isScheduled = true;
    setTimeout(runTasks, 0);
  }
  task?.run();
}

const SESSION_EVENTS = new Set([
  "playing",
  "pause",
  "ended",
  "emptied",
  "durationchange",
  "ratechange",
  "seeked",
  "volumechange",
]);

function fire(target: SNElement, type: string): void {
  switch (type) {
    case "seeked": {
      textTracksSeeked(target);
      break;
    }
    case "timeupdate":
    case "playing":
    case "pause": {
      timeMarchesOn(target);
      break;
    }
    case "emptied": {
      textTracksEmptied(target);
      break;
    }
    // No default
  }
  target.dispatchEvent(new Event(type));
  if (!SESSION_EVENTS.has(type)) return;
  mediaPlaybackChanged(target, type);
  audioSessionMediaChanged(target);
}

function resolved(url: string): string {
  try {
    return new URL(url, document.baseURI).href;
  } catch {
    return url;
  }
}

function isMedia(element: SNElement): boolean {
  return slots(element).tag === "video" || slots(element).tag === "audio";
}

function rangesOf(value: Array<Array<number>>): Array<Range> {
  const ranges: Array<Range> = [];
  for (const [start = 0, end = 0] of value) ranges.push([start, end]);
  return ranges;
}

const QUALITY = Symbol("VideoPlaybackQuality");
const qualities = new WeakMap<
  object,
  { creationTime: number; total: number; dropped: number }
>();

function qualityOf(self: object): {
  creationTime: number;
  total: number;
  dropped: number;
} {
  const found = qualities.get(self);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

class VideoPlaybackQuality {
  constructor(token?: symbol, total = 0, dropped = 0) {
    if (token !== QUALITY) throw new TypeError("Illegal constructor");
    qualities.set(this, { creationTime: performance.now(), total, dropped });
  }

  get creationTime(): number {
    return qualityOf(this).creationTime;
  }

  get totalVideoFrames(): number {
    return qualityOf(this).total;
  }

  get droppedVideoFrames(): number {
    return qualityOf(this).dropped;
  }

  get corruptedVideoFrames(): number {
    qualityOf(this);
    return 0;
  }
}
idl(VideoPlaybackQuality);

class Media {
  private view: View | null = null;
  private presenter: Presenter | null = null;
  private handlers: object | null = null;
  private generation = 0;
  private candidates: Array<SNElement> | null = null;
  private candidate: SNElement | null = null;
  private stamp = 0;
  private nativeLevel = NOTHING;
  private hasLoadedData = false;
  private isPresenting = false;
  private canAutoplay = true;
  private isDeferred = false;
  private ignoresPreloadNone = false;
  private wasConnected = false;
  private target = 0;
  private startPosition = 0;
  private frameImage = 0;
  private frameCallbacks = new Map<
    number,
    (now: number, metadata: object) => void
  >();
  private nextFrameCallback = 0;
  private presentedFrames = 0;
  private lastFrameTime = -1;
  private isFrameScheduled = false;
  private waiters: Array<Waiter> = [];
  private streamTimer: ReturnType<typeof setInterval> | null = null;
  private streamWatch: (() => void) | null = null;
  private heard = new Set<MediaStreamTrack>();
  private source: SourceLink | null = null;
  private sourceId = 0;
  private tap: [number, number] | null = null;
  private hasNativeSeeked = true;
  private poster = { url: "", isAllowed: true };
  readonly element: SNElement;
  stream: MediaStream | null = null;
  handle: object | null = null;
  networkState = EMPTY;
  readyState = NOTHING;
  paused = true;
  seeking = false;
  duration = NaN;
  position = 0;
  volume = 1;
  muted: boolean;
  playbackRate = 1;
  defaultPlaybackRate = 1;
  error: MediaError | null = null;
  buffered: Array<Range> = [];
  seekable: Array<Range> = [];
  played: Array<Range> = [];
  videoWidth = 0;
  videoHeight = 0;
  showPoster = true;
  posterSize: MediaPoster | null = null;

  constructor(element: SNElement) {
    this.element = element;
    this.muted = element.hasAttribute("muted");
  }

  private queue(run: () => void): void {
    tasks.push({ media: this, run });
    if (installed.isScheduled) return;
    installed.isScheduled = true;
    setTimeout(runTasks, 0);
  }

  private queueEvent(type: string): void {
    this.queue(() => fire(this.element, type));
  }

  private settle(error?: DOMException): void {
    const waiting = this.waiters.splice(0);
    if (waiting.length === 0) return;
    this.queue(() => {
      for (const waiter of waiting)
        if (error == null) waiter.resolve();
        else waiter.reject(error);
    });
  }

  private deferIfIdle(): void {
    const { element } = this;
    if (
      this.ignoresPreloadNone ||
      !this.paused ||
      element.hasAttribute("autoplay") ||
      element.getAttribute("preload")?.toLowerCase() !== "none"
    )
      return;
    this.isDeferred = true;
    this.networkState = IDLE;
    this.queueEvent("suspend");
  }

  private get isMarching(): boolean {
    return (
      !this.paused &&
      !this.seeking &&
      this.readyState >= FUTURE &&
      !this.hasEndedPlayback
    );
  }

  private get hasEndedPlayback(): boolean {
    return (
      this.readyState >= METADATA &&
      Number.isFinite(this.duration) &&
      this.position >= this.duration &&
      !this.element.hasAttribute("loop")
    );
  }

  private freeze(): void {
    this.position = this.currentTime;
    this.stamp = performance.now();
  }

  private allowedPoster(): string {
    const { element, poster } = this;
    const given = element.getAttribute("poster") ?? "";
    const url =
      given === "" || slots(element).tag !== "video" ? "" : resolved(given);
    if (poster.url !== url) {
      const policies = elementPolicies(element);
      const isAllowed = url === "" || isAllowedURL(policies, "img-src", url);
      this.poster = { url, isAllowed };
    }
    return this.poster.isAllowed ? url : "";
  }

  private props(): MediaSpec["props"] {
    const { element } = this;
    return {
      kind: slots(element).tag,
      src:
        this.isDeferred || this.stream != null || this.source != null
          ? ""
          : this.currentSrc,
      source: this.sourceId,
      tap: this.tap?.[0] ?? 0,
      sourceDuration: this.source?.duration() ?? 0,
      sourceEnded: this.source?.isEnded() ?? false,
      sourceTracks: this.source?.tracks() ?? 0,
      track: this.streamVideo == null ? 0 : hostTrack(this.streamVideo),
      controls: element.hasAttribute("controls"),
      controlsList: element.getAttribute("controlslist") ?? "",
      poster: this.allowedPoster(),
      showPoster: this.showPoster,
      playing: !this.paused && !this.hasEndedPlayback,
      muted: this.muted,
      volume: this.volume,
      rate: this.playbackRate,
      preload: element.getAttribute("preload") ?? "auto",
      ...(slots(element).tag === "video" && element.isConnected
        ? presentation(element)
        : { fit: "contain", position: [0.5, 0.5], rendering: "auto" }),
      cues: slots(element).tag === "video" ? displayCues(element) : [],
    };
  }

  private listeners(): object {
    const media = new WeakRef(this);
    return {
      onmetadata: (detail: MediaMetadata) => media.deref()?.metadata(detail),
      onready: ({ level }: { level: number }) => {
        const self = media.deref();
        if (self == null || self.source != null) return;
        self.nativeLevel = level;
        if (!self.seeking && self.readyState >= METADATA)
          self.setReadyState(level);
      },
      onbuffered: (detail: {
        buffered: Array<Array<number>>;
        seekable: Array<Array<number>>;
        done: boolean;
      }) => {
        const self = media.deref();
        if (self == null || self.source != null) return;
        self.buffered = rangesOf(detail.buffered);
        self.seekable = rangesOf(detail.seekable);
        if (self.networkState === LOADING && detail.done)
          self.networkState = IDLE;
      },
      ontime: ({ time }: { time: number }) => {
        const self = media.deref();
        if (self == null) return;
        self.position = time;
        self.stamp = performance.now();
        if (self.isMarching) self.queueEvent("timeupdate");
        self.sourceChanged();
      },
      onseeked: ({ time }: { time: number }) => media.deref()?.seeked(time),
      onended: () => media.deref()?.ended(),
      onerror: ({ code, message }: { code: number; message: string }) =>
        media.deref()?.failed(code, message),
      onuser: ({ action }: { action: string }) => {
        const self = media.deref();
        if (action === "play") void self?.play().catch(() => null);
        else self?.pause();
      },
      onvolume: ({ volume, muted }: { volume: number; muted: boolean }) =>
        media.deref()?.setVolume(volume, muted),
      onseek: ({ time }: { time: number }) => media.deref()?.seek(time, false),
      onfullscreen: ({ active }: { active: boolean }) =>
        media.deref()?.fullscreen(active),
      onposter: (detail: MediaPoster) => media.deref()?.posterLoaded(detail),
      onpicture: ({
        active,
        width,
        height,
      }: {
        active: boolean;
        width: number;
        height: number;
      }) => {
        const self = media.deref();
        if (self != null)
          pictureInPictureChanged(self.presenterOf(), active, width, height);
      },
    };
  }

  private posterLoaded(size: MediaPoster): void {
    this.posterSize = size;
    if (!this.showPoster) return;
    this.resize();
    const poster = this.element.getAttribute("poster");
    if (poster == null || poster === "") return;
    imageLoaded(
      this.element,
      slots(this.element).nodeId,
      resolved(poster),
      size.width,
      size.height,
      "video",
    );
  }

  private resize(): void {
    const size =
      this.showPoster && this.posterSize != null
        ? this.posterSize
        : { width: this.videoWidth, height: this.videoHeight };
    if (size.width > 0 && size.height > 0)
      setNaturalSize(slots(this.element).nodeId, size.width, size.height);
  }

  private hidePoster(): void {
    this.showPoster = false;
    if (this.posterSize != null) this.resize();
  }

  private metadata({ duration, live, width, height }: MediaMetadata): void {
    if (this.readyState !== NOTHING) return;
    this.duration = live ? Infinity : duration;
    this.queueEvent("durationchange");
    if (slots(this.element).tag === "video" && width > 0 && height > 0) {
      this.videoWidth = width;
      this.videoHeight = height;
      this.resize();
      this.queueEvent("resize");
    }
    this.readyState = METADATA;
    this.candidates = null;
    this.queueEvent("loadedmetadata");
    if (this.startPosition <= 0) return;
    this.seek(this.startPosition, true);
    this.startPosition = 0;
  }

  private setReadyState(next: number): void {
    const previous = this.readyState;
    if (next === previous || previous === NOTHING) return;
    this.readyState = next;
    if (
      previous >= FUTURE &&
      next <= CURRENT &&
      !this.paused &&
      !this.hasEndedPlayback
    ) {
      this.freeze();
      this.queueEvent("waiting");
      return;
    }
    if (next >= CURRENT && previous < CURRENT && !this.hasLoadedData) {
      this.hasLoadedData = true;
      this.queueEvent("loadeddata");
    }
    if (next >= FUTURE && previous <= CURRENT) {
      this.stamp = performance.now();
      this.queueEvent("canplay");
      if (!this.paused) this.notifyPlaying();
    }
    if (next === ENOUGH) {
      this.queueEvent("canplaythrough");
      this.autoplay();
    }
    this.scheduleFrame();
  }

  private autoplay(): void {
    if (
      !this.canAutoplay ||
      !this.paused ||
      !this.element.hasAttribute("autoplay") ||
      !this.isAllowed
    )
      return;
    this.paused = false;
    this.hidePoster();
    this.stamp = performance.now();
    this.queueEvent("play");
    this.notifyPlaying();
    this.push();
  }

  private notifyPlaying(): void {
    this.queueEvent("playing");
    this.settle();
  }

  private get isAllowed(): boolean {
    return this.muted || isAutoplayAllowed() || userActivation.isActive;
  }

  private seeked(time: number): void {
    if (!this.seeking) return;
    if (this.source != null && !this.isSourceSeekDone(time)) return;
    this.seeking = false;
    this.position = Number.isFinite(time) ? time : this.target;
    this.stamp = performance.now();
    this.queueEvent("timeupdate");
    this.queueEvent("seeked");
    this.setReadyState(Math.max(this.nativeLevel, CURRENT));
  }

  private ended(): void {
    if (Number.isFinite(this.duration)) this.position = this.duration;
    if (this.element.hasAttribute("loop")) {
      this.seek(0, true);
      return;
    }
    this.queueEvent("timeupdate");
    if (!this.paused) {
      this.paused = true;
      this.queueEvent("pause");
    }
    this.queueEvent("ended");
    this.push();
  }

  private failed(code: number, message: string): void {
    const { candidate } = this;
    if (candidate != null && this.readyState === NOTHING) {
      this.queue(() => fire(candidate, "error"));
      this.nextCandidate(this.generation);
      return;
    }
    if (this.readyState === NOTHING) {
      this.failSource(message);
      return;
    }
    this.error = new MediaError(MEDIA, code, message);
    this.networkState = IDLE;
    this.queueEvent("error");
  }

  private failSource(message: string): void {
    this.error = new MediaError(
      MEDIA,
      MEDIA_ERR_SRC_NOT_SUPPORTED,
      message === "" ? "MEDIA_ELEMENT_ERROR: Format error" : message,
    );
    this.networkState = NO_SOURCE;
    this.currentSrc = "";
    this.showPoster = true;
    this.queueEvent("error");
    this.settle(
      new DOMException(
        "Failed to load because no supported source was found.",
        "NotSupportedError",
      ),
    );
    this.push();
  }

  private fullscreen(isActive: boolean): void {
    this.isPresenting = isActive;
    this.queue(() => {
      nativeFullscreen(this.element, isActive);
    });
  }

  private syncOutput(): void {
    const isAudible =
      this.stream != null &&
      this.readyState !== NOTHING &&
      !this.paused &&
      !this.muted;
    const playing = new Set(
      isAudible && this.tap == null
        ? (this.stream?.getAudioTracks() ?? [])
        : [],
    );
    for (const track of this.heard)
      if (!playing.has(track)) setOutput(track, this, 0);
    for (const track of playing) setOutput(track, this, this.volume);
    this.heard = playing;
  }

  private get streamVideo(): MediaStreamTrack | null {
    if (this.stream == null || this.readyState === NOTHING) return null;
    return (
      this.stream
        .getVideoTracks()
        .find((track) => track.readyState === "live") ?? null
    );
  }

  private stopStream(): void {
    this.streamWatch?.();
    this.streamWatch = null;
    if (this.streamTimer != null) clearInterval(this.streamTimer);
    this.streamTimer = null;
  }

  private loadStream(stream: MediaStream, generation: number): void {
    this.networkState = LOADING;
    this.queueEvent("loadstart");
    this.currentSrc = "";
    const video = stream
      .getVideoTracks()
      .find((track) => track.readyState === "live");
    const isReady = (): boolean => {
      if (video == null) return true;
      return !video.muted && dimensions(video).width > 0;
    };
    const start = (): void => {
      if (generation !== this.generation || !isReady()) return;
      this.stopStream();
      this.streamReady(video ?? null);
    };
    if (isReady()) {
      queueMicrotask(start);
      return;
    }
    const unmuted = (): void => {
      this.queue(start);
    };
    video?.addEventListener("unmute", unmuted);
    this.streamWatch = () => video?.removeEventListener("unmute", unmuted);
  }

  private streamReady(video: MediaStreamTrack | null): void {
    const { width, height } =
      video == null ? { width: 0, height: 0 } : dimensions(video);
    this.metadata({ duration: Infinity, live: true, width, height });
    this.setReadyState(ENOUGH);
    if (video != null && slots(this.element).tag === "video")
      this.queueEvent("resize");
    this.push();
    let isFirst = true;
    this.streamTimer = setInterval(() => {
      if (video != null) this.sourceResized(dimensions(video));
      if (this.isMarching) this.queueEvent("timeupdate");
      if (isFirst) this.queueEvent("progress");
      isFirst = false;
    }, 250);
  }

  private sink(): SourceSink {
    const media = new WeakRef(this);
    return {
      output: () => {
        const view = media.deref()?.view;
        if (view == null) return null;
        return {
          format: (track, format, described) => {
            view.methods.sourceFormat(track, format, described);
          },
          frames: (track, packed) => {
            view.methods.sourceFrames(track, packed);
          },
          remove: (track, ids) => {
            view.methods.sourceRemove(track, ids);
          },
        };
      },
      durationChanged: (duration) => {
        const self = media.deref();
        if (self == null) return;
        self.push();
        if (self.readyState === NOTHING || Object.is(duration, self.duration))
          return;
        self.duration = duration;
        self.queueEvent("durationchange");
      },
      initialized: (duration) => {
        const self = media.deref();
        if (self?.source == null || self.readyState !== NOTHING) return;
        const size = sizeAt(self.source.videoSizes(), 0);
        self.metadata({
          duration,
          live: false,
          width: size?.width ?? 0,
          height: size?.height ?? 0,
        });
      },
      changed: () => {
        const self = media.deref();
        self?.sourceChanged();
        self?.push();
      },
      failed: (code, message) => {
        const self = media.deref();
        if (self == null) return;
        if (self.readyState === NOTHING) {
          self.failSource(message);
          return;
        }
        self.error = new MediaError(MEDIA, code, message);
        self.networkState = IDLE;
        self.queueEvent("error");
        self.push();
      },
    };
  }

  private attachSource(link: SourceLink): void {
    this.source = link;
    sourceIds.next += 1;
    this.sourceId = sourceIds.next;
    this.hasNativeSeeked = true;
    if (!link.attach(this.sink())) {
      this.source = null;
      this.sourceId = 0;
      this.failSource("MEDIA_ELEMENT_ERROR: Format error");
      return;
    }
    this.push();
  }

  private detachSource(): void {
    const { source } = this;
    if (source == null) return;
    this.source = null;
    this.sourceId = 0;
    source.detach();
  }

  private isSourceSeekDone(time: number): boolean {
    if (Number.isNaN(time)) return true;
    this.hasNativeSeeked = true;
    this.sourceChanged();
    return false;
  }

  private sourceChanged(): void {
    const { source } = this;
    if (source == null || this.readyState === NOTHING) return;
    this.buffered = source.buffered();
    this.seekable = source.seekable();
    const time = this.seeking ? this.target : this.currentTime;
    const range = containing(this.buffered, time);
    const isEnded = source.isEnded();
    const level = sourceLevel(range, time, isEnded);
    this.nativeLevel = level;
    if (this.seeking) {
      if (level >= CURRENT && this.hasNativeSeeked) this.seeked(NaN);
    } else this.setReadyState(level);
    this.sourceResized(sizeAt(source.videoSizes(), time));
  }

  private sourceResized(size: ReturnType<typeof sizeAt>): void {
    if (
      size == null ||
      slots(this.element).tag !== "video" ||
      size.width <= 0 ||
      (size.width === this.videoWidth && size.height === this.videoHeight)
    )
      return;
    this.videoWidth = size.width;
    this.videoHeight = size.height;
    this.resize();
    this.queueEvent("resize");
  }

  private select(): void {
    this.generation += 1;
    const generation = this.generation;
    this.networkState = NO_SOURCE;
    this.showPoster = true;
    this.queue(() => {
      if (generation !== this.generation) return;
      if (this.stream != null) {
        this.loadStream(this.stream, generation);
        return;
      }
      const link = handleLink(this.handle);
      if (link != null) {
        this.networkState = LOADING;
        this.queueEvent("loadstart");
        this.attachSource(link);
        return;
      }
      const { element } = this;
      const hasSrc = element.hasAttribute("src");
      const sources = childElements(element).filter(
        (child) => slots(child).tag === "source",
      );
      if (!hasSrc && sources.length === 0) {
        this.networkState = EMPTY;
        return;
      }
      this.networkState = LOADING;
      this.queueEvent("loadstart");
      if (hasSrc) {
        this.candidate = null;
        const src = element.getAttribute("src") ?? "";
        if (src === "") {
          this.failSource("MEDIA_ELEMENT_ERROR: Empty src attribute");
          return;
        }
        if (!isAllowedURL(elementPolicies(element), "media-src", element.src)) {
          this.failSource(REJECTED);
          return;
        }
        this.currentSrc = element.src;
        const link = sourceAt(element.src);
        if (link != null) {
          this.attachSource(link);
          return;
        }
        this.deferIfIdle();
        this.push();
        return;
      }
      this.candidates = sources;
      this.nextCandidate(generation);
    });
  }

  private nextCandidate(generation: number): void {
    if (generation !== this.generation) return;
    const list = this.candidates ?? [];
    for (;;) {
      const source = list.shift();
      if (source == null) {
        this.candidate = null;
        this.currentSrc = "";
        this.networkState = NO_SOURCE;
        this.push();
        return;
      }
      const type = source.getAttribute("type");
      const src = source.getAttribute("src");
      if (
        src != null &&
        src !== "" &&
        (type == null || playability(type) !== "") &&
        isAllowedURL(elementPolicies(source), "media-src", source.src)
      ) {
        this.candidate = source;
        this.currentSrc = source.src;
        const link = sourceAt(source.src);
        if (link != null) {
          this.attachSource(link);
          return;
        }
        this.deferIfIdle();
        this.push();
        return;
      }
      this.queue(() => fire(source, "error"));
    }
  }

  private scheduleFrame(): void {
    if (this.isFrameScheduled || this.frameCallbacks.size === 0) return;
    this.isFrameScheduled = true;
    requestAnimationFrame((now) => {
      this.isFrameScheduled = false;
      const time = this.currentTime;
      if (
        this.readyState >= CURRENT &&
        !this.seeking &&
        time !== this.lastFrameTime
      ) {
        this.lastFrameTime = time;
        this.presentedFrames += 1;
        const callbacks = [...this.frameCallbacks.values()];
        this.frameCallbacks.clear();
        const metadata = {
          presentationTime: now,
          expectedDisplayTime: now + 1000 / 60,
          width: this.videoWidth,
          height: this.videoHeight,
          mediaTime: time,
          presentedFrames: this.presentedFrames,
          processingDuration: 0,
        };
        for (const callback of callbacks) callback(now, metadata);
      }
      this.scheduleFrame();
    });
  }

  get currentSrc(): string {
    return slots(this.element).sourceURL;
  }

  set currentSrc(src: string) {
    slots(this.element).sourceURL = src;
  }

  get currentTime(): number {
    if (this.readyState === NOTHING && this.startPosition !== 0)
      return this.startPosition;
    if (this.seeking) return this.target;
    if (!this.isMarching) return this.position;
    const elapsed =
      ((performance.now() - this.stamp) / 1000) * this.playbackRate;
    const time = this.position + Math.max(0, elapsed);
    return Number.isFinite(this.duration)
      ? Math.min(time, this.duration)
      : time;
  }

  get hasEnded(): boolean {
    return this.hasEndedPlayback && this.playbackRate >= 0;
  }

  push(): void {
    this.syncOutput();
    this.handlers ??= this.listeners();
    const props = { ...this.props(), ...this.handlers };
    if (this.view == null) {
      if (this.currentSrc === "" && slots(this.element).tag === "audio") return;
      if (!hasFamily("media")) {
        if (!unlinked.isReported) {
          unlinked.isReported = true;
          try {
            useFamily("media");
          } catch (error) {
            report(error);
          }
        }
        return;
      }
      this.view = mountView(MediaView, this.element, props);
      if (this.view != null) released.register(this, this.view);
      return;
    }
    this.view.update(props);
  }

  sync(): void {
    const { element } = this;
    if (this.wasConnected && !element.isConnected) this.pause();
    this.wasConnected = element.isConnected;
    if (
      this.networkState === EMPTY &&
      element.isConnected &&
      hasSources(element)
    )
      this.select();
    if (this.view != null || element.isConnected) this.push();
  }

  resumeDeferred(): void {
    if (!this.isDeferred) return;
    this.isDeferred = false;
    this.networkState = LOADING;
    this.push();
  }

  assignObject(value: MediaStream | object | null): void {
    this.stream = value instanceof MediaStream ? value : null;
    this.handle = value instanceof MediaStream ? null : value;
    this.load();
  }

  load(isRequested = false): void {
    this.stopStream();
    this.ignoresPreloadNone = isRequested;
    this.isDeferred = false;
    this.generation += 1;
    for (let index = tasks.length - 1; index >= 0; index -= 1)
      if (tasks[index]?.media === this) tasks.splice(index, 1);
    this.settle(
      new DOMException(
        "The play() request was interrupted by a new load request. https://goo.gl/LdLk22",
        "AbortError",
      ),
    );
    if (this.networkState === LOADING || this.networkState === IDLE)
      this.queueEvent("abort");
    this.detachSource();
    if (this.networkState !== EMPTY) {
      this.queueEvent("emptied");
      this.currentSrc = "";
      this.candidate = null;
      this.candidates = null;
      this.networkState = EMPTY;
      this.readyState = NOTHING;
      this.nativeLevel = NOTHING;
      this.paused = true;
      this.seeking = false;
      this.position = 0;
      this.duration = NaN;
      this.buffered = [];
      this.seekable = [];
      this.videoWidth = 0;
      this.videoHeight = 0;
    }
    this.hasLoadedData = false;
    this.playbackRate = this.defaultPlaybackRate;
    this.error = null;
    this.canAutoplay = true;
    this.push();
    this.select();
  }

  async play(): Promise<void> {
    if (!this.isAllowed) {
      throw new DOMException(
        "play() failed because the user didn't interact with the document first. https://goo.gl/xX8pDD",
        "NotAllowedError",
      );
    }
    if (this.error?.code === MEDIA_ERR_SRC_NOT_SUPPORTED)
      throw new DOMException(
        "The element has no supported sources.",
        "NotSupportedError",
      );
    const promise = new Promise<void>((resolve, reject) => {
      this.waiters.push({ resolve, reject });
    });
    if (this.networkState === EMPTY) this.select();
    this.resumeDeferred();
    if (this.hasEnded) this.seek(0, true);
    this.canAutoplay = false;
    if (this.paused) {
      this.paused = false;
      this.hidePoster();
      this.stamp = performance.now();
      this.queueEvent("play");
      if (this.readyState <= CURRENT) this.queueEvent("waiting");
      else this.notifyPlaying();
    } else if (this.readyState >= FUTURE) {
      this.settle();
    }
    this.push();
    this.scheduleFrame();
    return promise;
  }

  pause(): void {
    if (this.networkState === EMPTY) this.select();
    this.canAutoplay = false;
    if (this.paused) return;
    this.freeze();
    this.paused = true;
    this.queueEvent("timeupdate");
    this.queueEvent("pause");
    this.settle(
      new DOMException(
        "The play() request was interrupted by a call to pause(). https://goo.gl/LdLk22",
        "AbortError",
      ),
    );
    this.push();
  }

  seek(time: number, isOwn: boolean): void {
    if (this.readyState === NOTHING) {
      this.startPosition = time;
      return;
    }
    const end = Number.isFinite(this.duration) ? this.duration : Infinity;
    const clamped = Math.max(0, Math.min(time, end));
    this.seeking = true;
    this.hidePoster();
    this.target = clamped;
    this.position = clamped;
    this.queueEvent("seeking");
    const previous = this.readyState;
    this.readyState = METADATA;
    if (previous >= FUTURE && !this.paused) this.queueEvent("waiting");
    if (this.source != null) this.hasNativeSeeked = this.view == null;
    if (isOwn) this.view?.methods.seek(clamped);
    this.push();
    this.sourceChanged();
  }

  setVolume(volume: number, isMuted: boolean): void {
    if (volume === this.volume && isMuted === this.muted) return;
    this.volume = volume;
    this.muted = isMuted;
    this.queueEvent("volumechange");
    this.push();
  }

  setRate(rate: number, isDefault: boolean): void {
    if (isDefault) {
      if (rate === this.defaultPlaybackRate) return;
      this.defaultPlaybackRate = rate;
    } else {
      if (rate === this.playbackRate) return;
      this.freeze();
      this.playbackRate = rate;
    }
    this.queueEvent("ratechange");
    this.push();
  }

  audioTap(): number {
    this.tap ??= tracks().audioSource?.(48_000, 2) ?? null;
    this.push();
    return this.tap?.[1] ?? 0;
  }

  frame(): Frame | null {
    if (this.readyState < CURRENT || this.view == null) return null;
    const found = this.view.methods.frame(this.frameImage);
    if (found == null || found.id <= 0) return null;
    this.frameImage = found.id;
    return found;
  }

  presenterOf(): Presenter {
    this.presenter ??= {
      element: this.element,
      present: (isActive) => {
        if (this.view == null) {
          if (isActive)
            pictureInPictureChanged(this.presenterOf(), false, 0, 0);
          return;
        }
        this.view.methods.pictureInPicture(isActive);
      },
    };
    return this.presenter;
  }

  async requestPictureInPicture(): Promise<PictureInPictureWindow> {
    checkAllowed(
      this.element,
      this.readyState,
      this.videoWidth > 0 || (this.stream?.getVideoTracks().length ?? 0) > 0,
    );
    return requestPictureInPicture(this.presenterOf());
  }

  leavePictureInPicture(): void {
    if (this.presenter != null) exitPictureInPictureOf(this.presenter);
  }

  quality(): VideoPlaybackQuality {
    const found = this.view?.methods.quality();
    return new VideoPlaybackQuality(
      QUALITY,
      found?.total ?? 0,
      found?.dropped ?? 0,
    );
  }

  dismiss(): void {
    if (!this.isPresenting) return;
    this.isPresenting = false;
    this.view?.methods.fullscreen(false);
  }

  requestFrame(callback: (now: number, metadata: object) => void): number {
    this.nextFrameCallback += 1;
    this.frameCallbacks.set(this.nextFrameCallback, held(callback));
    this.scheduleFrame();
    return this.nextFrameCallback;
  }

  cancelFrame(id: number): void {
    this.frameCallbacks.delete(id);
  }
}

function mediaOf(element: SNElement): Media {
  const found = states.get(element);
  if (found != null) return found;
  const created = new Media(element);
  states.set(element, created);
  return created;
}

function defineMedia(
  properties: Record<
    string,
    {
      get?: (media: Media) => unknown;
      set?: (media: Media, value: unknown) => void;
      value?: (media: Media, ...args: Array<never>) => unknown;
    }
  >,
): void {
  const descriptors: PropertyDescriptorMap = {};
  for (const [name, property] of Object.entries(properties)) {
    if (property.value != null) {
      const body = property.value;
      descriptors[name] = {
        configurable: true,
        writable: true,
        value(this: SNElement, ...args: Array<never>) {
          if (!isMedia(this)) throw new TypeError(`${name} is not a function`);
          return body(mediaOf(this), ...args);
        },
      };
      continue;
    }
    const { get, set } = property;
    descriptors[name] = {
      configurable: true,
      get(this: SNElement) {
        return get != null && isMedia(this) ? get(mediaOf(this)) : undefined;
      },
      set(this: SNElement, value: unknown) {
        if (set != null && isMedia(this)) set(mediaOf(this), value);
      },
    };
  }
  interfaces.define(descriptors);
}

function reflectBoolean(name: string): {
  get: (media: Media) => boolean;
  set: (media: Media, value: unknown) => void;
} {
  return {
    get: (media) => media.element.hasAttribute(name),
    set: (media, value) => {
      if (value === true || (value !== false && Boolean(value)))
        media.element.setAttribute(name, "");
      else media.element.removeAttribute(name);
    },
  };
}

function finite(value: unknown, method: string): number {
  const number = Number(value);
  if (!Number.isFinite(number))
    throw new TypeError(
      `Failed to set the '${method}' property on 'HTMLMediaElement': The provided double value is non-finite.`,
    );
  return number;
}

function defineConstants(): void {
  const type = interfaces.named("HTMLMediaElement");
  for (const target of [type, type.prototype])
    for (const [name, value] of Object.entries(CONSTANTS))
      Object.defineProperty(target, name, { value, enumerable: true });
}

function defineProperties(): void {
  defineConstants();
  defineMedia({
    networkState: { get: (media) => media.networkState },
    readyState: { get: (media) => media.readyState },
    error: { get: (media) => media.error },
    paused: { get: (media) => media.paused },
    ended: { get: (media) => media.hasEnded },
    seeking: { get: (media) => media.seeking },
    duration: { get: (media) => media.duration },
    buffered: { get: (media) => newTimeRanges(media.buffered) },
    seekable: { get: (media) => newTimeRanges(media.seekable) },
    played: { get: (media) => newTimeRanges(media.played) },
    videoWidth: { get: (media) => media.videoWidth },
    videoHeight: { get: (media) => media.videoHeight },
    srcObject: {
      get: (media) => media.stream ?? media.handle,
      set: (media, value) => {
        if (
          value !== null &&
          !(value instanceof MediaStream) &&
          handleLink(value) == null
        )
          throw new TypeError(
            "Failed to set the 'srcObject' property on 'HTMLMediaElement': The provided value is not of type '(MediaSourceHandle or MediaStream)'.",
          );
        media.assignObject(value as object | null);
      },
    },
    preload: {
      get: (media) => {
        if (media.stream != null) return "none";
        const value = media.element.getAttribute("preload");
        if (value == null) return "metadata";
        if (value === "") return "auto";
        const lower = value.toLowerCase();
        return ["none", "metadata", "auto"].includes(lower)
          ? lower
          : "metadata";
      },
      set: (media, value) =>
        media.element.setAttribute("preload", String(value)),
    },
    autoplay: reflectBoolean("autoplay"),
    loop: reflectBoolean("loop"),
    controls: reflectBoolean("controls"),
    defaultMuted: reflectBoolean("muted"),
    playsInline: reflectBoolean("playsinline"),
    poster: {
      get: (media) => {
        const poster = media.element.getAttribute("poster");
        return poster == null || poster === "" ? "" : resolved(poster);
      },
      set: (media, value) =>
        media.element.setAttribute("poster", String(value)),
    },
    currentTime: {
      get: (media) => media.currentTime,
      set: (media, value) => media.seek(finite(value, "currentTime"), true),
    },
    volume: {
      get: (media) => media.volume,
      set: (media, value) => {
        const volume = finite(value, "volume");
        if (volume < 0 || volume > 1)
          throw new DOMException(
            `Failed to set the 'volume' property on 'HTMLMediaElement': The volume provided (${volume}) is outside the range [0, 1].`,
            "IndexSizeError",
          );
        media.setVolume(volume, media.muted);
      },
    },
    muted: {
      get: (media) => media.muted,
      set: (media, value) => media.setVolume(media.volume, Boolean(value)),
    },
    playbackRate: {
      get: (media) => media.playbackRate,
      set: (media, value) =>
        media.setRate(finite(value, "playbackRate"), false),
    },
    defaultPlaybackRate: {
      get: (media) => media.defaultPlaybackRate,
      set: (media, value) =>
        media.setRate(finite(value, "defaultPlaybackRate"), true),
    },
    load: { value: (media) => media.load(true) },
    play: { value: async (media) => media.play() },
    pause: { value: (media) => media.pause() },
    textTracks: { get: (media) => textTracksOf(media.element) },
    addTextTrack: {
      value: (media, ...args: Array<unknown>) =>
        addTextTrackTo(media.element, args),
    },
    canPlayType: { value: (_media, type: string) => playability(type) },
    requestVideoFrameCallback: {
      value: (media, callback: (now: number, metadata: object) => void) =>
        media.requestFrame(callback),
    },
    cancelVideoFrameCallback: {
      value: (media, id: number) => media.cancelFrame(id),
    },
    getVideoPlaybackQuality: { value: (media) => media.quality() },
    webkitDecodedFrameCount: {
      get: (media) => media.quality().totalVideoFrames,
    },
    webkitDroppedFrameCount: {
      get: (media) => media.quality().droppedVideoFrames,
    },
    requestPictureInPicture: {
      value: async (media) => media.requestPictureInPicture(),
    },
  });
}

function Audio(src?: string): SNElement {
  const element = document.createElement("audio");
  element.setAttribute("preload", "auto");
  if (src !== undefined) element.setAttribute("src", src);
  return element;
}

Audio.prototype = interfaces.named("HTMLAudioElement").prototype;

export function installMedia(): void {
  if (installed.isDone) return;
  installed.isDone = true;
  defineProperties();
  installTextTracks();
  displayHooks.changed = (element) => states.get(element)?.push();
  mediaTaps.isMedia = (element) =>
    element instanceof SNElement && isMedia(element);
  mediaTaps.tap = (element) => mediaOf(element as SNElement).audioTap();
  installFullscreen();
  fullscreenExits.left = (element) => {
    states.get(element)?.dismiss();
  };
  addImageSource((value) => {
    if (!(value instanceof SNElement) || slots(value).tag !== "video") return;
    const frame = mediaOf(value).frame();
    return frame == null ? null : { kind: "image", ...frame };
  });
  watchAttributes("video", attributeChanged);
  watchAttributes("audio", attributeChanged);
  watchAttributes("source", (element, name) => {
    const { parent } = slots(element);
    if (name !== "src" || !(parent instanceof SNElement) || !isMedia(parent))
      return;
    const media = mediaOf(parent);
    if (media.networkState === EMPTY && !parent.hasAttribute("src"))
      media.load();
  });
  onFlush(syncMedia);
}

function dimensions(track: MediaStreamTrack): {
  width: number;
  height: number;
} {
  const { width, height } = track.getSettings();
  return {
    width: typeof width === "number" ? width : 0,
    height: typeof height === "number" ? height : 0,
  };
}

function hasSources(element: SNElement): boolean {
  return (
    states.get(element)?.stream != null ||
    states.get(element)?.handle != null ||
    childElements(element).some((child) => slots(child).tag === "source")
  );
}

function attributeChanged(element: SNElement, name: string): void {
  if (name === "src") {
    if (!element.hasAttribute("src")) return;
    const media = mediaOf(element);
    if (media.stream == null && media.handle == null) media.load();
    return;
  }
  const media = states.get(element);
  if (media == null) return;
  if (
    name === "disablepictureinpicture" &&
    element.hasAttribute("disablepictureinpicture")
  )
    media.leavePictureInPicture();
  if (name === "muted" && media.networkState === EMPTY)
    media.muted = element.hasAttribute("muted");
  if (
    name === "preload" &&
    element.getAttribute("preload")?.toLowerCase() !== "none"
  )
    media.resumeDeferred();
  media.push();
}

function syncMedia(): void {
  for (const elements of watched)
    for (const element of elements) {
      const media =
        states.get(element) ??
        (element.isConnected && hasSources(element) ? mediaOf(element) : null);
      media?.sync();
    }
}

export const mediaWindowGlobals = {
  Audio,
  MediaError,
  PictureInPictureEvent,
  PictureInPictureWindow,
  TimeRanges,
  VideoPlaybackQuality,
  ...textTrackInterfaces,
};
