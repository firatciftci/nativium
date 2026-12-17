import type { Parts } from "./parts.ts";
import { defineFrom } from "./define.ts";
import {
  dispatch,
  Event,
  EventTarget,
  missingArguments,
  timedDispatch,
  withEventHandlers,
} from "./events.ts";
import { idl, illegal } from "./idl.ts";
import { isPartLoaded, part } from "./parts.ts";

type Base = {
  name: string;
  startTime: number;
  duration: number;
  navigationId?: number;
};

export type Rect = [x: number, y: number, width: number, height: number];

export type MarkRecord = Base & {
  entryType: "mark" | "measure";
  detail: unknown;
};

export type ResourceRecord = Base & {
  entryType: "resource" | "navigation";
  initiatorType: string;
  requestStart: number;
  responseStart: number;
  responseEnd: number;
  isSecure: boolean;
  isAllowed: boolean;
  isExposed: boolean;
  size: number;
  status: number;
  contentType: string;
  serverTiming: string;
};

export type ResourceWatcher = {
  started: (record: ResourceRecord) => void;
  sent: (
    record: ResourceRecord,
    method: string,
    url: string,
    headers: Array<[string, string]>,
  ) => void;
  responded: (
    record: ResourceRecord,
    url: string,
    headers: Array<[string, string]>,
  ) => void;
  received: (record: ResourceRecord, chunk: ArrayBuffer) => void;
  finished: (record: ResourceRecord) => void;
  failed: (record: ResourceRecord, error: string) => void;
};

export const resources: { watcher: ResourceWatcher | null } = { watcher: null };

export type EventRecord = Base & {
  entryType: "event" | "first-input";
  processingStart: number;
  processingEnd: number;
  cancelable: boolean;
  target: object | null;
  interactionId: number;
};

export type PlainRecord = Base & {
  entryType: "paint" | "visibility-state" | "longtask" | "taskattribution";
};

export type ShiftRecord = Base & {
  entryType: "layout-shift";
  value: number;
  hadRecentInput: boolean;
  lastInputTime: number;
  sources: Array<{ node: object | null; previous: Rect; current: Rect }>;
};

export type ContentRecord = Base & {
  entryType: "largest-contentful-paint" | "element";
  paintTime: number;
  renderTime: number;
  loadTime: number;
  size: number;
  id: string;
  url: string;
  element: object;
  identifier: string;
  intersection: Rect;
  naturalWidth: number;
  naturalHeight: number;
};

export type InteractionRecord = Base & {
  entryType: "interaction-contentful-paint";
  paintTime: number;
  presentationTime: number;
  interactionId: number;
  content: ContentRecord;
};

export type SoftRecord = Base & {
  entryType: "soft-navigation";
  paintTime: number;
  presentationTime: number;
  navigationType: string;
  interactionId: number;
  largest: InteractionRecord;
};

export type ScriptRecord = Base & {
  entryType: "script";
  invoker: string;
  invokerType: string;
  executionStart: number;
  sourceFunctionName: string;
};

export type FrameRecord = Base & {
  entryType: "long-animation-frame";
  renderStart: number;
  styleAndLayoutStart: number;
  firstUIEventTimestamp: number;
  blockingDuration: number;
  scripts: Array<ScriptRecord>;
};

export type EntryRecord =
  | MarkRecord
  | ResourceRecord
  | EventRecord
  | PlainRecord
  | ShiftRecord
  | ContentRecord
  | InteractionRecord
  | SoftRecord
  | ScriptRecord
  | FrameRecord;

type Frame = (callback: (time: number) => void) => unknown;

const LIMITS = new Map([
  ["event", 150],
  ["first-input", 1],
  ["navigation", 1],
  ["paint", 2],
  ["visibility-state", 50],
  ["layout-shift", 150],
  ["largest-contentful-paint", 150],
  ["element", 150],
  ["interaction-contentful-paint", 150],
  ["longtask", 200],
  ["long-animation-frame", 200],
  ["soft-navigation", 50],
]);

const TIMED_EVENTS =
  "auxclick beforeinput click compositionend compositionstart compositionupdate contextmenu dblclick dragend dragenter dragleave dragover dragstart drop gotpointercapture input keydown keypress keyup lostpointercapture mousedown mouseenter mouseleave mouseout mouseover mouseup pointercancel pointerdown pointerenter pointerleave pointerout pointerover pointerup touchcancel touchend touchstart";

const EVENT_THRESHOLD = 104;

export const navigationTiming = { type: "navigate" };

export const clock = {
  source: null as { now: () => number } | null,
  base: 0,
  origin: 0,
  navigationId: 0,
  isWindow: false,
  instance: null as Performance | null,
};

export const timeline = {
  buffers: new Map<string, Array<EntryRecord>>(),
  dropped: new Map<string, number>(),
  secondary: [] as Array<ResourceRecord>,
  resourceLimit: 250,
  isFullPending: false,
};

export const eventCounts = new Map<string, number>();

export const inputHooks: {
  event:
    | ((
        event: Event,
        record: EventRecord | null,
        start: number,
        end: number,
      ) => void)
    | null;
} = { event: null };

const interactions = {
  last: 0,
  count: 0,
  keys: new Map<number, number>(),
  lastKey: null as number | null,
  pointers: new Map<number, number>(),
  held: new Map<number, EventRecord>(),
  isComposing: false,
  hasFirstInput: false,
};

const frames = {
  request: null as Frame | null,
  events: [] as Array<EventRecord>,
  ready: new Set<EventRecord>(),
  isRequested: false,
};

const paints = {
  state: null as (() => number) | null,
  level: 0,
  isRequested: false,
};

const images = new Set<string>();

function timing(): Parts["timing"] {
  return part("timing");
}

function brand(self: unknown): void {
  if (self == null || self !== clock.instance) throw illegal();
}

function required(args: Array<unknown>, method: string): void {
  if (args.length === 0) throw missingArguments("Performance", 1, 0, method);
}

export function rawTime(): number {
  return clock.source?.now() ?? Date.now();
}

export function clockBase(): number {
  return clock.base;
}

export function relativeTime(raw: number): number {
  return Math.floor((raw - clock.base) * 10) / 10;
}

export function currentTime(): number {
  return clock.instance?.now() ?? relativeTime(rawTime());
}

export function span(start: number, end: number): number {
  return Math.round((end - start) * 10) / 10;
}

export function bufferOf(type: string): Array<EntryRecord> {
  let buffer = timeline.buffers.get(type);
  if (buffer == null) {
    buffer = [];
    timeline.buffers.set(type, buffer);
  }
  return buffer;
}

function drop(type: string): void {
  timeline.dropped.set(type, (timeline.dropped.get(type) ?? 0) + 1);
}

function insert(buffer: Array<EntryRecord>, record: EntryRecord): void {
  let index = buffer.length;
  while (index > 0 && (buffer[index - 1]?.startTime ?? 0) > record.startTime)
    index -= 1;
  buffer.splice(index, 0, record);
}

function canAddResource(): boolean {
  return bufferOf("resource").length < timeline.resourceLimit;
}

function fireBufferFull(): void {
  while (timeline.secondary.length > 0) {
    const before = timeline.secondary.length;
    if (!canAddResource() && clock.instance != null)
      dispatch(clock.instance, new Event("resourcetimingbufferfull"));
    while (timeline.secondary.length > 0 && canAddResource()) {
      const next = timeline.secondary.shift();
      if (next != null) bufferOf("resource").push(next);
    }
    if (timeline.secondary.length >= before) {
      timeline.secondary = [];
      break;
    }
  }
  timeline.isFullPending = false;
}

function addResource(record: ResourceRecord): void {
  if (canAddResource() && !timeline.isFullPending) {
    insert(bufferOf("resource"), record);
    return;
  }
  drop("resource");
  if (!timeline.isFullPending) {
    timeline.isFullPending = true;
    setTimeout(fireBufferFull, 0);
  }
  timeline.secondary.push(record);
}

export function queueEntry(record: EntryRecord, isBuffered = true): void {
  record.navigationId ??= clock.navigationId;
  if (isPartLoaded("timing")) timing().notify(record);
  if (!isBuffered) return;
  if (record.entryType === "resource") {
    addResource(record);
    return;
  }
  const buffer = bufferOf(record.entryType);
  if (buffer.length >= (LIMITS.get(record.entryType) ?? Infinity)) {
    if (record.entryType !== "long-animation-frame") drop(record.entryType);
    return;
  }
  if (record.entryType === "mark" || record.entryType === "measure")
    buffer.push(record);
  else insert(buffer, record);
}

export function clearEntries(type: string, name: unknown): void {
  const buffer = bufferOf(type);
  if (name === undefined) buffer.length = 0;
  else {
    const kept = buffer.filter((record) => record.name !== String(name));
    buffer.length = 0;
    buffer.push(...kept);
  }
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "null";
  }
}

function pageOrigin(): string {
  const location: unknown = Reflect.get(globalThis, "location");
  return location == null ? "null" : originOf(String(location));
}

export function startResource(
  name: string,
  initiatorType: string,
): ResourceRecord {
  const now = currentTime();
  const record: ResourceRecord = {
    entryType: "resource",
    name,
    startTime: now,
    duration: 0,
    initiatorType,
    requestStart: now,
    responseStart: 0,
    responseEnd: 0,
    isSecure: name.startsWith("https:"),
    isAllowed: false,
    isExposed: false,
    size: 0,
    status: 0,
    contentType: "",
    serverTiming: "",
  };
  resources.watcher?.started(record);
  return record;
}

export function respondResource(
  record: ResourceRecord,
  status: number,
  url: string,
  headers: Array<[string, string]>,
): void {
  const values = (name: string): Array<string> => {
    const found: Array<string> = [];
    for (const [key, value] of headers)
      if (key.toLowerCase() === name) found.push(value);
    return found;
  };
  const origin = pageOrigin();
  const isSameOrigin = originOf(url) === origin;
  const allowed = new Set(
    values("timing-allow-origin")
      .join(",")
      .split(",")
      .map((value) => value.trim()),
  );
  record.responseStart = currentTime();
  record.status = status;
  record.isAllowed = isSameOrigin || allowed.has("*") || allowed.has(origin);
  record.isExposed =
    isSameOrigin || values("access-control-allow-origin").length > 0;
  record.contentType =
    (values("content-type")[0] ?? "").split(";", 1)[0]?.trim().toLowerCase() ??
    "";
  record.serverTiming = values("server-timing").join(",");
  resources.watcher?.responded(record, url, headers);
}

export function finishResource(record: ResourceRecord): void {
  if (record.responseEnd !== 0) return;
  const end = currentTime();
  if (record.responseStart === 0) record.responseStart = end;
  record.responseEnd = end;
  record.duration = span(record.startTime, end);
  queueEntry(record);
  resources.watcher?.finished(record);
}

export function loadedResource(
  name: string,
  initiatorType: string,
  start: number,
  end: number,
): void {
  if (!/^https?:/i.test(name) || images.has(name)) return;
  images.add(name);
  const record = startResource(name, initiatorType);
  respondResource(record, 200, name, []);
  record.startTime = start;
  record.requestStart = start;
  record.responseStart = end;
  record.responseEnd = end;
  record.duration = span(start, end);
  queueEntry(record);
  resources.watcher?.finished(record);
}

export function startImage(url: string): ResourceRecord | null {
  if (!/^https?:/i.test(url) || images.has(url)) return null;
  images.add(url);
  return startResource(url, "img");
}

export function finishImage(record: ResourceRecord): void {
  respondResource(record, 200, record.name, []);
  finishResource(record);
}

function requestFrame(): void {
  if (frames.isRequested || frames.request == null) return;
  frames.isRequested = true;
  frames.request(() => {
    frames.isRequested = false;
    const now = currentTime();
    const records = frames.events;
    frames.events = [];
    for (const record of records) {
      record.duration =
        Math.round(
          (Math.max(now, record.processingEnd) - record.startTime) / 8,
        ) * 8;
      if ([...interactions.held.values()].includes(record))
        frames.ready.add(record);
      else emitEvent(record);
    }
    paint(now);
  });
}

function emitEvent(record: EventRecord): void {
  queueEntry(record, record.duration >= EVENT_THRESHOLD);
  if (interactions.hasFirstInput || record.interactionId === 0) return;
  interactions.hasFirstInput = true;
  queueEntry({ ...record, entryType: "first-input" });
}

function release(record: EventRecord | undefined, id: number): void {
  if (record == null) return;
  record.interactionId = id;
  if (frames.ready.delete(record)) emitEvent(record);
}

function newInteraction(): number {
  interactions.count += 1;
  interactions.last += 7;
  return interactions.last;
}

function pointerOf(event: Event): number {
  const pointerId: unknown = Reflect.get(event, "pointerId");
  return typeof pointerId === "number" ? pointerId : -1;
}

function compositionInteraction(type: string): number {
  if (type === "compositionstart") interactions.isComposing = true;
  else if (type === "compositionend") interactions.isComposing = false;
  else if (type === "input" && interactions.isComposing) {
    const id = interactions.lastKey ?? newInteraction();
    interactions.lastKey = null;
    return id;
  }
  return 0;
}

function keyInteraction(type: string, keyCode: number): number {
  switch (type) {
    case "keydown": {
      const id = newInteraction();
      interactions.keys.set(keyCode, id);
      interactions.lastKey = id;
      return id;
    }
    case "keypress": {
      return interactions.lastKey ?? interactions.keys.get(keyCode) ?? 0;
    }
    case "keyup": {
      const id = interactions.keys.get(keyCode) ?? 0;
      interactions.keys.delete(keyCode);
      return id;
    }
    default: {
      return 0;
    }
  }
}

function clickInteraction(
  pointer: number,
  held: EventRecord | undefined,
): number {
  if (pointer === -1 && interactions.lastKey != null) {
    const id = interactions.lastKey;
    interactions.lastKey = null;
    return id;
  }
  const known = interactions.pointers.get(pointer);
  interactions.pointers.delete(pointer);
  if (known != null) return known;
  const id = newInteraction();
  release(held, id);
  return id;
}

function pointerInteraction(type: string, pointer: number): number {
  const held = interactions.held.get(pointer);
  interactions.held.delete(pointer);
  switch (type) {
    case "pointerup":
    case "contextmenu": {
      if (held == null) return 0;
      const id = newInteraction();
      interactions.pointers.set(pointer, id);
      release(held, id);
      return type === "pointerup" ? id : 0;
    }
    case "click": {
      return clickInteraction(pointer, held);
    }
    case "pointercancel": {
      release(held, 0);
      interactions.pointers.delete(pointer);
      return 0;
    }
    default: {
      if (held != null) interactions.held.set(pointer, held);
      return 0;
    }
  }
}

function interactionOf(event: Event): number {
  const { type } = event;
  if (type === "input" || type.startsWith("composition"))
    return compositionInteraction(type);
  if (type.startsWith("key")) {
    const keyCode: unknown = Reflect.get(event, "keyCode");
    return typeof keyCode === "number" ? keyInteraction(type, keyCode) : 0;
  }
  if (type === "click") return pointerInteraction(type, pointerOf(event));
  return typeof Reflect.get(event, "pointerId") === "number"
    ? pointerInteraction(type, pointerOf(event))
    : 0;
}

function timeEvent(event: Event, start: number, end: number): void {
  const record = recordEvent(event, start, end);
  inputHooks.event?.(event, record, start, end);
}

function recordEvent(
  event: Event,
  start: number,
  end: number,
): EventRecord | null {
  const count = eventCounts.get(event.type);
  if (count == null) return null;
  eventCounts.set(event.type, count + 1);
  const target: unknown = event.target;
  const record: EventRecord = {
    entryType: "event",
    name: event.type,
    startTime: event.timeStamp,
    duration: 0,
    processingStart: start,
    processingEnd: end,
    cancelable: event.cancelable,
    target:
      typeof target === "object" &&
      target != null &&
      Reflect.get(target, "isConnected") === true
        ? target
        : null,
    interactionId: 0,
  };
  if (event.type === "pointerdown") {
    const pointer = pointerOf(event);
    release(interactions.held.get(pointer), 0);
    interactions.held.set(pointer, record);
    interactions.pointers.delete(pointer);
  } else record.interactionId = interactionOf(event);
  frames.events.push(record);
  requestFrame();
  return record;
}

function paint(now: number): void {
  const level = paints.state?.() ?? 0;
  for (const [index, name] of [
    "first-paint",
    "first-contentful-paint",
  ].entries())
    if (level > index && paints.level <= index)
      queueEntry({ entryType: "paint", name, startTime: now, duration: 0 });
  paints.level = Math.max(paints.level, level);
}

export function contentPainted(time: number): void {
  if (paints.level < 2) paint(time);
}

export function shouldWatchPaint(): boolean {
  if (paints.level >= 2) return false;
  if (!paints.isRequested && (paints.state?.() ?? 0) > paints.level) {
    paints.isRequested = true;
    frames.request?.((time) => {
      paints.isRequested = false;
      paint(time);
    });
  }
  return true;
}

export function visibilityChanged(state: string): void {
  if (!clock.isWindow) return;
  queueEntry({
    entryType: "visibility-state",
    name: state,
    startTime: currentTime(),
    duration: 0,
  });
}

export function interactionCount(): number {
  return interactions.count;
}

export class Performance extends EventTarget {
  get timeOrigin(): number {
    brand(this);
    return clock.origin;
  }

  now(): number {
    brand(this);
    return relativeTime(rawTime());
  }

  toJSON(): Record<string, unknown> {
    brand(this);
    const json = { timeOrigin: clock.origin };
    return clock.isWindow ? timing().windowJSON(json) : json;
  }

  mark(...args: Array<unknown>): unknown {
    brand(this);
    return timing().mark(args);
  }

  measure(...args: Array<unknown>): unknown {
    brand(this);
    return timing().measure(args);
  }

  clearMarks(...args: Array<unknown>): void {
    brand(this);
    clearEntries("mark", args[0]);
  }

  clearMeasures(...args: Array<unknown>): void {
    brand(this);
    clearEntries("measure", args[0]);
  }

  clearResourceTimings(): void {
    brand(this);
    bufferOf("resource").length = 0;
  }

  setResourceTimingBufferSize(...args: Array<unknown>): void {
    brand(this);
    required(args, "setResourceTimingBufferSize");
    timeline.resourceLimit = Uint32Array.of(Number(args[0]))[0] ?? 0;
  }

  getEntries(): Array<unknown> {
    brand(this);
    return timing().entries(null, null);
  }

  getEntriesByName(...args: Array<unknown>): Array<unknown> {
    brand(this);
    required(args, "getEntriesByName");
    return timing().entries(
      String(args[0]),
      args[1] === undefined ? null : String(args[1]),
    );
  }

  getEntriesByType(...args: Array<unknown>): Array<unknown> {
    brand(this);
    required(args, "getEntriesByType");
    return timing().entries(null, String(args[0]));
  }
}

withEventHandlers(Performance, ["resourcetimingbufferfull"]);
idl(Performance);
for (const name of [
  "mark",
  "measure",
  "getEntriesByName",
  "getEntriesByType",
  "setResourceTimingBufferSize",
])
  Object.defineProperty(Reflect.get(Performance.prototype, name), "length", {
    value: 1,
  });

function replace(name: string, value: unknown): void {
  Object.defineProperty(globalThis, name, {
    value,
    writable: true,
    configurable: true,
  });
}

export function installPerformance(): void {
  if (clock.instance != null) return;
  const current: unknown = Reflect.get(globalThis, "performance");
  const now: unknown =
    typeof current === "object" && current != null
      ? Reflect.get(current, "now")
      : null;
  if (typeof now === "function")
    clock.source = { now: () => Number(Reflect.apply(now, current, [])) };
  clock.base = rawTime();
  clock.origin = Date.now();
  clock.navigationId = 1 + Math.floor(Math.random() * 9999);
  clock.instance = new Performance();
  replace("performance", clock.instance);
  replace("Performance", Performance);
  defineFrom(
    "timing",
    [
      "PerformanceEntry",
      "PerformanceMark",
      "PerformanceMeasure",
      "PerformanceObserver",
      "PerformanceObserverEntryList",
      "PerformanceResourceTiming",
      "PerformanceServerTiming",
    ],
    true,
  );
}

export function installWindowPerformance(options: {
  request: Frame;
  state: () => number;
}): void {
  installPerformance();
  if (clock.isWindow) return;
  clock.isWindow = true;
  frames.request = options.request;
  paints.state = options.state;
  interactions.last = 100 + Math.floor(Math.random() * 9900);
  for (const type of TIMED_EVENTS.split(" ")) eventCounts.set(type, 0);
  timedDispatch.observe = timeEvent;
  const prototype = Performance.prototype;
  const getters: Record<string, () => unknown> = {
    timing: () => timing().legacyTiming(),
    navigation: () => timing().legacyNavigation(),
    eventCounts: () => timing().eventCounts(),
    interactionCount,
    memory: () => timing().memory(),
  };
  for (const [name, read] of Object.entries(getters)) {
    const get = function (this: unknown): unknown {
      brand(this);
      return read();
    };
    Object.defineProperty(get, "name", { value: `get ${name}` });
    Object.defineProperty(prototype, name, {
      get,
      enumerable: true,
      configurable: true,
    });
  }
  defineFrom(
    "timing",
    [
      "PerformanceNavigationTiming",
      "PerformancePaintTiming",
      "PerformanceEventTiming",
      "PerformanceTimingConfidence",
      "VisibilityStateEntry",
      "PerformanceTiming",
      "PerformanceNavigation",
      "EventCounts",
      "LayoutShift",
      "LayoutShiftAttribution",
      "LargestContentfulPaint",
      "PerformanceElementTiming",
      "PerformanceLongTaskTiming",
      "TaskAttributionTiming",
      "PerformanceLongAnimationFrameTiming",
      "PerformanceScriptTiming",
      "PerformanceSoftNavigation",
      "InteractionContentfulPaint",
    ],
    true,
  );
  const location: unknown = Reflect.get(globalThis, "location");
  const name = location == null ? "" : String(location);
  const loaded = currentTime();
  queueEntry({
    entryType: "navigation",
    name,
    startTime: 0,
    duration: loaded,
    initiatorType: "navigation",
    requestStart: 0,
    responseStart: 0,
    responseEnd: 0,
    isSecure: name.startsWith("https:"),
    isAllowed: true,
    isExposed: true,
    size: 0,
    status: 200,
    contentType: "text/html",
    serverTiming: "",
  });
  const document: unknown = Reflect.get(globalThis, "document");
  const state: unknown =
    typeof document === "object" && document != null
      ? Reflect.get(document, "visibilityState")
      : null;
  queueEntry({
    entryType: "visibility-state",
    name: typeof state === "string" ? state : "visible",
    startTime: 0,
    duration: 0,
  });
}
