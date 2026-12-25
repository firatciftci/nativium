import type { Event } from "./events.ts";
import type {
  ContentRecord,
  EventRecord,
  InteractionRecord,
  Rect,
  ScriptRecord,
  SoftRecord,
} from "./performance.ts";
import { callbackRealms } from "./callback-realms.ts";
import { timedDispatch } from "./events.ts";
import {
  clock,
  contentPainted,
  currentTime,
  inputHooks,
  loadedResource,
  queueEntry,
} from "./performance.ts";

type Send = (body: Record<string, unknown>) => unknown;

type CoreRecord =
  | {
      type: "shift";
      time: number;
      score: number;
      sources: Array<{ node: number; previous: Rect; current: Rect }>;
    }
  | {
      type: "paint";
      kind: "text" | "image";
      time: number;
      paint: number;
      node: number;
      fresh: number;
      rect: Rect;
      url?: string;
      natural?: [number, number];
      size?: [number, number];
      load?: number;
    }
  | { type: "longtask"; start: number; duration: number }
  | {
      type: "frame";
      start: number;
      end: number;
      renderStart: number;
      blocking: number;
    };

type PaintRecord = Extract<CoreRecord, { type: "paint" }>;

type Context = {
  interactionId: number;
  start: number;
  since: number;
  largest: number;
  url: string | null;
  navigationType: string;
  soft: SoftRecord | null;
};

const RECENT_INPUT = 500;
const LONG_SCRIPT = 5;
const DATA_URL_LIMIT = 100;
const EXCLUDING = new Set(["keydown", "mousedown", "change"]);
const STOPPING = new Set(["keydown", "mousedown", "wheel"]);

type DocumentTiming = {
  lastInput: number;
  inputProcessed: number;
  pointers: number;
  buttons: number;
  pending: number;
  isLcpStopped: boolean;
  largest: number;
  candidate: ContentRecord | null;
  contentful: WeakMap<object, string>;
  timed: WeakMap<object, string>;
  loads: WeakMap<object, number | null>;
  context: Context | null;
  scripts: Array<ScriptRecord>;
  layoutStart: number;
  uiEvents: Array<number>;
  backgroundLoads: Map<string, number>;
};

function documentTiming(): DocumentTiming {
  return {
    lastInput: 0,
    inputProcessed: -Infinity,
    pointers: 0,
    buttons: 0,
    pending: 0,
    isLcpStopped: false,
    largest: 0,
    candidate: null,
    contentful: new WeakMap(),
    timed: new WeakMap(),
    loads: new WeakMap(),
    context: null,
    scripts: [],
    layoutStart: 0,
    uiEvents: [],
    backgroundLoads: new Map(),
  };
}

const state = {
  send: null as Send | null,
  element: null as ((id: number) => object | undefined) | null,
  nextNode: null as (() => number) | null,
  isEnabled: false,
  ...documentTiming(),
};

function coarse(time: number): number {
  return Math.floor(time * 10) / 10;
}

function enable(): void {
  if (state.send == null || state.element == null) return;
  state.isEnabled = true;
  state.send({ op: "performance", enable: true, lcp: !state.isLcpStopped });
}

export function resetRenderTiming(): void {
  Object.assign(state, documentTiming());
  enable();
}

export function setTimingCore(send: Send): void {
  state.send = send;
  enable();
}

const timedTimers = new WeakSet();

export function installRenderTiming(options: {
  element: (id: number) => object | undefined;
  nextNode: () => number;
}): void {
  state.element = options.element;
  state.nextNode = options.nextNode;
  inputHooks.event = noteEvent;
  timedDispatch.begin = beginEvent;
  for (const name of ["setTimeout", "setInterval"]) {
    const native: unknown = Reflect.get(globalThis, name);
    if (typeof native !== "function" || timedTimers.has(native)) continue;
    const invoker = `TimerHandler:${name}`;
    const wrapped = {
      [name](handler: unknown, ...rest: Array<unknown>): unknown {
        const registrar = callbackRealms.registering(handler);
        const callback =
          typeof handler === "function"
            ? (...args: Array<unknown>): unknown =>
                callbackRealms.run(handler, registrar, () =>
                  runScript(invoker, "user-callback", handler, args),
                )
            : handler;
        return Reflect.apply(native, globalThis, [callback, ...rest]);
      },
    }[name];
    Object.defineProperty(globalThis, name, {
      value: wrapped,
      writable: true,
      configurable: true,
    });
    if (wrapped != null) timedTimers.add(wrapped);
  }
  enable();
}

export function runScript(
  invoker: string,
  invokerType: string,
  callback: unknown,
  args: Array<unknown>,
): unknown {
  if (typeof callback !== "function") return undefined;
  const start = currentTime();
  try {
    return Reflect.apply(callback, globalThis, args);
  } finally {
    const end = currentTime();
    if (invoker === "FrameRequestCallback") state.layoutStart = end;
    noteScript(invoker, invokerType, start, end, callback.name);
  }
}

function noteScript(
  invoker: string,
  invokerType: string,
  start: number,
  end: number,
  name: string,
): void {
  if (!state.isEnabled || end - start < LONG_SCRIPT) return;
  state.scripts.push({
    entryType: "script",
    name: "script",
    startTime: start,
    duration: Math.round((end - start) * 10) / 10,
    invoker,
    invokerType,
    executionStart: start,
    sourceFunctionName: name,
  });
}

function invokerOf(event: Event): string {
  const target: unknown = event.currentTarget ?? event.target;
  const tag: unknown =
    typeof target === "object" && target != null
      ? Reflect.get(target, "tagName")
      : null;
  if (typeof tag !== "string")
    return `${target === globalThis ? "Window" : "#document"}.on${event.type}`;
  const id: unknown = Reflect.get(target as object, "id");
  return `${tag}${typeof id === "string" && id !== "" ? `#${id}` : ""}.on${event.type}`;
}

function isRecentInput(time: number): boolean {
  return time - state.inputProcessed <= RECENT_INPUT;
}

function exclude(event: Event): void {
  state.lastInput = Math.max(state.lastInput, event.timeStamp);
  state.inputProcessed = currentTime();
}

function stopLcp(): void {
  if (state.isLcpStopped) return;
  state.isLcpStopped = true;
  state.send?.({ op: "performance", lcp: false });
}

export function userScrolled(): void {
  stopLcp();
}

function releasePending(wasRecentInput: boolean): void {
  if (state.pending > 0)
    queueShift(state.pending, [], wasRecentInput, currentTime());
  state.pending = 0;
}

function pointerChanged(event: Event): void {
  const isMouse = Reflect.get(event, "pointerType") === "mouse";
  if (event.type === "pointerdown") {
    if (isMouse) exclude(event);
    else state.pointers += 1;
    return;
  }
  if (event.type === "pointercancel") {
    state.pointers = Math.max(0, state.pointers - 1);
    releasePending(isRecentInput(currentTime()));
    return;
  }
  if (isMouse || event.type !== "pointerup" || state.pointers === 0) return;
  state.pointers -= 1;
  stopLcp();
  if (state.pointers > 0) return;
  exclude(event);
  releasePending(true);
}

function buttonChanged(event: Event): void {
  if (event.type === "mousedown") state.buttons += 1;
  else if (event.type === "mouseup" && state.buttons > 0) {
    state.buttons -= 1;
    if (state.buttons === 0) {
      exclude(event);
      releasePending(true);
    }
  }
}

function beginEvent(event: Event): void {
  if (!state.isEnabled || (event.type !== "click" && event.type !== "keydown"))
    return;
  const since = state.nextNode?.() ?? 0;
  state.context = {
    interactionId: 0,
    start: event.timeStamp,
    since,
    largest: 0,
    url: null,
    navigationType: "push",
    soft: null,
  };
  state.send?.({ op: "performance", since });
}

function noteEvent(
  event: Event,
  record: EventRecord | null,
  start: number,
  end: number,
): void {
  if (!state.isEnabled) return;
  noteScript(invokerOf(event), "event-listener", start, end, "");
  if (record != null) state.uiEvents.push(event.timeStamp);
  if (EXCLUDING.has(event.type)) exclude(event);
  if (STOPPING.has(event.type)) stopLcp();
  if (event.type.startsWith("pointer")) pointerChanged(event);
  else if (event.type.startsWith("mouse")) buttonChanged(event);
  const { context } = state;
  if (context?.interactionId === 0 && context.start === event.timeStamp) {
    if (record == null || record.interactionId === 0) {
      state.context = null;
      state.send?.({ op: "performance", since: null });
    } else context.interactionId = record.interactionId;
  }
}

export function urlChanged(url: string, navigationType: string): void {
  const { context } = state;
  if (context == null || context.soft != null) return;
  context.url = url;
  context.navigationType = navigationType;
}

function snapped(value: number, round: (value: number) => number): number {
  const ratio = Number(Reflect.get(globalThis, "devicePixelRatio")) || 1;
  const nearest = Math.round(value);
  return Math.abs(value - nearest) * ratio <= 0.5 ? nearest : round(value);
}

function enclosing([x, y, width, height]: Rect): Rect {
  const left = snapped(x, Math.floor);
  const top = snapped(y, Math.floor);
  return [
    left,
    top,
    snapped(x + width, Math.ceil) - left,
    snapped(y + height, Math.ceil) - top,
  ];
}

export function imageLoaded(
  element: object,
  id: number,
  url: string,
  width: number,
  height: number,
  initiatorType?: string,
): void {
  if (initiatorType != null) {
    const now = currentTime();
    loadedResource(url, initiatorType, now, now);
  }
  if (!state.isEnabled) return;
  const time = currentTime();
  state.loads.set(
    element,
    Reflect.get(element, "isConnected") === true ? time : null,
  );
  state.send?.({ op: "performance", image: id, url, width, height, time });
}

function queueShift(
  value: number,
  sources: Array<{ node: object | null; previous: Rect; current: Rect }>,
  wasRecentInput: boolean,
  time: number,
): void {
  queueEntry({
    entryType: "layout-shift",
    name: "",
    startTime: coarse(time),
    duration: 0,
    value,
    hadRecentInput: wasRecentInput,
    lastInputTime: coarse(state.lastInput),
    sources,
  });
}

function receiveShift(record: Extract<CoreRecord, { type: "shift" }>): void {
  if (state.pointers > 0) {
    state.pending += record.score;
    return;
  }
  queueShift(
    record.score,
    record.sources.map((source) => ({
      node: state.element?.(source.node) ?? null,
      previous: source.previous,
      current: source.current,
    })),
    isRecentInput(currentTime()),
    record.time,
  );
}

function trimmed(url: string): string {
  return url.startsWith("data:") ? url.slice(0, DATA_URL_LIMIT) : url;
}

function contentSize(record: PaintRecord): number {
  const width = Number(Reflect.get(globalThis, "innerWidth")) || 0;
  const height = Number(Reflect.get(globalThis, "innerHeight")) || 0;
  const size =
    snapped(record.rect[2], Math.ceil) * snapped(record.rect[3], Math.ceil);
  if (size >= width * height) return 0;
  if (
    record.kind === "text" ||
    /^data:image\/svg|\.svg(?:[?#]|$)/i.test(record.url ?? "")
  )
    return size;
  const natural = (record.natural?.[0] ?? 0) * (record.natural?.[1] ?? 0);
  if (natural === 0) return 0;
  const shown =
    snapped(record.size?.[0] ?? 0, Math.ceil) *
    snapped(record.size?.[1] ?? 0, Math.ceil);
  return shown > natural ? (size * natural) / shown : size;
}

function contentOf(
  record: PaintRecord,
  element: object,
  size: number,
): ContentRecord {
  const time = coarse(record.time);
  const id: unknown = Reflect.get(element, "id");
  const loadTime =
    record.kind === "image"
      ? coarse(record.load ?? state.loads.get(element) ?? record.paint)
      : 0;
  return {
    entryType: "largest-contentful-paint",
    name: "",
    startTime: time,
    duration: 0,
    paintTime: coarse(record.paint),
    renderTime: time,
    loadTime,
    size,
    id: typeof id === "string" ? id : "",
    url: trimmed(record.url ?? ""),
    element,
    identifier: "",
    intersection: enclosing(record.rect),
    naturalWidth: record.natural?.[0] ?? 0,
    naturalHeight: record.natural?.[1] ?? 0,
  };
}

function shareLoad(record: PaintRecord, url: string): void {
  if (record.load == null) return;
  const load = state.backgroundLoads.get(url) ?? record.load;
  state.backgroundLoads.set(url, load);
  record.load = load;
  loadedResource(trimmed(url), "css", coarse(load), coarse(load));
}

function receivePaint(record: PaintRecord): void {
  contentPainted(coarse(record.time));
  const element = state.element?.(record.node);
  if (element == null) return;
  const url = record.url ?? "";
  shareLoad(record, url);
  const identifier: unknown = Reflect.apply(
    Reflect.get(element, "getAttribute") as (name: string) => unknown,
    element,
    ["elementtiming"],
  );
  const size = contentSize(record);
  const root: unknown = Reflect.apply(
    Reflect.get(element, "getRootNode") as () => unknown,
    element,
    [],
  );
  if (
    typeof identifier === "string" &&
    root === Reflect.get(globalThis, "document") &&
    state.timed.get(element) !== url
  ) {
    state.timed.set(element, url);
    queueEntry({
      ...contentOf(record, element, size),
      entryType: "element",
      name: record.kind === "image" ? "image-paint" : "text-paint",
      identifier,
    });
  }
  if (!state.isLcpStopped && state.contentful.get(element) !== url) {
    state.contentful.set(element, url);
    if (size > state.largest) {
      state.largest = size;
      if (
        state.candidate != null &&
        state.candidate.renderTime !== coarse(record.time)
      )
        queueEntry(state.candidate);
      state.candidate = contentOf(record, element, size);
    }
  }
  const { context } = state;
  if (
    context == null ||
    context.interactionId === 0 ||
    record.fresh < context.since ||
    size <= context.largest
  )
    return;
  context.largest = size;
  receiveInteraction(context, contentOf(record, element, size));
}

function receiveInteraction(context: Context, content: ContentRecord): void {
  const isNavigation = context.url != null && context.soft == null;
  if (isNavigation) clock.navigationId += 1 + Math.floor(Math.random() * 9);
  const interaction: InteractionRecord = {
    entryType: "interaction-contentful-paint",
    name: "",
    startTime: context.start,
    duration: Math.round((content.renderTime - context.start) * 10) / 10,
    paintTime: content.paintTime,
    presentationTime: content.renderTime,
    interactionId: context.interactionId,
    content,
  };
  queueEntry(interaction);
  if (context.soft != null) context.soft.largest = interaction;
  if (!isNavigation) return;
  context.soft = {
    entryType: "soft-navigation",
    name: context.url ?? "",
    startTime: context.start,
    duration: interaction.duration,
    paintTime: content.paintTime,
    presentationTime: content.renderTime,
    navigationType: context.navigationType,
    interactionId: context.interactionId,
    largest: interaction,
  };
  queueEntry(context.soft);
}

function receiveFrame(record: Extract<CoreRecord, { type: "frame" }>): void {
  const start = coarse(record.start);
  const end = coarse(record.end);
  const scripts = state.scripts.filter(
    (script) => script.startTime >= start && script.startTime < end,
  );
  state.scripts = state.scripts.filter((script) => script.startTime >= end);
  const events = state.uiEvents.filter((time) => time <= end);
  state.uiEvents = state.uiEvents.filter((time) => time > end);
  const renderStart = record.renderStart === 0 ? 0 : coarse(record.renderStart);
  const layoutStart =
    renderStart !== 0 &&
    state.layoutStart >= renderStart &&
    state.layoutStart <= end
      ? state.layoutStart
      : renderStart;
  queueEntry({
    entryType: "long-animation-frame",
    name: "long-animation-frame",
    startTime: start,
    duration: Math.round(end - start),
    renderStart,
    styleAndLayoutStart: layoutStart,
    firstUIEventTimestamp: events.length === 0 ? 0 : Math.min(...events),
    blockingDuration: Math.round(record.blocking * 10) / 10,
    scripts,
  });
}

function receive(record: CoreRecord): void {
  switch (record.type) {
    case "shift": {
      receiveShift(record);
      break;
    }
    case "paint": {
      receivePaint(record);
      break;
    }
    case "longtask": {
      queueEntry({
        entryType: "longtask",
        name: "self",
        startTime: coarse(record.start),
        duration: Math.round(record.duration),
      });
      break;
    }
    case "frame": {
      receiveFrame(record);
      break;
    }
  }
}

export function pumpTiming(): void {
  if (!state.isEnabled || state.send == null) return;
  const records = state.send({ op: "performance" });
  if (!Array.isArray(records)) return;
  for (const record of records as Array<CoreRecord>) receive(record);
  if (state.candidate == null) return;
  queueEntry(state.candidate);
  state.candidate = null;
}
