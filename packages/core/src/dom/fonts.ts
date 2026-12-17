import type { EventInit } from "#web/events";
import { document, flush, nativeHost, SNDocument } from "#renderer";
import {
  DOMException,
  Event,
  EventTarget,
  family,
  missingArguments,
  withEventHandlers,
} from "#web/events";
import { idl, slotted } from "#web/idl";
import { loadedResource } from "#web/performance";

type FontFaceStatus = "unloaded" | "loading" | "loaded" | "error";

type Described = {
  key: string;
  family: string;
  weight: string;
  style: string;
  stretch: string;
  unicodeRange: string;
  display: string;
  status: FontFaceStatus;
  url?: string;
  start?: number;
  end?: number;
};

type Wanted = {
  families: Array<string>;
  italic: boolean;
  weight: number;
  stretch: number;
};

const CREATE = Symbol("create");
const SIZE =
  /^(?:[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:px|pt|pc|em|rem|ex|ch|cm|mm|q|in|vw|vh|vmin|vmax|%)|xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|larger|smaller)(?:\/\S+)?$/i;
const STRETCHES: Record<string, number> = {
  "ultra-condensed": 50,
  "extra-condensed": 62.5,
  condensed: 75,
  "semi-condensed": 87.5,
  normal: 100,
  "semi-expanded": 112.5,
  expanded: 125,
  "extra-expanded": 150,
  "ultra-expanded": 200,
};
const WEIGHTS: Record<string, number> = {
  normal: 400,
  bold: 700,
  bolder: 700,
  lighter: 100,
};

function ignore(): void {}

class Deferred<T> {
  private resolver: (value: T) => void = ignore;
  private rejecter: (reason: unknown) => void = ignore;
  readonly promise: Promise<T>;

  constructor() {
    this.promise = new Promise<T>((resolve, reject) => {
      this.resolver = resolve;
      this.rejecter = reject;
    });
    void Promise.allSettled([this.promise]);
  }

  resolve(value: T): void {
    this.resolver(value);
  }

  reject(reason: unknown): void {
    this.rejecter(reason);
  }
}

type FaceSlot = {
  deferred: Deferred<FontFace>;
  registry: FontRegistry;
  family: string;
  style: string;
  weight: string;
  stretch: string;
  unicodeRange: string;
  variant: string;
  featureSettings: string;
  variationSettings: string;
  display: string;
  ascentOverride: string;
  descentOverride: string;
  lineGapOverride: string;
  sizeAdjust: string;
  status: FontFaceStatus;
  index: number;
};

const faceSlots = slotted<FaceSlot>();

export class FontFace {
  constructor(token: unknown, registry: unknown) {
    if (token !== CREATE || !(registry instanceof FontRegistry))
      throw new TypeError(
        "Failed to construct 'FontFace': Nativium loads fonts only from @font-face rules",
      );
    faceSlots.slots.set(this, {
      deferred: new Deferred<FontFace>(),
      registry,
      family: "",
      style: "normal",
      weight: "normal",
      stretch: "normal",
      unicodeRange: "U+0-10FFFF",
      variant: "normal",
      featureSettings: "normal",
      variationSettings: "normal",
      display: "auto",
      ascentOverride: "normal",
      descentOverride: "normal",
      lineGapOverride: "normal",
      sizeAdjust: "100%",
      status: "unloaded",
      index: 0,
    });
  }

  get family(): string {
    return faceSlots.slot(this).family;
  }

  set family(value: unknown) {
    faceSlots.slot(this).family = String(value);
  }

  get style(): string {
    return faceSlots.slot(this).style;
  }

  set style(value: unknown) {
    faceSlots.slot(this).style = String(value);
  }

  get weight(): string {
    return faceSlots.slot(this).weight;
  }

  set weight(value: unknown) {
    faceSlots.slot(this).weight = String(value);
  }

  get stretch(): string {
    return faceSlots.slot(this).stretch;
  }

  set stretch(value: unknown) {
    faceSlots.slot(this).stretch = String(value);
  }

  get width(): string {
    return faceSlots.slot(this).stretch;
  }

  set width(value: unknown) {
    faceSlots.slot(this).stretch = String(value);
  }

  get unicodeRange(): string {
    return faceSlots.slot(this).unicodeRange;
  }

  set unicodeRange(value: unknown) {
    faceSlots.slot(this).unicodeRange = String(value);
  }

  get variant(): string {
    return faceSlots.slot(this).variant;
  }

  set variant(value: unknown) {
    faceSlots.slot(this).variant = String(value);
  }

  get featureSettings(): string {
    return faceSlots.slot(this).featureSettings;
  }

  set featureSettings(value: unknown) {
    faceSlots.slot(this).featureSettings = String(value);
  }

  get variationSettings(): string {
    return faceSlots.slot(this).variationSettings;
  }

  set variationSettings(value: unknown) {
    faceSlots.slot(this).variationSettings = String(value);
  }

  get display(): string {
    return faceSlots.slot(this).display;
  }

  set display(value: unknown) {
    faceSlots.slot(this).display = String(value);
  }

  get ascentOverride(): string {
    return faceSlots.slot(this).ascentOverride;
  }

  set ascentOverride(value: unknown) {
    faceSlots.slot(this).ascentOverride = String(value);
  }

  get descentOverride(): string {
    return faceSlots.slot(this).descentOverride;
  }

  set descentOverride(value: unknown) {
    faceSlots.slot(this).descentOverride = String(value);
  }

  get lineGapOverride(): string {
    return faceSlots.slot(this).lineGapOverride;
  }

  set lineGapOverride(value: unknown) {
    faceSlots.slot(this).lineGapOverride = String(value);
  }

  get sizeAdjust(): string {
    return faceSlots.slot(this).sizeAdjust;
  }

  set sizeAdjust(value: unknown) {
    faceSlots.slot(this).sizeAdjust = String(value);
  }

  get status(): FontFaceStatus {
    return faceSlots.slot(this).status;
  }

  get loaded(): Promise<FontFace> {
    return faceSlots.slot(this).deferred.promise;
  }

  async load(): Promise<FontFace> {
    const slot = faceSlots.slot(this);
    if (slot.status === "unloaded") {
      slot.registry.update(this, "loading");
      nativeHost()?.loadFont?.(slot.index);
    }
    return slot.deferred.promise;
  }
}

idl(FontFace);

function describe(face: FontFace, described: Described, index: number): void {
  Object.assign(faceSlots.slot(face), {
    index,
    family: described.family,
    weight: described.weight,
    style: described.style,
    stretch: described.stretch,
    unicodeRange: described.unicodeRange,
    display: described.display,
  });
}

function didSettle(face: FontFace, status: FontFaceStatus): boolean {
  const slot = faceSlots.slot(face);
  if (status === slot.status) return false;
  if (status === "unloaded" && slot.status === "loading") return false;
  slot.status = status;
  if (status === "loaded") slot.deferred.resolve(face);
  else if (status === "error")
    slot.deferred.reject(
      new DOMException("A network error occurred.", "NetworkError"),
    );
  return true;
}

function doesCover(face: FontFace, points: Array<number>): boolean {
  const ranges = faceSlots
    .slot(face)
    .unicodeRange.split(",")
    .map((range) => {
      const [start = "0", end = start] = range.trim().slice(2).split("-", 2);
      return [Number.parseInt(start, 16), Number.parseInt(end, 16)] as const;
    });
  return points.some((point) =>
    ranges.some(([start, end]) => point >= start && point <= end),
  );
}

function rank(face: FontFace, wanted: Wanted): [number, number, number] {
  const slot = faceSlots.slot(face);
  const style = slot.style.split(" ", 1)[0] ?? "normal";
  const order = wanted.italic
    ? ["italic", "oblique", "normal"]
    : ["normal", "oblique", "italic"];
  const [low = 400, high = low] = slot.weight
    .split(" ")
    .map((word) => WEIGHTS[word] ?? Number(word));
  const [narrow = 100, wide = narrow] = slot.stretch
    .split(" ")
    .map((word) => STRETCHES[word] ?? Number(word.replace("%", "")));
  return [
    distance(wanted.stretch, narrow, wide, wanted.stretch > 100),
    order.indexOf(style),
    weightDistance(wanted.weight, low, high),
  ];
}

function distance(
  desired: number,
  low: number,
  high: number,
  isWider: boolean,
): number {
  if (desired >= low && desired <= high) return 0;
  const below = desired - high;
  const above = low - desired;
  if (isWider) return above > 0 ? above : 1000 + below;
  return below > 0 ? below : 1000 + above;
}

function weightDistance(desired: number, low: number, high: number): number {
  if (desired < 400 || desired > 500)
    return distance(desired, low, high, desired > 500);
  if (desired >= low && desired <= high) return 0;
  const below = desired - high;
  const above = low - desired;
  if (above > 0 && low <= 500) return above;
  return below > 0 ? 500 + below : 1000 + above;
}

const loadEvents = family<{ fontfaces: ReadonlyArray<FontFace> }>("fontfaces");

export class FontFaceSetLoadEvent extends Event {
  constructor(
    type: string,
    init: EventInit & { fontfaces?: Array<FontFace> } = {},
  ) {
    if (arguments.length === 0)
      throw missingArguments("FontFaceSetLoadEvent", 1, 0);
    super(type, init);
    loadEvents.init(this, {
      fontfaces: Object.freeze([...(init.fontfaces ?? [])]),
    });
  }

  get fontfaces(): ReadonlyArray<FontFace> {
    return loadEvents.of(this).fontfaces;
  }
}

idl(FontFaceSetLoadEvent);

function parseFont(font: string): Wanted {
  const words = font.trim().match(/"[^"]*"|'[^']*'|[^\s,]+|,/g) ?? [];
  let isItalic = false;
  let weight = 400;
  let stretch = 100;
  let at = 0;
  for (; at < words.length; at += 1) {
    const word = words[at] ?? "";
    if (SIZE.test(word)) break;
    const lower = word.toLowerCase();
    if (lower === "italic" || lower === "oblique") isItalic = true;
    else if (WEIGHTS[lower] != null) weight = WEIGHTS[lower];
    else if (lower !== "normal" && STRETCHES[lower] != null)
      stretch = STRETCHES[lower];
    else if (/^\d+$/.test(lower)) weight = Number(lower);
  }
  if (at >= words.length - 1)
    throw new DOMException(
      `Could not resolve '${font}' as a font.`,
      "SyntaxError",
    );
  const families: Array<string> = [];
  let current: Array<string> = [];
  for (const word of [...words.slice(at + 1), ","]) {
    if (word !== ",") {
      current.push(word.replace(/^(["'])(.*)\1$/, "$2"));
      continue;
    }
    if (current.length > 0) families.push(current.join(" ").toLowerCase());
    current = [];
  }
  return { families, italic: isItalic, weight, stretch };
}

function compare(
  a: [number, number, number],
  b: [number, number, number],
): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function codePoints(text: string): Array<number> {
  const points: Array<number> = Array.from(
    text,
    (character) => character.codePointAt(0) ?? 0,
  );
  return points;
}

class FontRegistry {
  readonly set: FontFaceSet;
  faces: Array<FontFace> = [];
  readonly byKey = new Map<string, FontFace>();
  report = "";
  readyDeferred = new Deferred<FontFaceSet>();
  isLoading = false;
  done: Array<FontFace> = [];
  failed: Array<FontFace> = [];

  constructor(set: FontFaceSet) {
    this.set = set;
    this.readyDeferred.resolve(set);
  }

  record(face: FontFace, status: FontFaceStatus): void {
    if (!didSettle(face, status)) return;
    if (status === "loaded") this.done.push(face);
    else if (status === "error") this.failed.push(face);
  }

  list(): Array<FontFace> {
    this.sync();
    return this.faces;
  }

  matching(font: string, text: string): Array<FontFace> {
    const wanted = parseFont(font);
    const points = codePoints(text);
    const found: Array<FontFace> = [];
    for (const family of wanted.families) {
      const ranked = this.list()
        .filter((face) => faceSlots.slot(face).family.toLowerCase() === family)
        .map((face) => ({ face, rank: rank(face, wanted) }));
      let best = ranked[0]?.rank;
      for (const { rank } of ranked)
        if (best != null && compare(rank, best) < 0) best = rank;
      for (const { face, rank } of ranked)
        if (
          best != null &&
          compare(rank, best) === 0 &&
          doesCover(face, points)
        )
          found.push(face);
    }
    return found;
  }

  recount(): void {
    const isLoading = this.faces.some(
      (face) => faceSlots.slot(face).status === "loading",
    );
    if (isLoading && !this.isLoading) {
      this.isLoading = true;
      this.readyDeferred = new Deferred<FontFaceSet>();
      queueMicrotask(() => {
        this.set.dispatchEvent(new FontFaceSetLoadEvent("loading"));
      });
    }
    if (isLoading || !this.isLoading) return;
    setTimeout(() => {
      if (
        !this.isLoading ||
        this.faces.some((face) => faceSlots.slot(face).status === "loading")
      )
        return;
      this.isLoading = false;
      const done = this.done;
      const failed = this.failed;
      this.done = [];
      this.failed = [];
      this.set.dispatchEvent(
        new FontFaceSetLoadEvent("loadingdone", { fontfaces: done }),
      );
      if (failed.length > 0)
        this.set.dispatchEvent(
          new FontFaceSetLoadEvent("loadingerror", { fontfaces: failed }),
        );
      this.readyDeferred.resolve(this.set);
    }, 0);
  }

  fetch(entry: Described): void {
    const { url, start, end } = entry;
    if (
      url == null ||
      start == null ||
      end == null ||
      (entry.status !== "loaded" && entry.status !== "error")
    )
      return;
    loadedResource(new URL(url, document.baseURI).href, "css", start, end);
  }

  update(face: FontFace, status: FontFaceStatus): void {
    this.record(face, status);
    this.recount();
  }

  sync(): void {
    flush();
    const report = nativeHost()?.fonts?.() ?? "[]";
    if (report === this.report) return;
    this.report = report;
    const described = JSON.parse(report) as Array<Described>;
    const faces: Array<FontFace> = [];
    for (const [index, entry] of described.entries()) {
      let face = this.byKey.get(entry.key);
      if (face == null) {
        face = new FontFace(CREATE, this);
        this.byKey.set(entry.key, face);
      }
      describe(face, entry, index);
      faces.push(face);
      this.fetch(entry);
      this.record(face, entry.status);
    }
    this.faces = faces;
    this.recount();
  }
}

const registries = slotted<FontRegistry>();

export class FontFaceSet extends EventTarget {
  declare onloading: ((event: FontFaceSetLoadEvent) => void) | null;
  declare onloadingdone: ((event: FontFaceSetLoadEvent) => void) | null;
  declare onloadingerror: ((event: FontFaceSetLoadEvent) => void) | null;

  constructor(token?: symbol) {
    super();
    if (token !== CREATE)
      throw new TypeError(
        "Failed to construct 'FontFaceSet': Illegal constructor",
      );
    registries.slots.set(this, new FontRegistry(this));
  }

  get ready(): Promise<FontFaceSet> {
    const registry = registries.slot(this);
    registry.sync();
    return registry.readyDeferred.promise;
  }

  get status(): "loading" | "loaded" {
    const registry = registries.slot(this);
    registry.sync();
    return registry.isLoading ? "loading" : "loaded";
  }

  get size(): number {
    return registries.slot(this).list().length;
  }

  has(face: FontFace): boolean {
    return registries.slot(this).list().includes(face);
  }

  add(face: FontFace): this {
    if (!this.has(face))
      throw new DOMException(
        "Only faces from @font-face rules are supported.",
        "NotSupportedError",
      );
    return this;
  }

  delete(face: FontFace): boolean {
    registries.slot(this);
    void face;
    return false;
  }

  clear(): void {
    registries.slot(this);
  }

  forEach(
    callback: (face: FontFace, key: FontFace, set: FontFaceSet) => void,
    thisArgument?: unknown,
  ): void {
    for (const face of registries.slot(this).list())
      callback.call(thisArgument, face, face, this);
  }

  values(): IterableIterator<FontFace> {
    return registries.slot(this).list().values();
  }

  keys(): IterableIterator<FontFace> {
    return registries.slot(this).list().values();
  }

  *entries(): IterableIterator<[FontFace, FontFace]> {
    for (const face of registries.slot(this).list()) yield [face, face];
  }

  [Symbol.iterator](): IterableIterator<FontFace> {
    return this.values();
  }

  check(font: string, text = " "): boolean {
    return registries
      .slot(this)
      .matching(font, text)
      .every((face) => faceSlots.slot(face).status === "loaded");
  }

  async load(font: string, text = " "): Promise<Array<FontFace>> {
    return Promise.all(
      registries
        .slot(this)
        .matching(font, text)
        .map(async (face) => face.load()),
    );
  }
}

withEventHandlers(FontFaceSet, ["loading", "loadingdone", "loadingerror"]);
idl(FontFaceSet);

const fonts = new FontFaceSet(CREATE);
const registry = registries.slot(fonts);

export function installFonts(): Record<string, unknown> {
  Object.defineProperty(SNDocument.prototype, "fonts", {
    configurable: true,
    enumerable: true,
    get: () => fonts,
  });
  const host = nativeHost();
  if (host != null)
    host.fontsChanged = () => {
      registry.sync();
    };
  return { FontFace, FontFaceSet, FontFaceSetLoadEvent };
}
