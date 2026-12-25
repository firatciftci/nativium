import type { SNDocument } from "#renderer";
import { html, nativeHost, onLayout, slots, SNElement } from "#renderer";
import { held } from "./callback-realms.ts";
import { DOMException } from "./events.ts";
import { DOMRectReadOnly } from "./geometry.ts";
import { idl, slotted } from "./idl.ts";

type Box = { x: number; y: number; width: number; height: number };

type EntryFields = {
  target: SNElement;
  time: number;
  isIntersecting: boolean;
  intersectionRatio: number;
  boundingClientRect: DOMRectReadOnly;
  intersectionRect: DOMRectReadOnly;
  rootBounds: DOMRectReadOnly | null;
};

const ENTRY = Symbol("IntersectionObserverEntry");
const entries = slotted<EntryFields>();

export class IntersectionObserverEntry {
  constructor(token?: symbol, fields?: EntryFields) {
    if (token !== ENTRY || fields == null)
      throw new TypeError(
        "Failed to construct 'IntersectionObserverEntry': Illegal constructor",
      );
    entries.slots.set(this, fields);
  }

  get time(): number {
    return entries.slot(this).time;
  }

  get rootBounds(): DOMRectReadOnly | null {
    return entries.slot(this).rootBounds;
  }

  get boundingClientRect(): DOMRectReadOnly {
    return entries.slot(this).boundingClientRect;
  }

  get intersectionRect(): DOMRectReadOnly {
    return entries.slot(this).intersectionRect;
  }

  get isIntersecting(): boolean {
    return entries.slot(this).isIntersecting;
  }

  get isVisible(): boolean {
    entries.slot(this);
    return false;
  }

  get intersectionRatio(): number {
    return entries.slot(this).intersectionRatio;
  }

  get target(): SNElement {
    return entries.slot(this).target;
  }
}

idl(IntersectionObserverEntry);

type Options = {
  root?: SNElement | SNDocument | null;
  rootMargin?: string;
  scrollMargin?: string;
  threshold?: number | Array<number>;
};

type Callback = (
  entries: Array<IntersectionObserverEntry>,
  observer: IntersectionObserver,
) => void;

const observers = new Set<IntersectionObserver>();
type Overflow = "visible" | "clip" | "scroll";

const state = { isScheduled: false, scrollers: new Map<SNElement, Overflow>() };

function readOnly({ x, y, width, height }: Box): DOMRectReadOnly {
  return new DOMRectReadOnly(x, y, width, height);
}

function intersect(a: Box, b: Box): Box | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  if (right < x || bottom < y) return null;
  return { x, y, width: right - x, height: bottom - y };
}

function overflowOf(element: SNElement): Overflow {
  const cached = state.scrollers.get(element);
  if (cached != null) return cached;
  const computed = nativeHost()?.computed;
  const overflow = `${computed?.(slots(element).nodeId, "overflow-x") ?? ""} ${computed?.(slots(element).nodeId, "overflow-y") ?? ""}`;
  const kind = /hidden|scroll|auto/.test(overflow)
    ? "scroll"
    : overflow.includes("clip")
      ? "clip"
      : "visible";
  state.scrollers.set(element, kind);
  return kind;
}

function viewport(): Box {
  const [width = 0, height = 0] = nativeHost()?.viewport?.() ?? [];
  return { x: 0, y: 0, width, height };
}

const CONSTRUCT = "Failed to construct 'IntersectionObserver': ";
const MARGIN = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(px|%)$/i;

type Margin = { value: number; isPercent: boolean };

function parseMargins(
  text: string,
  name: string,
): [Margin, Margin, Margin, Margin] {
  const parts = text.split(/[\t\n\f\r ]+/).filter((part) => part !== "");
  const parsed: Array<Margin> = [];
  for (const part of parts) {
    if (parsed.length === 4)
      throw new DOMException(
        `${CONSTRUCT}Extra text found at the end of ${name}.`,
        "SyntaxError",
      );
    const match = MARGIN.exec(part);
    if (match == null)
      throw new DOMException(
        `${CONSTRUCT}${name} must be specified in absolute length units or percent.`,
        "SyntaxError",
      );
    const isPercent = match[2] === "%";
    const value = Number(match[1]);
    parsed.push({ value: isPercent ? value : Math.floor(value), isPercent });
  }
  const zero = { value: 0, isPercent: false };
  const [top = zero, right = top, bottom = top, left = right] = parsed;
  return [top, right, bottom, left];
}

function marginValue({ value, isPercent }: Margin, size: number): number {
  return isPercent ? (value / 100) * size : value;
}

function serializeMargins(margins: Array<Margin>): string {
  return margins
    .map(({ value, isPercent }) => `${value}${isPercent ? "%" : "px"}`)
    .join(" ");
}

function expand(box: Box, margins: Array<Margin>): Box {
  const [top = 0, right = 0, bottom = 0, left = 0] = margins.map(
    (margin, index) =>
      marginValue(margin, index % 2 === 0 ? box.height : box.width),
  );
  return {
    x: box.x - left,
    y: box.y - top,
    width: box.width + left + right,
    height: box.height + top + bottom,
  };
}

function thresholdsOf(threshold: number | Array<number>): Array<number> {
  const values = (Array.isArray(threshold) ? threshold : [threshold]).map(
    Number,
  );
  if (values.some((value) => !Number.isFinite(value)))
    throw new TypeError(
      `${CONSTRUCT}Failed to read the 'threshold' property from 'IntersectionObserverInit': The provided double value is non-finite.`,
    );
  if (values.some((value) => value < 0 || value > 1))
    throw new RangeError(
      `${CONSTRUCT}Threshold values must be numbers between 0 and 1`,
    );
  return values.length === 0
    ? [0]
    : values.map((value) => Math.fround(value)).toSorted((a, b) => a - b);
}

type ObserverSlot = {
  callback: Callback;
  targets: Map<SNElement, { index: number; isIntersecting: boolean }>;
  records: Array<IntersectionObserverEntry>;
  margins: [Margin, Margin, Margin, Margin];
  scrollMargins: [Margin, Margin, Margin, Margin];
  root: SNElement | SNDocument | null;
  thresholds: ReadonlyArray<number>;
};

const intersections = slotted<ObserverSlot>();

function measure(
  slot: ObserverSlot,
  target: SNElement,
  bounds: Box,
  time: number,
): IntersectionObserverEntry {
  const box = target.getBoundingClientRect();
  let visible: Box | null = target.isConnected ? box : null;
  for (
    let ancestor = slots(target).parent;
    visible != null && ancestor instanceof SNElement && ancestor !== slot.root;
    ancestor = slots(ancestor).parent
  ) {
    const overflow = ancestor === html ? "visible" : overflowOf(ancestor);
    if (overflow === "clip")
      visible = intersect(visible, ancestor.getBoundingClientRect());
    else if (overflow === "scroll")
      visible = intersect(
        visible,
        expand(ancestor.getBoundingClientRect(), slot.scrollMargins),
      );
  }
  visible = visible == null ? null : intersect(visible, bounds);
  const area = box.width * box.height;
  const ratio =
    visible == null
      ? 0
      : area > 0
        ? Math.fround((visible.width * visible.height) / area)
        : 1;
  return new IntersectionObserverEntry(ENTRY, {
    target,
    time,
    isIntersecting: visible != null,
    intersectionRatio: ratio,
    boundingClientRect: readOnly(box),
    intersectionRect: readOnly(visible ?? { x: 0, y: 0, width: 0, height: 0 }),
    rootBounds: readOnly(bounds),
  });
}

function takeRecords(slot: ObserverSlot): Array<IntersectionObserverEntry> {
  const { records } = slot;
  slot.records = [];
  return records;
}

function check(observer: IntersectionObserver): void {
  const slot = intersections.slot(observer);
  const { root, margins, thresholds } = slot;
  const rootBox =
    root instanceof SNElement ? root.getBoundingClientRect() : viewport();
  const bounds = expand(rootBox, margins);
  const time = performance.now();
  for (const [target, previous] of slot.targets) {
    const entry = measure(slot, target, bounds, time);
    const index = entry.isIntersecting
      ? thresholds.filter((value) => entry.intersectionRatio >= value).length
      : 0;
    if (
      index === previous.index &&
      entry.isIntersecting === previous.isIntersecting
    )
      continue;
    slot.targets.set(target, { index, isIntersecting: entry.isIntersecting });
    slot.records.push(entry);
  }
  if (slot.records.length > 0) slot.callback(takeRecords(slot), observer);
}

export class IntersectionObserver {
  constructor(callback: Callback, options: Options = {}) {
    intersections.slots.set(this, {
      callback: held(callback),
      targets: new Map(),
      records: [],
      margins: parseMargins(options.rootMargin ?? "", "rootMargin"),
      scrollMargins: parseMargins(options.scrollMargin ?? "", "scrollMargin"),
      root: options.root ?? null,
      thresholds: thresholdsOf(options.threshold ?? 0),
    });
  }

  get root(): SNElement | SNDocument | null {
    return intersections.slot(this).root;
  }

  get rootMargin(): string {
    return serializeMargins(intersections.slot(this).margins);
  }

  get scrollMargin(): string {
    return serializeMargins(intersections.slot(this).scrollMargins);
  }

  get thresholds(): ReadonlyArray<number> {
    return intersections.slot(this).thresholds;
  }

  observe(target: SNElement): void {
    const { targets } = intersections.slot(this);
    if (targets.has(target)) return;
    targets.set(target, { index: -1, isIntersecting: false });
    observers.add(this);
    schedule();
  }

  unobserve(target: SNElement): void {
    const { targets } = intersections.slot(this);
    targets.delete(target);
    if (targets.size === 0) observers.delete(this);
  }

  disconnect(): void {
    intersections.slot(this).targets.clear();
    observers.delete(this);
  }

  takeRecords(): Array<IntersectionObserverEntry> {
    return takeRecords(intersections.slot(this));
  }
}

idl(IntersectionObserver);

function checkAll(): void {
  state.isScheduled = false;
  state.scrollers.clear();
  for (const observer of observers) check(observer);
}

function schedule(): void {
  if (state.isScheduled) return;
  state.isScheduled = true;
  setTimeout(checkAll, 0);
}

onLayout(() => {
  if (observers.size > 0) schedule();
});
