import type { SNElement, SNFragment } from "#renderer";
import {
  childElements,
  createInstruction,
  document,
  interfaces,
  onFlush,
  slots,
  textQuery,
  watchAttributes,
  watchElements,
} from "#renderer";
import {
  DOMException,
  Event,
  EventTarget,
  missingArguments,
  withEventHandlers,
} from "#web/events";
import { dropAnswer, Request } from "#web/fetch";
import { idl, slotted } from "#web/idl";
import { guardedFetch } from "#web/load";
import { elementPolicies } from "./csp.ts";
import { isIndex } from "./lists.ts";

type Mode = "disabled" | "hidden" | "showing";
type Kind = "subtitles" | "captions" | "descriptions" | "chapters" | "metadata";

type CueState = {
  id: string;
  start: number;
  end: number;
  pauseOnExit: boolean;
  track: TextTrack | null;
  text: string;
  align: string;
  line: number | "auto";
  position: number | "auto";
  size: number;
  vertical: string;
  snapToLines: boolean;
  lineAlign: string;
  positionAlign: string;
  isActive: boolean;
};

export type CueRun = {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  through: boolean;
  color: Array<number>;
  background: Array<number>;
  size: number;
  family: string;
  shadows: Array<CueShadow>;
};

type CueShadow = { x: number; y: number; blur: number; color: Array<number> };

export type CueOutline = {
  start: number;
  end: number;
  width: number;
  offset: number;
  style: string;
  color: Array<number>;
};

type CueNode = {
  tag: string;
  classes: Array<string>;
  voice?: string;
  lang: string;
};

type CueStyle = {
  color: Array<number>;
  background: Array<number>;
  size: number;
  weight: number;
  italic: boolean;
  underline: boolean;
  through: boolean;
  family: string;
  shadows: Array<CueShadow>;
  outlines: Array<Omit<CueOutline, "start" | "end"> | null>;
};

export type CueBox = {
  runs: Array<CueRun>;
  outlines: Array<CueOutline>;
  left: number;
  width: number;
  textAlign: string;
  line: number;
  snapToLines: boolean;
  lineAlign: string;
};

type TrackState = {
  kind: Kind;
  label: string;
  language: string;
  mode: Mode;
  cues: Array<TextTrackCue>;
  element: SNElement | null;
  media: SNElement | null;
  readyState: number;
  isConfigured: boolean;
  loaded: string | null;
};

type MediaTracks = {
  added: Array<TextTrack>;
  listed: Array<TextTrack>;
  list: TextTrackList;
  active: Array<TextTrackCue>;
  lastTime: number;
  lastSeek: number;
  timer: ReturnType<typeof setTimeout> | null;
};

const INTERNAL = Symbol("text tracks");
const KINDS = new Set([
  "subtitles",
  "captions",
  "descriptions",
  "chapters",
  "metadata",
]);
const MODES = new Set(["disabled", "hidden", "showing"]);
const ALIGNS = new Set(["start", "center", "end", "left", "right"]);
const TAGS = new Map([
  ["c", "span"],
  ["v", "span"],
  ["lang", "span"],
  ["b", "b"],
  ["i", "i"],
  ["u", "u"],
  ["ruby", "ruby"],
  ["rt", "rt"],
]);
const ENTITIES = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["lrm", "\u{200E}"],
  ["rlm", "\u{200F}"],
  ["nbsp", "\u{A0}"],
  ["quot", '"'],
  ["apos", "'"],
]);
const CUE_TOKEN = /<([^>]*)>?|[^<]+/gu;
const NONE = 0;
const LOADING = 1;
const LOADED = 2;
const ERROR = 3;

const cueSlots = slotted<CueState>();
const trackSlots = slotted<TrackState>();
const listSlots = slotted<() => Array<unknown>>();
const trackEvents = slotted<{ track: TextTrack | null }>();
const mediaTracks = new WeakMap<SNElement, MediaTracks>();
const elementTracks = new WeakMap<SNElement, TextTrack>();
const watchedTracks = watchElements("track");
const installed = { isDone: false };

export const displayHooks: { changed: ((media: SNElement) => void) | null } = {
  changed: null,
};

function illegal(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

function queue(run: () => void): void {
  setTimeout(run, 0);
}

function indexed<T extends object>(target: T, items: () => Array<unknown>): T {
  const proxy: T = new Proxy(target, {
    get(target, key) {
      if (isIndex(key)) return items()[Number(key)];
      return Reflect.get(target, key, proxy) as unknown;
    },
    has(target, key) {
      if (isIndex(key)) return Number(key) < items().length;
      return Reflect.has(target, key);
    },
    set(target, key, value): boolean {
      if (isIndex(key)) return false;
      return Reflect.set(target, key, value, proxy);
    },
    defineProperty(target, key, descriptor) {
      if (isIndex(key)) return false;
      return Reflect.defineProperty(target, key, descriptor);
    },
    ownKeys(target) {
      return [
        ...items().map((_, index) => String(index)),
        ...Reflect.ownKeys(target),
      ];
    },
    getOwnPropertyDescriptor(target, key) {
      if (!isIndex(key)) return Reflect.getOwnPropertyDescriptor(target, key);
      const item = items()[Number(key)];
      return item === undefined
        ? undefined
        : {
            value: item,
            writable: false,
            enumerable: true,
            configurable: true,
          };
    },
  });
  listSlots.slots.set(proxy, items);
  return proxy;
}

function finiteTime(value: unknown, context: string): number {
  const number = Number(value);
  if (!Number.isFinite(number))
    throw new TypeError(`${context}: The provided double value is non-finite.`);
  return number;
}

function endTime(value: unknown, context: string): number {
  const number = Number(value);
  if (Number.isNaN(number) || number === -Infinity)
    throw new TypeError(
      `${context}: The endTime is ${Number.isNaN(number) ? "not a number" : "infinite"}.`,
    );
  return number;
}

function percentage(value: unknown, name: string): number {
  const number = Number(value);
  const context = `Failed to set the '${name}' property on 'VTTCue'`;
  if (!Number.isFinite(number))
    throw new TypeError(`${context}: The provided double value is non-finite.`);
  if (number < 0 || number > 100)
    throw new DOMException(
      `${context}: The value provided (${number}) is outside the range [0, 100].`,
      "IndexSizeError",
    );
  return number;
}

function autoKeyword(value: unknown, name: string): void {
  if (typeof value === "string" && value !== "auto")
    throw new TypeError(
      `Failed to set the '${name}' property on 'VTTCue': The provided value '${value}' is not a valid enum value of type AutoKeyword.`,
    );
}

function autoOrNumber(value: unknown, name: string): number | "auto" {
  autoKeyword(value, name);
  if (value === "auto") return "auto";
  const context = `Failed to set the '${name}' property on 'VTTCue'`;
  if (typeof value === "string")
    throw new TypeError(
      `${context}: The provided value '${value}' is not a valid enum value of type AutoKeyword.`,
    );
  const number = Number(value);
  if (!Number.isFinite(number))
    throw new TypeError(`${context}: The provided double value is non-finite.`);
  return number;
}

function cueChanged(cue: TextTrackCue): void {
  const { track } = cueSlots.slot(cue);
  if (track == null) return;
  sortCues(trackSlots.slot(track).cues);
  const { media } = trackSlots.slot(track);
  if (media == null) return;
  timeMarchesOn(media);
  if (cueSlots.slot(cue).isActive) displayHooks.changed?.(media);
}

export class TextTrackCue extends EventTarget {
  declare onenter: ((event: Event) => void) | null;
  declare onexit: ((event: Event) => void) | null;

  constructor(...args: Array<unknown>) {
    super();
    if (args[0] !== INTERNAL || !(args[1] instanceof Object))
      throw illegal("TextTrackCue");
    cueSlots.slots.set(this, args[1] as CueState);
  }

  get track(): TextTrack | null {
    return cueSlots.slot(this).track;
  }

  get id(): string {
    return cueSlots.slot(this).id;
  }

  set id(value: unknown) {
    cueSlots.slot(this).id = String(value);
  }

  get startTime(): number {
    return cueSlots.slot(this).start;
  }

  set startTime(value: number) {
    const slot = cueSlots.slot(this);
    slot.start = finiteTime(
      value,
      "Failed to set the 'startTime' property on 'TextTrackCue'",
    );
    cueChanged(this);
  }

  get endTime(): number {
    return cueSlots.slot(this).end;
  }

  set endTime(value: number) {
    const slot = cueSlots.slot(this);
    slot.end = endTime(
      value,
      "Failed to set the 'endTime' property on 'TextTrackCue'",
    );
    cueChanged(this);
  }

  get pauseOnExit(): boolean {
    return cueSlots.slot(this).pauseOnExit;
  }

  set pauseOnExit(value: unknown) {
    cueSlots.slot(this).pauseOnExit = Boolean(value);
  }
}

withEventHandlers(TextTrackCue, ["enter", "exit"]);
idl(TextTrackCue);

export class VTTCue extends TextTrackCue {
  constructor(...args: Array<unknown>) {
    if (args.length < 3) throw missingArguments("VTTCue", 3, args.length);
    const start = finiteTime(args[0], "Failed to construct 'VTTCue'");
    const end = endTime(args[1], "Failed to construct 'VTTCue'");
    super(INTERNAL, {
      id: "",
      start,
      end,
      pauseOnExit: false,
      track: null,
      text: String(args[2]),
      align: "center",
      line: "auto",
      position: "auto",
      size: 100,
      vertical: "",
      snapToLines: true,
      lineAlign: "start",
      positionAlign: "auto",
      isActive: false,
    });
  }

  get text(): string {
    return cueSlots.slot(this).text;
  }

  set text(value: unknown) {
    cueSlots.slot(this).text = String(value);
    cueChanged(this);
  }

  get align(): string {
    return cueSlots.slot(this).align;
  }

  set align(value: unknown) {
    const text = String(value);
    if (ALIGNS.has(text)) cueSlots.slot(this).align = text;
    cueChanged(this);
  }

  get line(): number | "auto" {
    return cueSlots.slot(this).line;
  }

  set line(value: number | "auto") {
    cueSlots.slot(this).line = autoOrNumber(value, "line");
    cueChanged(this);
  }

  get position(): number | "auto" {
    return cueSlots.slot(this).position;
  }

  set position(value: number | "auto") {
    autoKeyword(value, "position");
    const next = value === "auto" ? "auto" : percentage(value, "position");
    cueSlots.slot(this).position = next;
    cueChanged(this);
  }

  get size(): number {
    return cueSlots.slot(this).size;
  }

  set size(value: number) {
    cueSlots.slot(this).size = percentage(value, "size");
    cueChanged(this);
  }

  get vertical(): string {
    return cueSlots.slot(this).vertical;
  }

  set vertical(value: unknown) {
    const text = String(value);
    if (["", "rl", "lr"].includes(text)) cueSlots.slot(this).vertical = text;
    cueChanged(this);
  }

  get snapToLines(): boolean {
    return cueSlots.slot(this).snapToLines;
  }

  set snapToLines(value: unknown) {
    cueSlots.slot(this).snapToLines = Boolean(value);
    cueChanged(this);
  }

  getCueAsHTML(): SNFragment {
    return cueFragment(cueSlots.slot(this).text);
  }
}

Object.defineProperty(VTTCue, "length", { value: 3 });
idl(VTTCue);

export class TextTrackCueList {
  readonly [index: number]: TextTrackCue;

  constructor(...args: Array<unknown>) {
    if (args[0] !== INTERNAL) throw illegal("TextTrackCueList");
  }

  get length(): number {
    return listSlots.slot(this)().length;
  }

  getCueById(id: unknown): TextTrackCue | null {
    const wanted = String(id);
    const items = listSlots.slot(this)();
    for (const cue of items)
      if (cue instanceof TextTrackCue && cue.id === wanted) return cue;
    return null;
  }

  *[Symbol.iterator](): Iterator<TextTrackCue> {
    const items = listSlots.slot(this)();
    for (const cue of items) if (cue instanceof TextTrackCue) yield cue;
  }
}

idl(TextTrackCueList);

function sortCues(cues: Array<TextTrackCue>): void {
  const order = new Map(cues.map((cue, index) => [cue, index]));
  cues.sort((a, b) => {
    const left = cueSlots.slot(a);
    const right = cueSlots.slot(b);
    if (left.start !== right.start) return left.start - right.start;
    if (left.end !== right.end) return right.end - left.end;
    return (order.get(a) ?? 0) - (order.get(b) ?? 0);
  });
}

const cueLists = new WeakMap<
  TextTrack,
  { cues: TextTrackCueList; active: TextTrackCueList }
>();

export class TextTrack extends EventTarget {
  declare oncuechange: ((event: Event) => void) | null;

  constructor(...args: Array<unknown>) {
    super();
    if (args[0] !== INTERNAL || !(args[1] instanceof Object))
      throw illegal("TextTrack");
    const slot = args[1] as TrackState;
    trackSlots.slots.set(this, slot);
    cueLists.set(this, {
      cues: indexed(new TextTrackCueList(INTERNAL), () => slot.cues),
      active: indexed(new TextTrackCueList(INTERNAL), () =>
        slot.cues.filter((cue) => cueSlots.slot(cue).isActive),
      ),
    });
  }

  get kind(): string {
    const { element, kind } = trackSlots.slot(this);
    return element == null ? kind : trackKind(element);
  }

  get label(): string {
    const { element, label } = trackSlots.slot(this);
    return element == null ? label : (element.getAttribute("label") ?? "");
  }

  get language(): string {
    const { element, language } = trackSlots.slot(this);
    return element == null ? language : (element.getAttribute("srclang") ?? "");
  }

  get id(): string {
    return trackSlots.slot(this).element?.getAttribute("id") ?? "";
  }

  get mode(): string {
    return trackSlots.slot(this).mode;
  }

  set mode(value: unknown) {
    const text = String(value);
    if (MODES.has(text)) setMode(this, text as Mode);
  }

  get cues(): TextTrackCueList | null {
    return trackSlots.slot(this).mode === "disabled"
      ? null
      : (cueLists.get(this)?.cues ?? null);
  }

  get activeCues(): TextTrackCueList | null {
    return trackSlots.slot(this).mode === "disabled"
      ? null
      : (cueLists.get(this)?.active ?? null);
  }

  addCue(cue: TextTrackCue): void {
    if (!(cue instanceof TextTrackCue))
      throw new TypeError(
        "Failed to execute 'addCue' on 'TextTrack': parameter 1 is not of type 'TextTrackCue'.",
      );
    const slot = cueSlots.slot(cue);
    if (slot.track != null) slot.track.removeCue(cue);
    slot.track = this;
    const { cues, media } = trackSlots.slot(this);
    cues.push(cue);
    sortCues(cues);
    if (media != null) timeMarchesOn(media);
  }

  removeCue(cue: TextTrackCue): void {
    if (!(cue instanceof TextTrackCue))
      throw new TypeError(
        "Failed to execute 'removeCue' on 'TextTrack': parameter 1 is not of type 'TextTrackCue'.",
      );
    const { cues, media } = trackSlots.slot(this);
    const index = cues.indexOf(cue);
    if (index === -1)
      throw new DOMException(
        "Failed to execute 'removeCue' on 'TextTrack': The specified cue is not listed in the TextTrack's list of cues.",
        "NotFoundError",
      );
    cues.splice(index, 1);
    const slot = cueSlots.slot(cue);
    slot.track = null;
    const wasActive = slot.isActive;
    slot.isActive = false;
    if (media == null) return;
    const state = mediaTracks.get(media);
    if (state != null && wasActive)
      state.active = state.active.filter((active) => active !== cue);
    timeMarchesOn(media);
  }
}

withEventHandlers(TextTrack, ["cuechange"]);
idl(TextTrack);

export class TextTrackList extends EventTarget {
  readonly [index: number]: TextTrack;
  declare onchange: ((event: Event) => void) | null;
  declare onaddtrack: ((event: Event) => void) | null;
  declare onremovetrack: ((event: Event) => void) | null;

  constructor(...args: Array<unknown>) {
    super();
    if (args[0] !== INTERNAL) throw illegal("TextTrackList");
  }

  get length(): number {
    return listSlots.slot(this)().length;
  }

  getTrackById(id: unknown): TextTrack | null {
    const wanted = String(id);
    const items = listSlots.slot(this)();
    for (const track of items)
      if (track instanceof TextTrack && track.id === wanted) return track;
    return null;
  }

  *[Symbol.iterator](): Iterator<TextTrack> {
    const items = listSlots.slot(this)();
    for (const track of items) if (track instanceof TextTrack) yield track;
  }
}

withEventHandlers(TextTrackList, ["change", "addtrack", "removetrack"]);
idl(TextTrackList);

export class TrackEvent extends Event {
  constructor(
    type: string,
    init: ({ track?: unknown } & EventInit) | null = {},
  ) {
    if (arguments.length === 0) throw missingArguments("TrackEvent", 1, 0);
    const track: unknown = init?.track;
    if (track != null && !(track instanceof TextTrack))
      throw new TypeError(
        "Failed to construct 'TrackEvent': Failed to read the 'track' property from 'TrackEventInit': The provided value is not of type '(AudioTrack or TextTrack or VideoTrack)'.",
      );
    super(type, init ?? {});
    trackEvents.slots.set(this, { track: track ?? null });
  }

  get track(): TextTrack | null {
    return trackEvents.slot(this).track;
  }
}

idl(TrackEvent);

function trackKind(element: SNElement): Kind {
  const value = (element.getAttribute("kind") ?? "").toLowerCase();
  if (element.getAttribute("kind") == null) return "subtitles";
  return KINDS.has(value) ? (value as Kind) : "metadata";
}

function newTrack(
  state: Omit<TrackState, "cues" | "readyState" | "isConfigured" | "loaded">,
): TextTrack {
  return new TextTrack(INTERNAL, {
    ...state,
    cues: [],
    readyState: NONE,
    isConfigured: false,
    loaded: null,
  });
}

function trackOf(element: SNElement): TextTrack {
  const found = elementTracks.get(element);
  if (found != null) return found;
  const track = newTrack({
    kind: "subtitles",
    label: "",
    language: "",
    mode: "disabled",
    element,
    media: null,
  });
  elementTracks.set(element, track);
  return track;
}

function isMedia(element: unknown): element is SNElement {
  if (element == null || typeof element !== "object") return false;
  const { tag } = slots(element as SNElement);
  return tag === "video" || tag === "audio";
}

function mediaNumber(media: SNElement, name: string): number {
  return Number(Reflect.get(media, name));
}

function isPaused(media: SNElement): boolean {
  return Reflect.get(media, "paused") !== false;
}

function pauseMedia(media: SNElement): void {
  const pause: unknown = Reflect.get(media, "pause");
  if (typeof pause === "function") Reflect.apply(pause, media, []);
}

function tracksFor(media: SNElement): MediaTracks {
  const found = mediaTracks.get(media);
  if (found != null) return found;
  const state: MediaTracks = {
    added: [],
    listed: [],
    list: new TextTrackList(INTERNAL),
    active: [],
    lastTime: -1,
    lastSeek: 0,
    timer: null,
  };
  state.list = indexed(state.list, () => currentTracks(media, state));
  mediaTracks.set(media, state);
  return state;
}

function currentTracks(media: SNElement, state: MediaTracks): Array<TextTrack> {
  const tracks: Array<TextTrack> = [];
  for (const child of childElements(media))
    if (slots(child).tag === "track") tracks.push(trackOf(child));
  tracks.push(...state.added);
  return tracks;
}

function setMode(track: TextTrack, mode: Mode): void {
  const slot = trackSlots.slot(track);
  if (slot.mode === mode) return;
  const wasDisabled = slot.mode === "disabled";
  slot.mode = mode;
  slot.isConfigured = true;
  const { media } = slot;
  if (mode === "disabled")
    for (const cue of slot.cues) cueSlots.slot(cue).isActive = false;
  if (media != null) {
    const state = tracksFor(media);
    if (mode === "disabled")
      state.active = state.active.filter(
        (cue) => cueSlots.slot(cue).track !== track,
      );
    queue(() => state.list.dispatchEvent(new Event("change")));
  }
  if (wasDisabled && slot.element != null) startLoad(track);
  if (media == null) return;
  timeMarchesOn(media);
  displayHooks.changed?.(media);
}

function startLoad(track: TextTrack): void {
  const slot = trackSlots.slot(track);
  const { element } = slot;
  if (element == null || slot.media == null || slot.mode === "disabled") return;
  const source = element.getAttribute("src") ?? "";
  if (source === "" || slot.loaded === source) return;
  slot.loaded = source;
  slot.readyState = LOADING;
  const url = Reflect.get(element, "src");
  const policies = elementPolicies(element);
  const cors = slot.media.getAttribute("crossorigin")?.toLowerCase();
  queue(() => {
    const request = new Request(url, {
      mode: cors == null ? "same-origin" : "cors",
      credentials: cors === "use-credentials" ? "include" : "same-origin",
    });
    void guardedFetch(request, { policies, directive: "media-src" })
      .then(async (response) => {
        if (!response.ok) {
          dropAnswer(response);
          throw new TypeError("failed");
        }
        return response.text();
      })
      .then((text) => {
        if (slot.loaded !== source) return;
        const cues = parseVTT(text);
        if (cues == null) throw new TypeError("not WebVTT");
        for (const cue of slot.cues) cueSlots.slot(cue).track = null;
        slot.cues = [];
        for (const cue of cues) {
          cueSlots.slot(cue).track = track;
          slot.cues.push(cue);
        }
        sortCues(slot.cues);
        slot.readyState = LOADED;
        element.dispatchEvent(new Event("load"));
        if (slot.media != null) timeMarchesOn(slot.media);
      })
      .catch(() => {
        if (slot.loaded !== source) return;
        slot.readyState = ERROR;
        element.dispatchEvent(new Event("error"));
      });
  });
}

function addTextTrack(media: SNElement, args: Array<unknown>): TextTrack {
  if (args.length === 0)
    throw missingArguments("HTMLMediaElement", 1, 0, "addTextTrack");
  const kind = String(args[0]);
  if (!KINDS.has(kind))
    throw new TypeError(
      `Failed to execute 'addTextTrack' on 'HTMLMediaElement': The provided value '${kind}' is not a valid enum value of type TextTrackKind.`,
    );
  const state = tracksFor(media);
  const track = newTrack({
    kind: kind as Kind,
    label: args[1] === undefined ? "" : String(args[1]),
    language: args[2] === undefined ? "" : String(args[2]),
    mode: "disabled",
    element: null,
    media,
  });
  state.added.push(track);
  state.listed.push(track);
  queue(() => state.list.dispatchEvent(new TrackEvent("addtrack", { track })));
  setMode(track, "hidden");
  return track;
}

function reconcile(media: SNElement, state: MediaTracks): void {
  const current = currentTracks(media, state);
  const added = current.filter((track) => !state.listed.includes(track));
  const removed = state.listed.filter((track) => !current.includes(track));
  if (added.length === 0 && removed.length === 0) return;
  state.listed = current;
  for (const track of removed) {
    const slot = trackSlots.slot(track);
    for (const cue of slot.cues) cueSlots.slot(cue).isActive = false;
    state.active = state.active.filter(
      (cue) => cueSlots.slot(cue).track !== track,
    );
    slot.media = null;
    queue(() =>
      state.list.dispatchEvent(new TrackEvent("removetrack", { track })),
    );
  }
  for (const track of added) {
    trackSlots.slot(track).media = media;
    startLoad(track);
    queue(() =>
      state.list.dispatchEvent(new TrackEvent("addtrack", { track })),
    );
  }
  if (added.length > 0) queue(() => selectTracks(media, state));
  timeMarchesOn(media);
}

function isDefaultTrack(track: TextTrack): boolean {
  return trackSlots.slot(track).element?.hasAttribute("default") === true;
}

function selectGroup(group: string, tracks: Array<TextTrack>): void {
  const fresh = tracks.filter((track) => !trackSlots.slot(track).isConfigured);
  if (group === "metadata") {
    for (const track of fresh)
      if (track.mode === "disabled" && isDefaultTrack(track))
        setMode(track, "hidden");
    return;
  }
  if (tracks.some((track) => track.mode === "showing")) return;
  const chosen = fresh.find((track) => isDefaultTrack(track));
  if (chosen != null) setMode(chosen, "showing");
}

function selectTracks(media: SNElement, state: MediaTracks): void {
  const groups = new Map<string, Array<TextTrack>>();
  for (const track of currentTracks(media, state)) {
    const group = track.kind === "captions" ? "subtitles" : track.kind;
    groups.set(group, [...(groups.get(group) ?? []), track]);
  }
  for (const [group, tracks] of groups) selectGroup(group, tracks);
}

function connected(element: SNElement): void {
  const parent = slots(element).parent;
  if (!isMedia(parent)) return;
  reconcile(parent, tracksFor(parent));
}

function syncTracks(): void {
  for (const element of watchedTracks) connected(element);
  for (const element of watchedTracks) {
    const track = elementTracks.get(element);
    const slot = track == null ? null : trackSlots.slot(track);
    if (slot?.media == null) continue;
    const parent = slots(element).parent;
    if (parent !== slot.media) reconcile(slot.media, tracksFor(slot.media));
  }
}

type CueTask = [number, TextTrackCue, boolean];

function isMissed(slot: CueState, state: MediaTracks, time: number): boolean {
  return (
    state.lastTime >= 0 &&
    state.lastSeek < time &&
    slot.start > Math.max(state.lastSeek, state.lastTime) &&
    slot.end <= time
  );
}

function collectCues(
  media: SNElement,
  state: MediaTracks,
  tracks: Array<TextTrack>,
  time: number,
): { current: Array<TextTrackCue>; missed: Array<TextTrackCue> } {
  const collected = {
    current: new Array<TextTrackCue>(),
    missed: new Array<TextTrackCue>(),
  };
  if (mediaNumber(media, "readyState") <= 0) return collected;
  for (const track of tracks)
    for (const cue of trackSlots.slot(track).cues) {
      const slot = cueSlots.slot(cue);
      if (slot.start <= time && slot.end > time) collected.current.push(cue);
      else if (isMissed(slot, state, time)) collected.missed.push(cue);
    }
  return collected;
}

function cueTasks(
  previous: Array<TextTrackCue>,
  current: Array<TextTrackCue>,
  missed: Array<TextTrackCue>,
): Array<CueTask> {
  const tasks: Array<CueTask> = [];
  for (const cue of missed) {
    const { start, end } = cueSlots.slot(cue);
    tasks.push([start, cue, true]);
    if (start < end) tasks.push([end, cue, false]);
  }
  for (const cue of previous)
    if (!current.includes(cue))
      tasks.push([cueSlots.slot(cue).end, cue, false]);
  for (const cue of current)
    if (!previous.includes(cue))
      tasks.push([cueSlots.slot(cue).start, cue, true]);
  return tasks;
}

function cueOrder(
  cue: TextTrackCue,
  order: Array<TextTrack>,
): [number, number] {
  const { track } = cueSlots.slot(cue);
  if (track == null) return [-1, -1];
  return [order.indexOf(track), trackSlots.slot(track).cues.indexOf(cue)];
}

function cueEvents(
  tasks: Array<CueTask>,
  order: Array<TextTrack>,
): Array<[EventTarget | SNElement, string]> {
  tasks.sort((a, b) => {
    if (a[0] !== b[0]) return a[0] - b[0];
    const [aTrack, aCue] = cueOrder(a[1], order);
    const [bTrack, bCue] = cueOrder(b[1], order);
    return aTrack - bTrack || aCue - bCue;
  });
  const affected: Array<TextTrack> = [];
  const events: Array<[EventTarget | SNElement, string]> = [];
  for (const [, cue, isEnter] of tasks) {
    const slot = cueSlots.slot(cue);
    if (slot.track != null && !affected.includes(slot.track))
      affected.push(slot.track);
    if (slot.start >= slot.end) events.push([cue, "enter"], [cue, "exit"]);
    else events.push([cue, isEnter ? "enter" : "exit"]);
  }
  affected.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  for (const track of affected) {
    events.push([track, "cuechange"]);
    const owner = trackSlots.slot(track).element;
    if (owner != null) events.push([owner, "cuechange"]);
  }
  return events;
}

export function timeMarchesOn(media: SNElement): void {
  const state = mediaTracks.get(media);
  if (state == null) return;
  const time = mediaNumber(media, "currentTime");
  const order = currentTracks(media, state);
  const tracks = order.filter((track) => track.mode !== "disabled");
  const { current, missed } = collectCues(media, state, tracks, time);
  const previous = state.active;
  state.lastTime = time;
  scheduleBoundary(media, state, tracks, time);
  const exited = previous.filter((cue) => !current.includes(cue));
  const isChanged =
    missed.length > 0 ||
    exited.length > 0 ||
    current.some((cue) => !cueSlots.slot(cue).isActive);
  if (!isChanged) return;
  if (
    !isPaused(media) &&
    [...exited, ...missed].some((cue) => cueSlots.slot(cue).pauseOnExit)
  )
    pauseMedia(media);
  const events = cueEvents(cueTasks(previous, current, missed), order);
  for (const cue of exited) cueSlots.slot(cue).isActive = false;
  for (const cue of current) cueSlots.slot(cue).isActive = true;
  state.active = current;
  displayHooks.changed?.(media);
  for (const [target, type] of events)
    queue(() => target.dispatchEvent(new Event(type)));
}

function scheduleBoundary(
  media: SNElement,
  state: MediaTracks,
  tracks: Array<TextTrack>,
  time: number,
): void {
  if (state.timer != null) clearTimeout(state.timer);
  state.timer = null;
  const rate = mediaNumber(media, "playbackRate");
  if (isPaused(media) || rate <= 0) return;
  let next = Infinity;
  for (const track of tracks)
    for (const cue of trackSlots.slot(track).cues) {
      const { start, end } = cueSlots.slot(cue);
      if (start > time) next = Math.min(next, start);
      if (end > time) next = Math.min(next, end);
    }
  if (!Number.isFinite(next)) return;
  const delay = ((next - time) / rate) * 1000;
  state.timer = setTimeout(() => {
    state.timer = null;
    timeMarchesOn(media);
  }, delay + 1);
}

export function textTracksSeeked(media: SNElement): void {
  const state = mediaTracks.get(media);
  if (state == null) return;
  state.lastSeek = mediaNumber(media, "currentTime");
  timeMarchesOn(media);
}

export function textTracksEmptied(media: SNElement): void {
  const state = mediaTracks.get(media);
  if (state == null) return;
  for (const cue of state.active) cueSlots.slot(cue).isActive = false;
  state.active = [];
  state.lastTime = -1;
  state.lastSeek = 0;
}

export function textTracksOf(media: SNElement): TextTrackList {
  return tracksFor(media).list;
}

export function addTextTrackTo(
  media: SNElement,
  args: Array<unknown>,
): TextTrack {
  return addTextTrack(media, args);
}

function textPosition(slot: CueState): number {
  if (slot.position !== "auto") return slot.position;
  if (slot.align === "start" || slot.align === "left") return 0;
  if (slot.align === "end" || slot.align === "right") return 100;
  return 50;
}

function positionAlign(slot: CueState): string {
  if (slot.positionAlign !== "auto") return slot.positionAlign;
  if (slot.align === "left" || slot.align === "start") return "line-left";
  if (slot.align === "right" || slot.align === "end") return "line-right";
  return "center";
}

function cueBox(media: SNElement, slot: CueState): CueBox {
  const position = textPosition(slot);
  const align = positionAlign(slot);
  const maximum =
    align === "line-left"
      ? 100 - position
      : align === "line-right"
        ? position
        : Math.min(position, 100 - position) * 2;
  const width = Math.min(slot.size, maximum);
  const offset =
    align === "line-left" ? 0 : align === "line-right" ? width : width / 2;
  const line = slot.line === "auto" ? (slot.snapToLines ? -1 : 100) : slot.line;
  return {
    ...cueRuns(media, slot.text),
    left: position - offset,
    width,
    textAlign: slot.align,
    line: !slot.snapToLines && (line < 0 || line > 100) ? 100 : line,
    snapToLines: slot.snapToLines,
    lineAlign: slot.lineAlign,
  };
}

export function displayCues(media: SNElement): Array<CueBox> {
  const state = mediaTracks.get(media);
  if (state == null) return [];
  const boxes: Array<CueBox> = [];
  for (const cue of state.active) {
    const slot = cueSlots.slot(cue);
    const kind = slot.track?.kind;
    if (
      cue instanceof VTTCue &&
      slot.track?.mode === "showing" &&
      (kind === "subtitles" || kind === "captions")
    )
      boxes.push(cueBox(media, slot));
  }
  return boxes;
}

function cueRuns(
  media: SNElement,
  text: string,
): { runs: Array<CueRun>; outlines: Array<CueOutline> } {
  const texts: Array<string> = [];
  const paths: Array<Array<CueNode>> = [];
  const open: Array<CueNode> = [];
  for (const [token, tag] of text.matchAll(CUE_TOKEN)) {
    if (tag === undefined) {
      texts.push(decode(token));
      paths.push([...open]);
      continue;
    }
    if (tag.startsWith("/")) {
      const name = tag.slice(1).trim();
      const at = open.findLastIndex((node) => node.tag === name);
      if (at !== -1) open.length = at;
      continue;
    }
    const [head = "", ...rest] = tag.split(/[ \t\n\f]/u);
    const [name = "", ...classes] = head.split(".");
    if (!TAGS.has(name)) continue;
    const annotation = rest.join(" ").trim();
    const lang = name === "lang" ? annotation : (open.at(-1)?.lang ?? "");
    open.push({
      tag: name,
      classes: classes.filter((item) => item !== ""),
      ...(name === "v" && { voice: annotation }),
      lang,
    });
  }
  const styles = media.isConnected
    ? textQuery<Array<CueStyle>>({
        op: "cue",
        id: slots(media).nodeId,
        runs: paths,
      })
    : null;
  const outlines = cueOutlines(texts, paths, styles);
  const runs = texts.map((text, index) => {
    const style = styles?.[index];
    const tags = new Set(paths[index]?.map((node) => node.tag));
    return {
      text,
      bold: style == null ? tags.has("b") : style.weight >= 600,
      italic: style?.italic ?? tags.has("i"),
      underline: style?.underline ?? tags.has("u"),
      through: style?.through ?? false,
      color: style?.color ?? [1, 1, 1, 1],
      background: style?.background ?? [0, 0, 0, 0.8],
      size: style?.size ?? 0,
      family: style?.family ?? "sans-serif",
      shadows: style?.shadows ?? [],
    };
  });
  return { runs, outlines };
}

function cueOutlines(
  texts: Array<string>,
  paths: Array<Array<CueNode>>,
  styles: Array<CueStyle> | null,
): Array<CueOutline> {
  const outlines: Array<CueOutline> = [];
  const owners = new Map<CueNode | null, CueOutline>();
  let end = 0;
  for (const [index, text] of texts.entries()) {
    const start = end;
    end += text.length;
    const levels = styles?.[index]?.outlines ?? [];
    for (const [depth, node] of [null, ...(paths[index] ?? [])].entries()) {
      const level = levels[depth];
      if (level == null) continue;
      const known = owners.get(node);
      if (known != null) {
        known.end = end;
        continue;
      }
      const outline = { ...level, start, end };
      owners.set(node, outline);
      outlines.push(outline);
    }
  }
  return outlines;
}

const TIMESTAMP = /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)\.(\d{3})/u;

function timestamp(text: string): [number, number] | null {
  const match = TIMESTAMP.exec(text);
  if (match == null) return null;
  const [all, hours, minutes = "0", seconds = "0", millis = "0"] = match;
  return [
    Number(hours ?? 0) * 3600 +
      Number(minutes) * 60 +
      Number(seconds) +
      Number(millis) / 1000,
    all.length,
  ];
}

function parsePercentage(value: string): number | null {
  if (!/^\d+(?:\.\d+)?%$/u.test(value)) return null;
  const number = Number(value.slice(0, -1));
  return number >= 0 && number <= 100 ? number : null;
}

function applyLine(slot: CueState, value: string): void {
  const [position = "", align = ""] = value.split(",", 2);
  if (["start", "center", "end"].includes(align)) slot.lineAlign = align;
  if (position.endsWith("%")) {
    const number = parsePercentage(position);
    if (number == null) return;
    slot.line = number;
    slot.snapToLines = false;
    return;
  }
  if (!/^-?\d+(?:\.\d+)?$/u.test(position)) return;
  slot.line = Number(position);
  slot.snapToLines = true;
}

function applyPosition(slot: CueState, value: string): void {
  const [position = "", align = ""] = value.split(",", 2);
  const number = parsePercentage(position);
  if (number != null) slot.position = number;
  if (["line-left", "center", "line-right"].includes(align))
    slot.positionAlign = align;
}

const SETTINGS = new Map<string, (slot: CueState, value: string) => void>([
  [
    "vertical",
    (slot, value) => {
      if (["rl", "lr"].includes(value)) slot.vertical = value;
    },
  ],
  ["line", applyLine],
  ["position", applyPosition],
  [
    "size",
    (slot, value) => {
      const number = parsePercentage(value);
      if (number != null) slot.size = number;
    },
  ],
  [
    "align",
    (slot, value) => {
      if (ALIGNS.has(value)) slot.align = value;
    },
  ],
]);

function applySettings(cue: VTTCue, settings: string): void {
  const slot = cueSlots.slot(cue);
  for (const setting of settings.split(/[ \t]+/u)) {
    const colon = setting.indexOf(":");
    if (colon <= 0 || colon === setting.length - 1) continue;
    SETTINGS.get(setting.slice(0, colon))?.(slot, setting.slice(colon + 1));
  }
}

function timing(line: string): [number, number, string] | null {
  const trimmed = line.replace(/^[ \t]+/u, "");
  const start = timestamp(trimmed);
  if (start == null) return null;
  const arrow = /^[ \t]*-->[ \t]*/u.exec(trimmed.slice(start[1]));
  if (arrow == null) return null;
  const rest = trimmed.slice(start[1] + arrow[0].length);
  const end = timestamp(rest);
  if (end == null) return null;
  const after = rest.slice(end[1]);
  if (after !== "" && !/^[ \t]/u.test(after)) return null;
  return [start[0], end[0], after.trim()];
}

function skipBlock(lines: Array<string>, start: number): number {
  let index = start;
  while (index < lines.length && lines[index] !== "") index += 1;
  return index;
}

function cueBlock(
  lines: Array<string>,
  start: number,
): [VTTCue | null, number] {
  let index = start;
  let id = "";
  if (!(lines[index] ?? "").includes("-->")) {
    id = lines[index] ?? "";
    index += 1;
  }
  const line = lines[index] ?? "";
  const parsed = line.includes("-->") ? timing(line) : null;
  if (parsed == null) return [null, skipBlock(lines, index)];
  index += 1;
  const text: Array<string> = [];
  while (
    index < lines.length &&
    lines[index] !== "" &&
    !(lines[index] ?? "").includes("-->")
  ) {
    text.push(lines[index] ?? "");
    index += 1;
  }
  const cue = new VTTCue(parsed[0], parsed[1], text.join("\n"));
  cue.id = id;
  applySettings(cue, parsed[2]);
  return [cue, index];
}

export function parseVTT(source: string): Array<VTTCue> | null {
  const lines = source.replace(/^\u{FEFF}/u, "").split(/\r\n|\r|\n/u);
  if (!/^WEBVTT(?:$|[ \t])/u.test(lines[0] ?? "")) return null;
  const cues: Array<VTTCue> = [];
  let index = skipBlock(lines, 1);
  while (index < lines.length) {
    if (lines[index] === "") {
      index += 1;
      continue;
    }
    const [cue, next] = cueBlock(lines, index);
    if (cue != null) cues.push(cue);
    index = next;
  }
  return cues;
}

function decode(text: string): string {
  return text.replaceAll(
    /&(#x[\da-f]+|#\d+|[a-z]+);/giu,
    (all, name: string) => {
      if (name.startsWith("#x") || name.startsWith("#X"))
        return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
      if (name.startsWith("#"))
        return String.fromCodePoint(Number(name.slice(1)));
      return ENTITIES.get(name) ?? all;
    },
  );
}

type OpenTag = { node: SNFragment | SNElement; tag: string };

function openTag(stack: Array<OpenTag>, tag: string): void {
  const space = tag.search(/[ \t\n\f]/u);
  const head = space === -1 ? tag : tag.slice(0, space);
  const annotation = space === -1 ? "" : tag.slice(space + 1).trim();
  const [name = "", ...classes] = head.split(".");
  const element = TAGS.get(name);
  const parent = stack.at(-1);
  if (element == null || parent == null) return;
  if (name === "rt" && parent.tag !== "ruby") return;
  const created = document.createElement(element);
  const classNames = classes.filter((item) => item !== "");
  if (classNames.length > 0)
    created.setAttribute("class", classNames.join(" "));
  if (name === "v") created.setAttribute("title", decode(annotation));
  else if (name === "lang") created.setAttribute("lang", annotation);
  parent.node.append(created);
  stack.push({ node: created, tag: name });
}

function cueFragment(text: string): SNFragment {
  const fragment = document.createDocumentFragment();
  const stack: Array<OpenTag> = [{ node: fragment, tag: "" }];
  for (const [token, tag] of text.matchAll(CUE_TOKEN)) {
    const parent = stack.at(-1)?.node ?? fragment;
    if (tag === undefined)
      parent.append(document.createTextNode(decode(token)));
    else if (tag.startsWith("/")) {
      const name = tag.slice(1).trim();
      const at = stack.findLastIndex((entry) => entry.tag === name);
      if (at > 0) stack.length = at;
    } else if (!/^\d/u.test(tag)) openTag(stack, tag);
    else if (timestamp(tag) != null)
      parent.append(createInstruction("timestamp", tag));
  }
  return fragment;
}

function trackElement(self: unknown): SNElement {
  if (
    self == null ||
    typeof self !== "object" ||
    slots(self as SNElement).tag !== "track"
  )
    throw new TypeError("Illegal invocation");
  return self as SNElement;
}

export function installTextTracks(): void {
  if (installed.isDone) return;
  installed.isDone = true;
  Object.defineProperties(interfaces.named("HTMLTrackElement").prototype, {
    track: {
      configurable: true,
      enumerable: true,
      get(this: unknown) {
        return trackOf(trackElement(this));
      },
    },
    readyState: {
      configurable: true,
      enumerable: true,
      get(this: unknown) {
        return trackSlots.slot(trackOf(trackElement(this))).readyState;
      },
    },
  });
  watchAttributes("track", (element, name) => {
    if (name !== "src") return;
    const track = elementTracks.get(element);
    if (track == null) return;
    const slot = trackSlots.slot(track);
    slot.loaded = null;
    startLoad(track);
  });
  onFlush(syncTracks);
}

export const textTrackInterfaces = {
  TextTrack,
  TextTrackCue,
  TextTrackCueList,
  TextTrackList,
  TrackEvent,
  VTTCue,
};
