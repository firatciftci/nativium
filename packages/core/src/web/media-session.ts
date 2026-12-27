import type {
  MediaSessionCommand,
  MediaSessionImage,
  MediaSessionState,
} from "./media-session.native.ts";
import { missingArguments } from "./events.ts";
import { idl, slotted } from "./idl.ts";
import { shownImage } from "./load.ts";
import Native from "./media-session.native.ts";

type Image = MediaSessionImage;

type Chapter = { title: string; startTime: number; artwork: Array<Image> };

type Metadata = {
  title: string;
  artist: string;
  album: string;
  artwork: Array<Image>;
  chapters: Array<ChapterInformation>;
  session: MediaSession | null;
};

type Position = { duration: number; position: number; rate: number };

type Session = {
  metadata: MediaMetadata | null;
  playbackState: string;
  handlers: Map<string, (details: object) => void>;
  position: (Position & { at: number }) | null;
};

type Controlled = Pick<
  HTMLMediaElement,
  | "paused"
  | "muted"
  | "volume"
  | "isConnected"
  | "ended"
  | "networkState"
  | "duration"
  | "currentTime"
  | "playbackRate"
  | "play"
  | "pause"
>;

const INTERNAL = Symbol("media session");
const ACTIONS = new Set([
  "play",
  "pause",
  "previoustrack",
  "nexttrack",
  "seekbackward",
  "seekforward",
  "skipad",
  "stop",
  "seekto",
  "togglemicrophone",
  "togglecamera",
  "hangup",
  "previousslide",
  "nextslide",
  "enterpictureinpicture",
]);
const STATES = new Set(["none", "paused", "playing"]);
const SCHEMES = new Set(["http:", "https:", "data:", "blob:"]);
const MAX_STRING = 4 * 1024;
const MAX_IMAGES = 10;
const MAX_TYPE = 2 * 127 + 1;
const DEFAULT_ACTIONS = ["play", "pause"];

const metadataSlots = slotted<Metadata>();
const chapterSlots = slotted<Chapter>();
const sessionSlots = slotted<Session>();
const state: {
  session: MediaSession | null;
  media: Controlled | null;
  isScheduled: boolean;
  isSubscribed: boolean;
} = { session: null, media: null, isScheduled: false, isSubscribed: false };

function illegal(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return (
    (typeof value === "object" && value != null) || typeof value === "function"
  );
}

function dictionary(
  value: unknown,
  type: string,
  prefix: string,
): Record<string, unknown> {
  if (value == null) return {};
  if (!isObject(value))
    throw new TypeError(
      `${prefix}The provided value is not of type '${type}'.`,
    );
  return value;
}

function isIterable(value: unknown): value is Iterable<unknown> {
  return (
    isObject(value) && typeof Reflect.get(value, Symbol.iterator) === "function"
  );
}

function sequence(value: unknown, prefix: string): Array<unknown> {
  if (!isIterable(value))
    throw new TypeError(
      `${prefix}The provided value cannot be converted to a sequence.`,
    );
  return [...value];
}

function images(value: unknown, prefix: string): Array<Image> {
  const read: Array<Image> = [];
  for (const item of sequence(value, prefix)) {
    if (item != null && !isObject(item))
      throw new TypeError(
        `${prefix}The provided value is not of type 'MediaImage'.`,
      );
    const image = item ?? {};
    const fields = { sizes: image.sizes, src: image.src, type: image.type };
    if (fields.src === undefined)
      throw new TypeError(
        `${prefix}Failed to read the 'src' property from 'MediaImage': Required member is undefined.`,
      );
    read.push({
      src: String(fields.src),
      sizes: fields.sizes === undefined ? "" : String(fields.sizes),
      type: fields.type === undefined ? "" : String(fields.type),
    });
  }
  return read;
}

function resolveImages(artwork: Array<Image>, prefix: string): Array<Image> {
  const resolved: Array<Image> = [];
  for (const image of artwork) {
    let href: string;
    try {
      href = new URL(image.src, document.baseURI).href;
    } catch {
      throw new TypeError(
        `${prefix}'${image.src}' can't be resolved to a valid URL.`,
      );
    }
    resolved.push({ ...image, src: href });
  }
  return resolved;
}

function frozenImages(artwork: Array<Image>): ReadonlyArray<Image> {
  return Object.freeze(
    artwork.map((image) =>
      Object.freeze({ sizes: image.sizes, src: image.src, type: image.type }),
    ),
  );
}

function restrictedDouble(
  value: unknown,
  member: string,
  prefix: string,
): number {
  const number = Number(value);
  if (!Number.isFinite(number))
    throw new TypeError(
      `${prefix}Failed to read the '${member}' property from 'MediaPositionState': The provided double value is non-finite.`,
    );
  return number;
}

export class ChapterInformation {
  constructor(...args: Array<unknown>) {
    if (args[0] !== INTERNAL) throw illegal("ChapterInformation");
    chapterSlots.slots.set(this, args[1] as Chapter);
  }

  get title(): string {
    return chapterSlots.slot(this).title;
  }

  get startTime(): number {
    return chapterSlots.slot(this).startTime;
  }

  get artwork(): ReadonlyArray<Image> {
    return frozenImages(chapterSlots.slot(this).artwork);
  }
}

idl(ChapterInformation);

function chapters(value: unknown, prefix: string): Array<ChapterInformation> {
  const read: Array<ChapterInformation> = [];
  for (const item of sequence(value, prefix)) {
    const init = dictionary(item, "ChapterInformationInit", prefix);
    const artwork =
      init.artwork === undefined ? [] : images(init.artwork, prefix);
    const startTime =
      init.startTime === undefined
        ? 0
        : restrictedDouble(init.startTime, "startTime", prefix);
    const title = init.title === undefined ? "" : String(init.title);
    read.push(
      new ChapterInformation(INTERNAL, {
        title,
        startTime,
        artwork: resolveImages(artwork, prefix),
      }),
    );
  }
  return read;
}

function metadataChanged(metadata: MediaMetadata): void {
  if (metadataSlots.slot(metadata).session != null) schedule();
}

export class MediaMetadata {
  constructor(...args: Array<unknown>) {
    const prefix = "Failed to construct 'MediaMetadata': ";
    const init = dictionary(args[0], "MediaMetadataInit", prefix);
    const album = init.album === undefined ? "" : String(init.album);
    const artist = init.artist === undefined ? "" : String(init.artist);
    const member = `${prefix}Failed to read the 'artwork' property from 'MediaMetadataInit': `;
    const artwork =
      init.artwork === undefined ? [] : images(init.artwork, member);
    const chapterInfo =
      init.chapterInfo === undefined
        ? []
        : chapters(
            init.chapterInfo,
            `${prefix}Failed to read the 'chapterInfo' property from 'MediaMetadataInit': `,
          );
    const title = init.title === undefined ? "" : String(init.title);
    metadataSlots.slots.set(this, {
      title,
      artist,
      album,
      artwork: resolveImages(artwork, prefix),
      chapters: chapterInfo,
      session: null,
    });
  }

  get title(): string {
    return metadataSlots.slot(this).title;
  }

  set title(value: string) {
    metadataSlots.slot(this).title = value;
    metadataChanged(this);
  }

  get artist(): string {
    return metadataSlots.slot(this).artist;
  }

  set artist(value: string) {
    metadataSlots.slot(this).artist = value;
    metadataChanged(this);
  }

  get album(): string {
    return metadataSlots.slot(this).album;
  }

  set album(value: string) {
    metadataSlots.slot(this).album = value;
    metadataChanged(this);
  }

  get artwork(): ReadonlyArray<Image> {
    return frozenImages(metadataSlots.slot(this).artwork);
  }

  set artwork(value: Iterable<Image>) {
    const slot = metadataSlots.slot(this);
    const prefix = "Failed to set the 'artwork' property on 'MediaMetadata': ";
    const artwork = resolveImages(images(value, prefix), prefix);
    if (artwork.length > 0) slot.artwork = artwork;
    metadataChanged(this);
  }

  get chapterInfo(): ReadonlyArray<ChapterInformation> {
    return Object.freeze([...metadataSlots.slot(this).chapters]);
  }
}

idl(MediaMetadata);

const shownArtwork = new WeakMap<Array<Image>, Array<Image>>();

function sanitized(artwork: Array<Image>): Array<Image> {
  const known = shownArtwork.get(artwork);
  if (known != null) return known;
  const kept: Array<Image> = [];
  for (const image of artwork) {
    if (kept.length === MAX_IMAGES) break;
    let scheme = "";
    try {
      scheme = new URL(image.src).protocol;
    } catch {
      continue;
    }
    if (!SCHEMES.has(scheme) || shownImage(image.src) === "") continue;
    kept.push({ ...image, type: image.type.slice(0, MAX_TYPE) });
  }
  shownArtwork.set(artwork, kept);
  return kept;
}

function isAudible(media: Controlled): boolean {
  return !media.paused && !media.muted && media.volume > 0;
}

function controlled(): Controlled | null {
  const { media } = state;
  if (
    media == null ||
    !media.isConnected ||
    media.ended ||
    media.networkState === 0
  )
    return null;
  return media;
}

function position(session: Session, media: Controlled): Position | null {
  if (session.position != null) {
    const { duration, position: start, rate, at } = session.position;
    const isPlaying = session.playbackState === "playing" || !media.paused;
    const elapsed = isPlaying ? ((performance.now() - at) / 1000) * rate : 0;
    return {
      duration,
      position: Math.min(Math.max(start + elapsed, 0), duration),
      rate,
    };
  }
  if (!Number.isFinite(media.duration) && media.duration !== Infinity)
    return null;
  return {
    duration: media.duration,
    position: media.currentTime,
    rate: media.playbackRate,
  };
}

function snapshot(): MediaSessionState {
  const session =
    state.session == null ? null : sessionSlots.slot(state.session);
  const media = controlled();
  const inactive: MediaSessionState = {
    isActive: false,
    isPlaying: false,
    title: "",
    artist: "",
    album: "",
    artwork: [],
    actions: [],
    duration: -1,
    position: 0,
    rate: 1,
  };
  if (session == null || media == null) return inactive;
  const metadata =
    session.metadata == null ? null : metadataSlots.slot(session.metadata);
  const actions = new Set(DEFAULT_ACTIONS);
  for (const action of session.handlers.keys()) actions.add(action);
  const isPlaying =
    session.playbackState === "none"
      ? !media.paused
      : session.playbackState === "playing";
  const known = position(session, media);
  return {
    isActive: true,
    isPlaying,
    title: (metadata?.title ?? document.title).slice(0, MAX_STRING),
    artist: (metadata?.artist ?? "").slice(0, MAX_STRING),
    album: (metadata?.album ?? "").slice(0, MAX_STRING),
    artwork: sanitized(metadata?.artwork ?? []),
    actions: [...actions],
    duration: known == null ? -1 : known.duration,
    position: known?.position ?? 0,
    rate: known?.rate ?? 1,
  };
}

function schedule(): void {
  if (state.isScheduled || !Native.supported) return;
  state.isScheduled = true;
  setTimeout(() => {
    state.isScheduled = false;
    Native.update(snapshot());
  }, 0);
}

function perform(command: MediaSessionCommand): void {
  const session =
    state.session == null ? null : sessionSlots.slot(state.session);
  if (session == null) return;
  const { action } = command;
  const handler = session.handlers.get(action);
  if (handler != null) {
    const details: Record<string, unknown> = { action };
    if (action === "seekto") details.seekTime = command.seekTime;
    if (
      (action === "seekbackward" || action === "seekforward") &&
      command.seekOffset > 0
    )
      details.seekOffset = command.seekOffset;
    handler.call(state.session, details);
    return;
  }
  const media = controlled();
  if (media == null) return;
  if (action === "play") void media.play().catch(() => {});
  else if (action === "pause") media.pause();
}

function subscribe(): void {
  if (state.isSubscribed || !Native.supported) return;
  state.isSubscribed = true;
  Native.on("action", perform);
}

export class MediaSession {
  constructor(...args: Array<unknown>) {
    if (args[0] !== INTERNAL) throw illegal("MediaSession");
    sessionSlots.slots.set(this, {
      metadata: null,
      playbackState: "none",
      handlers: new Map(),
      position: null,
    });
  }

  get metadata(): MediaMetadata | null {
    return sessionSlots.slot(this).metadata;
  }

  set metadata(value: MediaMetadata | null) {
    if (value != null && !metadataSlots.slots.has(value))
      throw new TypeError(
        "Failed to set the 'metadata' property on 'MediaSession': Failed to convert value to 'MediaMetadata'.",
      );
    const slot = sessionSlots.slot(this);
    const next = value ?? null;
    if (next != null) metadataSlots.slot(next).session = this;
    if (slot.metadata != null && slot.metadata !== next)
      metadataSlots.slot(slot.metadata).session = null;
    slot.metadata = next;
    schedule();
  }

  get playbackState(): string {
    return sessionSlots.slot(this).playbackState;
  }

  set playbackState(value: string) {
    const text = value;
    if (!STATES.has(text)) return;
    sessionSlots.slot(this).playbackState = text;
    schedule();
  }

  setActionHandler(...args: Array<unknown>): void {
    if (args.length < 2)
      throw missingArguments(
        "MediaSession",
        2,
        args.length,
        "setActionHandler",
      );
    const prefix = "Failed to execute 'setActionHandler' on 'MediaSession': ";
    const action = String(args[0]);
    if (!ACTIONS.has(action))
      throw new TypeError(
        `${prefix}The provided value '${action}' is not a valid enum value of type MediaSessionAction.`,
      );
    const handler = args[1];
    if (handler != null && typeof handler !== "function")
      throw new TypeError(`${prefix}parameter 2 is not of type 'Function'.`);
    const slot = sessionSlots.slot(this);
    if (handler == null) slot.handlers.delete(action);
    else slot.handlers.set(action, handler as (details: object) => void);
    subscribe();
    schedule();
  }

  setPositionState(...args: Array<unknown>): void {
    const slot = sessionSlots.slot(this);
    const prefix = "Failed to execute 'setPositionState' on 'MediaSession': ";
    const init = dictionary(args[0], "MediaPositionState", prefix);
    const duration =
      init.duration === undefined ? undefined : Number(init.duration);
    const rate =
      init.playbackRate === undefined
        ? undefined
        : restrictedDouble(init.playbackRate, "playbackRate", prefix);
    const at =
      init.position === undefined
        ? undefined
        : restrictedDouble(init.position, "position", prefix);
    if (duration === undefined && rate === undefined && at === undefined) {
      slot.position = null;
      schedule();
      return;
    }
    if (duration === undefined)
      throw new TypeError(`${prefix}The duration must be provided.`);
    if (Number.isNaN(duration))
      throw new TypeError(`${prefix}The provided duration cannot be NaN.`);
    if (duration < 0)
      throw new TypeError(
        `${prefix}The provided duration cannot be less than zero.`,
      );
    if (at != null && at < 0)
      throw new TypeError(
        `${prefix}The provided position cannot be less than zero.`,
      );
    if (at != null && at > duration)
      throw new TypeError(
        `${prefix}The provided position cannot be greater than the duration.`,
      );
    if (rate === 0)
      throw new TypeError(
        `${prefix}The provided playbackRate cannot be equal to zero.`,
      );
    slot.position = {
      duration,
      position: at ?? 0,
      rate: rate ?? 1,
      at: performance.now(),
    };
    schedule();
  }

  async setMicrophoneActive(...args: Array<unknown>): Promise<void> {
    sessionSlots.slot(this);
    if (args.length === 0)
      throw missingArguments("MediaSession", 1, 0, "setMicrophoneActive");
  }

  async setCameraActive(...args: Array<unknown>): Promise<void> {
    sessionSlots.slot(this);
    if (args.length === 0)
      throw missingArguments("MediaSession", 1, 0, "setCameraActive");
  }
}

idl(MediaSession);
for (const [name, length] of [
  ["setActionHandler", 2],
  ["setMicrophoneActive", 1],
  ["setCameraActive", 1],
] as const)
  Object.defineProperty(Reflect.get(MediaSession.prototype, name), "length", {
    value: length,
  });

function isControlled(value: object): value is Controlled {
  return "paused" in value && typeof Reflect.get(value, "play") === "function";
}

export function mediaPlaybackChanged(media: object, type: string): void {
  if (!isControlled(media)) return;
  if ((type === "playing" || type === "volumechange") && isAudible(media))
    state.media = media;
  if (state.media !== media) return;
  subscribe();
  schedule();
}

export function installMediaSession(): Record<string, unknown> {
  const session = new MediaSession(INTERNAL);
  state.session = session;
  state.media = null;
  state.isScheduled = false;
  state.isSubscribed = false;
  return {
    get mediaSession() {
      return session;
    },
  };
}

export const mediaSessionInterfaces = {
  ChapterInformation,
  MediaMetadata,
  MediaSession,
};
