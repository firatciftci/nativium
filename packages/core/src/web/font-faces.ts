import type { EventInit } from "./events.ts";
import { commands, OP } from "./canvas-commands.ts";
import { internalFetch, isAllowedURL, policyState } from "./csp.ts";
import {
  DOMException,
  Event,
  EventTarget,
  family,
  missingArguments,
  withEventHandlers,
} from "./events.ts";
import { dropAnswer } from "./fetch.ts";
import { idl, slotted } from "./idl.ts";

export type FontFaceStatus = "unloaded" | "loading" | "loaded" | "error";

type Source = { url: string; isLocal: boolean; format: string };

type Wanted = {
  families: Array<string>;
  italic: boolean;
  weight: number;
  stretch: number;
};

export type FaceBackend = {
  css: () => Array<FontFace>;
  added: (face: FontFace) => void;
  deleted: (face: FontFace) => void;
  changed: (face: FontFace) => void;
};

const CREATE = Symbol("create");
const SIZE =
  /^(?:[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:px|pt|pc|em|rem|ex|ch|cm|mm|q|in|vw|vh|vmin|vmax|%)|xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|larger|smaller)(?:\/\S+)?$/i;
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const IDENT = /^-?(?:[a-z_]|[^\0-\u{7F}])(?:[\w-]|[^\0-\u{7F}])*$/iu;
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
const RESERVED = new Set([
  "serif",
  "sans-serif",
  "cursive",
  "fantasy",
  "monospace",
  "system-ui",
  "emoji",
  "math",
  "fangsong",
  "ui-serif",
  "ui-sans-serif",
  "ui-monospace",
  "ui-rounded",
  "inherit",
  "initial",
  "unset",
  "default",
  "revert",
  "revert-layer",
]);
const VARIANTS = new Set([
  "small-caps",
  "all-small-caps",
  "petite-caps",
  "all-petite-caps",
  "unicase",
  "titling-caps",
  "common-ligatures",
  "no-common-ligatures",
  "discretionary-ligatures",
  "no-discretionary-ligatures",
  "historical-ligatures",
  "no-historical-ligatures",
  "contextual",
  "no-contextual",
  "lining-nums",
  "oldstyle-nums",
  "proportional-nums",
  "tabular-nums",
  "diagonal-fractions",
  "stacked-fractions",
  "ordinal",
  "slashed-zero",
  "jis78",
  "jis83",
  "jis90",
  "jis04",
  "simplified",
  "traditional",
  "full-width",
  "proportional-width",
  "ruby",
  "sub",
  "super",
]);
const DISPLAYS = new Set(["auto", "block", "swap", "fallback", "optional"]);
const FORMATS = new Set([
  "woff",
  "woff2",
  "truetype",
  "opentype",
  "collection",
  "embedded-opentype",
  "svg",
  "woff-variations",
  "woff2-variations",
  "truetype-variations",
  "opentype-variations",
]);
const LOADABLE = new Set([
  "",
  "woff",
  "woff2",
  "truetype",
  "opentype",
  "collection",
  "woff-variations",
  "woff2-variations",
  "truetype-variations",
  "opentype-variations",
]);
const TAGS = new Set(["\0\u{1}\0\0", "OTTO", "true", "wOFF", "wOF2", "ttcf"]);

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

function words(value: string): Array<string> {
  return value
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");
}

function number(text: string): number | null {
  return NUMBER.test(text) ? Number(text) : null;
}

function percent(text: string): number | null {
  if (!text.endsWith("%")) return null;
  const value = number(text.slice(0, -1));
  return value == null || value < 0 ? null : value;
}

function angle(text: string): string | null {
  const match = /^(.+?)(deg|grad|rad|turn)$/.exec(text);
  const value = match == null ? null : number(match[1] ?? "");
  if (match == null || value == null) return null;
  const turns = { deg: 360, grad: 400, rad: 2 * Math.PI, turn: 1 }[
    match[2] as "deg" | "grad" | "rad" | "turn"
  ];
  return Math.abs((value / turns) * 360) <= 90 ? `${value}${match[2]}` : null;
}

function parseStyle(value: string): string | null {
  const [first = "", ...rest] = words(value);
  if (rest.length === 0 && ["normal", "italic", "oblique"].includes(first))
    return first;
  if (first !== "oblique" || rest.length > 2) return null;
  const angles = rest.map((word) => angle(word));
  return angles.includes(null) ? null : ["oblique", ...angles].join(" ");
}

function parseWeight(value: string): string | null {
  const list = words(value);
  if (list.length === 1 && ["auto", "normal", "bold"].includes(list[0] ?? ""))
    return list[0] ?? null;
  if (list.length === 0 || list.length > 2) return null;
  const values = list.map((word) => number(word));
  if (values.some((weight) => weight == null || weight < 1 || weight > 1000))
    return null;
  return values.map(String).join(" ");
}

function parseStretch(value: string): string | null {
  const list = words(value);
  if (list.length === 1 && list[0] === "auto") return "auto";
  if (list.length === 0 || list.length > 2) return null;
  const values = list.map((word) => {
    if (STRETCHES[word] != null) return word;
    const amount = percent(word);
    return amount == null ? null : `${amount}%`;
  });
  return values.includes(null) ? null : values.join(" ");
}

function hex(point: number): string {
  return point.toString(16).toUpperCase();
}

function parseUnicodeRange(value: string): string | null {
  const ranges: Array<string> = [];
  for (const item of value.split(",")) {
    const match = /^u\+([\da-f?]{1,6})(?:-([\da-f]{1,6}))?$/i.exec(item.trim());
    if (match == null) return null;
    const low = match[1] ?? "";
    const high = match.at(2);
    if (low.includes("?") && (high != null || /\?[^?]/.test(low))) return null;
    const start = Number.parseInt(low.replaceAll("?", "0"), 16);
    const end = Number.parseInt(high ?? low.replaceAll("?", "F"), 16);
    if (end > 0x10_ff_ff || start > end) return null;
    ranges.push(
      start === end ? `U+${hex(start)}` : `U+${hex(start)}-${hex(end)}`,
    );
  }
  return ranges.join(", ");
}

function parseVariant(value: string): string | null {
  const list = words(value);
  const [first] = list;
  if (list.length === 1 && (first === "normal" || first === "none"))
    return first;
  return list.length > 0 && list.every((word) => VARIANTS.has(word))
    ? list.join(" ")
    : null;
}

function tagged(
  value: string,
  read: (rest: string) => string | null,
): string | null {
  if (value.trim().toLowerCase() === "normal") return "normal";
  const items: Array<string> = [];
  for (const item of value.split(",")) {
    const match = /^(["'])([\u{20}-\u{7E}]{4})\1(.*)$/u.exec(item.trim());
    if (match == null) return null;
    const rest = read((match[3] ?? "").trim());
    if (rest == null) return null;
    items.push(`"${match[2] ?? ""}"${rest}`);
  }
  return items.join(", ");
}

function parseFeatures(value: string): string | null {
  return tagged(value, (rest) => {
    const lower = rest.toLowerCase();
    if (lower === "" || lower === "on") return "";
    if (lower === "off") return " 0";
    if (!/^\d+$/.test(rest)) return null;
    return Number(rest) === 1 ? "" : ` ${Number(rest)}`;
  });
}

function parseVariations(value: string): string | null {
  return tagged(value, (rest) => {
    const amount = number(rest);
    return amount == null ? null : ` ${amount}`;
  });
}

function parseDisplay(value: string): string | null {
  const lower = value.trim().toLowerCase();
  return DISPLAYS.has(lower) ? lower : null;
}

function parseOverride(value: string): string | null {
  const lower = value.trim().toLowerCase();
  if (lower === "normal") return lower;
  const amount = percent(lower);
  return amount == null ? null : `${amount}%`;
}

function parseSizeAdjust(value: string): string | null {
  const amount = percent(value.trim());
  return amount == null ? null : `${amount}%`;
}

const DESCRIPTORS = {
  ascentOverride: parseOverride,
  descentOverride: parseOverride,
  display: parseDisplay,
  featureSettings: parseFeatures,
  lineGapOverride: parseOverride,
  sizeAdjust: parseSizeAdjust,
  stretch: parseStretch,
  style: parseStyle,
  unicodeRange: parseUnicodeRange,
  variant: parseVariant,
  variationSettings: parseVariations,
  weight: parseWeight,
} as const;

type Descriptor = keyof typeof DESCRIPTORS;

const DEFAULTS: Record<Descriptor, string> = {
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
};

function serializeFamily(name: string): string {
  if (IDENT.test(name) && !RESERVED.has(name.toLowerCase())) return name;
  return `"${name.replaceAll("\\", "\\\\").replaceAll('"', String.raw`\"`)}"`;
}

function readString(text: string, at: number): [string, number] | null {
  const quote = text[at];
  let value = "";
  for (let index = at + 1; index < text.length; index++) {
    const character = text[index] ?? "";
    if (character === "\\") {
      value += text[index + 1] ?? "";
      index += 1;
    } else if (character === quote) return [value, index + 1];
    else value += character;
  }
  return null;
}

function readCall(
  text: string,
  at: number,
  name: string,
): [string, boolean, number] | null {
  if (text.slice(at, at + name.length + 1).toLowerCase() !== `${name}(`)
    return null;
  let index = at + name.length + 1;
  while (/\s/.test(text[index] ?? "")) index++;
  let value: string;
  let isQuoted = false;
  if (text[index] === '"' || text[index] === "'") {
    const read = readString(text, index);
    if (read == null) return null;
    [value, index] = read;
    isQuoted = true;
  } else {
    const close = text.indexOf(")", index);
    if (close === -1) return null;
    value = text.slice(index, close).trim();
    index = close;
  }
  while (/\s/.test(text[index] ?? "")) index++;
  if (text[index] !== ")") return null;
  return [value, isQuoted, index + 1];
}

function skipSpace(text: string, at: number): number {
  let index = at;
  while (/\s/.test(text[index] ?? "")) index++;
  return index;
}

function readSource(text: string, start: number): [Source, number] | null {
  const url = readCall(text, start, "url");
  const local = url == null ? readCall(text, start, "local") : null;
  const read = url ?? local;
  if (read == null) return null;
  const [value, isQuoted] = read;
  if (local != null && !isQuoted && !/^[\w\s-]+$/.test(value)) return null;
  let at = skipSpace(text, read[2]);
  let format = "";
  const hint = readCall(text, at, "format");
  if (hint != null) {
    format = hint[0].toLowerCase();
    if (!FORMATS.has(format)) return null;
    at = skipSpace(text, hint[2]);
  }
  const tech = readCall(text, at, "tech");
  if (tech != null) at = skipSpace(text, tech[2]);
  return [{ url: value, isLocal: local != null, format }, at];
}

export function parseSources(text: string): Array<Source> | null {
  const sources: Array<Source> = [];
  let at = skipSpace(text, 0);
  while (at < text.length) {
    const read = readSource(text, at);
    if (read == null) return null;
    sources.push(read[0]);
    at = read[1];
    if (at >= text.length) break;
    if (text[at] !== ",") return null;
    at = skipSpace(text, at + 1);
  }
  return sources.length === 0 ? null : sources;
}

function isFont(bytes: ArrayBuffer): boolean {
  try {
    return commands.query(OP.fontCheck, [], bytes)[0] === 1;
  } catch {
    const head = new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength));
    return TAGS.has(String.fromCodePoint(...head));
  }
}

export function storeFont(bytes: ArrayBuffer | null): number {
  try {
    return bytes == null
      ? (commands.numbers(OP.fontReserve, [])[0] ?? 0)
      : (commands.numbers(OP.fontStore, [], bytes)[0] ?? 0);
  } catch {
    return 0;
  }
}

export function releaseFont(id: number): void {
  if (id === 0) return;
  try {
    commands.query(OP.fontRelease, [id]);
  } catch {}
}

type FaceSlot = Record<Descriptor, string> & {
  deferred: Deferred<FontFace>;
  family: string;
  name: string;
  status: FontFaceStatus;
  sources: Array<Source> | null;
  bytes: ArrayBuffer | null;
  local: string | null;
  load: ((face: FontFace) => void) | null;
  sets: Set<FaceList>;
  isCSS: boolean;
};

const faceSlots = slotted<FaceSlot>();
const lists = slotted<FaceList>();

function networkError(): DOMException {
  return new DOMException("A network error occurred.", "NetworkError");
}

export function settle(
  face: FontFace,
  status: FontFaceStatus,
  error?: DOMException,
): void {
  const slot = faceSlots.slot(face);
  if (status === slot.status) return;
  if (status === "unloaded" && slot.status === "loading") return;
  slot.status = status;
  if (status === "loaded") slot.deferred.resolve(face);
  else if (status === "error") slot.deferred.reject(error ?? networkError());
  for (const list of slot.sets) list.observe(face, status);
}

function hasLocalFont(name: string): boolean {
  try {
    return commands.query(OP.fontLocal, [commands.string(name)])[0] === 1;
  } catch {
    return false;
  }
}

async function fetchSource(
  source: Source,
  base: string,
): Promise<ArrayBuffer | null> {
  if (!LOADABLE.has(source.format)) return null;
  let href: string;
  try {
    href = new URL(source.url, base).href;
  } catch {
    return null;
  }
  if (!isAllowedURL(policyState.current(), "font-src", href)) return null;
  try {
    const response = await internalFetch(href, {
      mode: "cors",
      credentials: "same-origin",
    });
    if (!response.ok) {
      dropAnswer(response);
      return null;
    }
    const bytes = await response.arrayBuffer();
    return isFont(bytes) ? bytes : null;
  } catch {
    return null;
  }
}

async function fetchFont(
  sources: Array<Source>,
  base: string,
): Promise<ArrayBuffer | string | null> {
  for (const source of sources) {
    if (source.isLocal) {
      if (hasLocalFont(source.url)) return source.url;
      continue;
    }
    const bytes = await fetchSource(source, base);
    if (bytes != null) return bytes;
  }
  return null;
}

function scriptLoader(base: () => string): (face: FontFace) => void {
  return (face) => {
    const slot = faceSlots.slot(face);
    settle(face, "loading");
    void fetchFont(slot.sources ?? [], base()).then((found) => {
      if (typeof found === "string") slot.local = found;
      else slot.bytes = found;
      settle(face, found == null ? "error" : "loaded");
    });
  };
}

const defaultBase = {
  current: (): string => {
    const location = Reflect.get(globalThis, "location") as
      | { href?: string }
      | undefined;
    return location?.href ?? "about:blank";
  },
};

export function setFontBase(base: () => string): void {
  defaultBase.current = base;
}

function copy(source: ArrayBuffer | ArrayBufferView): ArrayBuffer {
  const view =
    source instanceof ArrayBuffer
      ? new Uint8Array(source)
      : new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  return new Uint8Array(view).buffer;
}

function setter(face: FontFace, key: Descriptor, value: unknown): void {
  const text = String(value);
  const parsed = DESCRIPTORS[key](text);
  if (parsed == null)
    throw new DOMException(
      `Failed to set the '${key}' property on 'FontFace': Failed to set '${text}' as a property value.`,
      "SyntaxError",
    );
  const slot = faceSlots.slot(face);
  slot[key] = parsed;
  for (const list of slot.sets) list.backend.changed(face);
}

function readDescriptors(
  descriptors: unknown,
): Partial<Record<Descriptor, string>> {
  if (
    descriptors != null &&
    typeof descriptors !== "object" &&
    typeof descriptors !== "function"
  )
    throw new TypeError(
      "Failed to construct 'FontFace': The provided value is not of type 'FontFaceDescriptors'.",
    );
  const given: Partial<Record<Descriptor, string>> = {};
  if (descriptors == null) return given;
  for (const key of Object.keys(DESCRIPTORS) as Array<Descriptor>) {
    const value: unknown = Reflect.get(descriptors, key);
    if (value !== undefined) given[key] = String(value);
  }
  return given;
}

function applyDescriptors(
  slot: FaceSlot,
  given: Partial<Record<Descriptor, string>>,
): string | null {
  for (const key of Object.keys(DESCRIPTORS) as Array<Descriptor>) {
    const value = given[key];
    if (value == null) continue;
    const parsed = DESCRIPTORS[key](value);
    if (parsed == null) return value;
    slot[key] = parsed;
  }
  return null;
}

function fail(slot: FaceSlot, error: DOMException): void {
  slot.status = "error";
  slot.deferred.reject(error);
}

function loadBytes(face: FontFace, slot: FaceSlot, bytes: ArrayBuffer): void {
  if (!isFont(bytes)) {
    fail(
      slot,
      new DOMException("Invalid font data in ArrayBuffer.", "SyntaxError"),
    );
    return;
  }
  slot.bytes = bytes;
  slot.status = "loaded";
  slot.deferred.resolve(face);
}

function readText(slot: FaceSlot, text: string): void {
  slot.sources = parseSources(text);
  if (slot.sources == null)
    fail(
      slot,
      new DOMException(
        `The source provided ('${text}') could not be parsed as a value list.`,
        "SyntaxError",
      ),
    );
  else slot.load = scriptLoader(() => defaultBase.current());
}

export function startLoad(face: FontFace): void {
  const slot = faceSlots.slot(face);
  if (slot.status === "unloaded") slot.load?.(face);
}

export class FontFace {
  constructor(...args: Array<unknown>) {
    const slot: FaceSlot = {
      ...DEFAULTS,
      deferred: new Deferred<FontFace>(),
      family: "",
      name: "",
      status: "unloaded",
      sources: null,
      bytes: null,
      local: null,
      load: null,
      sets: new Set(),
      isCSS: args[0] === CREATE,
    };
    faceSlots.slots.set(this, slot);
    if (slot.isCSS) return;
    if (args.length < 2) throw missingArguments("FontFace", 2, args.length);
    const [name, source, descriptors] = args;
    slot.name = String(name);
    const isBuffer =
      source instanceof ArrayBuffer || ArrayBuffer.isView(source);
    slot.family = isBuffer ? slot.name : serializeFamily(slot.name);
    const text = isBuffer ? "" : String(source);
    const invalid = applyDescriptors(slot, readDescriptors(descriptors));
    if (invalid != null)
      fail(
        slot,
        new DOMException(
          `Failed to set '${invalid}' as a property value.`,
          "SyntaxError",
        ),
      );
    else if (isBuffer) loadBytes(this, slot, copy(source));
    else readText(slot, text);
  }

  get family(): string {
    return faceSlots.slot(this).family;
  }

  set family(value: unknown) {
    const slot = faceSlots.slot(this);
    slot.family = String(value);
    slot.name = slot.family;
    for (const list of slot.sets) list.backend.changed(this);
  }

  get style(): string {
    return faceSlots.slot(this).style;
  }

  set style(value: unknown) {
    setter(this, "style", value);
  }

  get weight(): string {
    return faceSlots.slot(this).weight;
  }

  set weight(value: unknown) {
    setter(this, "weight", value);
  }

  get stretch(): string {
    return faceSlots.slot(this).stretch;
  }

  set stretch(value: unknown) {
    setter(this, "stretch", value);
  }

  get width(): string {
    return faceSlots.slot(this).stretch;
  }

  set width(value: unknown) {
    setter(this, "stretch", value);
  }

  get unicodeRange(): string {
    return faceSlots.slot(this).unicodeRange;
  }

  set unicodeRange(value: unknown) {
    setter(this, "unicodeRange", value);
  }

  get variant(): string {
    return faceSlots.slot(this).variant;
  }

  set variant(value: unknown) {
    setter(this, "variant", value);
  }

  get featureSettings(): string {
    return faceSlots.slot(this).featureSettings;
  }

  set featureSettings(value: unknown) {
    setter(this, "featureSettings", value);
  }

  get variationSettings(): string {
    return faceSlots.slot(this).variationSettings;
  }

  set variationSettings(value: unknown) {
    setter(this, "variationSettings", value);
  }

  get display(): string {
    return faceSlots.slot(this).display;
  }

  set display(value: unknown) {
    setter(this, "display", value);
  }

  get ascentOverride(): string {
    return faceSlots.slot(this).ascentOverride;
  }

  set ascentOverride(value: unknown) {
    setter(this, "ascentOverride", value);
  }

  get descentOverride(): string {
    return faceSlots.slot(this).descentOverride;
  }

  set descentOverride(value: unknown) {
    setter(this, "descentOverride", value);
  }

  get lineGapOverride(): string {
    return faceSlots.slot(this).lineGapOverride;
  }

  set lineGapOverride(value: unknown) {
    setter(this, "lineGapOverride", value);
  }

  get sizeAdjust(): string {
    return faceSlots.slot(this).sizeAdjust;
  }

  set sizeAdjust(value: unknown) {
    setter(this, "sizeAdjust", value);
  }

  get status(): FontFaceStatus {
    return faceSlots.slot(this).status;
  }

  get loaded(): Promise<FontFace> {
    return faceSlots.slot(this).deferred.promise;
  }

  async load(): Promise<FontFace> {
    startLoad(this);
    return faceSlots.slot(this).deferred.promise;
  }
}

idl(FontFace);

export type CSSFace = {
  key: string;
  family: string;
  weight: string;
  style: string;
  stretch: string;
  unicodeRange: string;
  display: string;
};

export function cssFace(
  set: FontFaceSet,
  load: (face: FontFace) => void,
): FontFace {
  const face = new FontFace(CREATE);
  const slot = faceSlots.slot(face);
  slot.load = load;
  slot.sets.add(lists.slot(set));
  return face;
}

export function describeCSSFace(face: FontFace, described: CSSFace): void {
  Object.assign(faceSlots.slot(face), {
    family: described.family,
    name: described.family,
    weight: described.weight,
    style: described.style,
    stretch: described.stretch,
    unicodeRange: described.unicodeRange,
    display: described.display,
  });
}

export function scriptFace(face: FontFace): {
  name: string;
  status: FontFaceStatus;
  bytes: ArrayBuffer | null;
  local: string | null;
  descriptors: Record<Descriptor, string>;
} {
  const slot = faceSlots.slot(face);
  const descriptors = { ...DEFAULTS };
  for (const key of Object.keys(DEFAULTS) as Array<Descriptor>)
    descriptors[key] = slot[key];
  return {
    name: slot.name,
    status: slot.status,
    bytes: slot.bytes,
    local: slot.local,
    descriptors,
  };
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

function rank(face: FontFace, wanted: Wanted): [number, number, number] {
  const slot = faceSlots.slot(face);
  const style = slot.style.split(" ", 1)[0] ?? "normal";
  const order = wanted.italic
    ? ["italic", "oblique", "normal"]
    : ["normal", "oblique", "italic"];
  const [low = 400, high = low] = slot.weight
    .split(" ")
    .map((word) => WEIGHTS[word] ?? (word === "auto" ? 400 : Number(word)));
  const [narrow = 100, wide = narrow] = slot.stretch
    .split(" ")
    .map(
      (word) =>
        STRETCHES[word] ??
        (word === "auto" ? 100 : Number(word.replace("%", ""))),
    );
  return [
    distance(wanted.stretch, narrow, wide, wanted.stretch > 100),
    order.indexOf(style),
    weightDistance(wanted.weight, low, high),
  ];
}

function compare(
  a: [number, number, number],
  b: [number, number, number],
): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function parseFont(font: string): Wanted {
  const tokens = font.trim().match(/"[^"]*"|'[^']*'|[^\s,]+|,/g) ?? [];
  let isItalic = false;
  let weight = 400;
  let stretch = 100;
  let at = 0;
  for (; at < tokens.length; at += 1) {
    const word = tokens[at] ?? "";
    if (SIZE.test(word)) break;
    const lower = word.toLowerCase();
    if (lower === "italic" || lower === "oblique") isItalic = true;
    else if (WEIGHTS[lower] != null) weight = WEIGHTS[lower];
    else if (lower !== "normal" && STRETCHES[lower] != null)
      stretch = STRETCHES[lower];
    else if (/^\d+$/.test(lower)) weight = Number(lower);
  }
  if (at >= tokens.length - 1)
    throw new DOMException(
      `Could not resolve '${font}' as a font.`,
      "SyntaxError",
    );
  const families: Array<string> = [];
  let current: Array<string> = [];
  for (const word of [...tokens.slice(at + 1), ","]) {
    if (word !== ",") {
      current.push(word.replace(/^(["'])(.*)\1$/, "$2"));
      continue;
    }
    if (current.length > 0) families.push(current.join(" ").toLowerCase());
    current = [];
  }
  return { families, italic: isItalic, weight, stretch };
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

class FaceList {
  readonly set: FontFaceSet;
  readonly backend: FaceBackend;
  scripts: Array<FontFace> = [];
  ready = new Deferred<FontFaceSet>();
  isLoading = false;
  done: Array<FontFace> = [];
  failed: Array<FontFace> = [];

  constructor(set: FontFaceSet, backend: FaceBackend, isReady: boolean) {
    this.set = set;
    this.backend = backend;
    if (isReady) this.ready.resolve(set);
  }

  list(): Array<FontFace> {
    return [...this.backend.css(), ...this.scripts];
  }

  observe(face: FontFace, status: FontFaceStatus): void {
    if (status === "loaded") this.done.push(face);
    else if (status === "error") this.failed.push(face);
    if (this.scripts.includes(face)) this.backend.changed(face);
    this.recount();
  }

  matching(font: string, text: string): Array<FontFace> {
    const wanted = parseFont(font);
    const points = Array.from(
      text,
      (character) => character.codePointAt(0) ?? 0,
    );
    const found: Array<FontFace> = [];
    const faces = this.list();
    for (const name of wanted.families) {
      const ranked = faces
        .filter((face) => faceSlots.slot(face).name.toLowerCase() === name)
        .map((face) => ({ face, rank: rank(face, wanted) }));
      let best = ranked[0]?.rank;
      for (const { rank: next } of ranked)
        if (best != null && compare(next, best) < 0) best = next;
      for (const { face, rank: next } of ranked)
        if (
          best != null &&
          compare(next, best) === 0 &&
          doesCover(face, points)
        )
          found.push(face);
    }
    return found;
  }

  recount(): void {
    const faces = this.list();
    const isLoading = faces.some(
      (face) => faceSlots.slot(face).status === "loading",
    );
    if (isLoading && !this.isLoading) {
      this.isLoading = true;
      this.ready = new Deferred<FontFaceSet>();
      queueMicrotask(() => {
        this.set.dispatchEvent(new FontFaceSetLoadEvent("loading"));
      });
    }
    if (isLoading || !this.isLoading) return;
    setTimeout(() => {
      if (
        !this.isLoading ||
        this.list().some((face) => faceSlots.slot(face).status === "loading")
      )
        return;
      this.isLoading = false;
      const { done, failed } = this;
      this.done = [];
      this.failed = [];
      this.set.dispatchEvent(
        new FontFaceSetLoadEvent("loadingdone", { fontfaces: done }),
      );
      if (failed.length > 0)
        this.set.dispatchEvent(
          new FontFaceSetLoadEvent("loadingerror", { fontfaces: failed }),
        );
      this.ready.resolve(this.set);
    }, 0);
  }
}

const iterators = new WeakMap<
  object,
  { items: Array<FontFace>; index: number }
>();

const ITERATOR_PROTOTYPE = Object.create(
  Reflect.getPrototypeOf(new Set().values()),
  {
    next: {
      configurable: true,
      enumerable: true,
      writable: true,
      value: function next(this: unknown): { done: boolean; value: unknown } {
        const state =
          typeof this === "object" && this != null ? iterators.get(this) : null;
        if (state == null) throw new TypeError("Illegal invocation");
        if (state.index >= state.items.length)
          return { done: true, value: undefined };
        const value = state.items[state.index];
        state.index += 1;
        return { done: false, value };
      },
    },
    [Symbol.toStringTag]: { configurable: true, value: "FontFaceSet Iterator" },
  },
) as object;

function iterate<T>(items: Array<T>): IterableIterator<T> {
  const result = Object.create(ITERATOR_PROTOTYPE) as IterableIterator<T>;
  iterators.set(result, { items: items as Array<FontFace>, index: 0 });
  return result;
}

function isFace(value: unknown): value is FontFace {
  return (
    typeof value === "object" && value != null && faceSlots.slots.has(value)
  );
}

export class FontFaceSet extends EventTarget {
  declare onloading: ((event: FontFaceSetLoadEvent) => void) | null;
  declare onloadingdone: ((event: FontFaceSetLoadEvent) => void) | null;
  declare onloadingerror: ((event: FontFaceSetLoadEvent) => void) | null;
  declare [Symbol.iterator]: () => IterableIterator<FontFace>;

  constructor(token?: unknown, backend?: FaceBackend, isReady = true) {
    super();
    if (token !== CREATE || backend == null)
      throw new TypeError(
        "Failed to construct 'FontFaceSet': Illegal constructor",
      );
    lists.slots.set(this, new FaceList(this, backend, isReady));
  }

  get ready(): Promise<FontFaceSet> {
    const list = lists.slot(this);
    list.list();
    return list.ready.promise;
  }

  get status(): "loading" | "loaded" {
    const list = lists.slot(this);
    list.list();
    return list.isLoading ? "loading" : "loaded";
  }

  get size(): number {
    return lists.slot(this).list().length;
  }

  has(...args: Array<unknown>): boolean {
    if (args.length === 0) throw missingArguments("FontFaceSet", 1, 0, "has");
    const [face] = args;
    if (!isFace(face))
      throw new TypeError(
        "Failed to execute 'has' on 'FontFaceSet': parameter 1 is not of type 'FontFace'.",
      );
    return lists.slot(this).list().includes(face);
  }

  add(...args: Array<unknown>): this {
    if (args.length === 0) throw missingArguments("FontFaceSet", 1, 0, "add");
    const [face] = args;
    if (!isFace(face))
      throw new TypeError(
        "Failed to execute 'add' on 'FontFaceSet': parameter 1 is not of type 'FontFace'.",
      );
    const list = lists.slot(this);
    if (list.list().includes(face)) return this;
    list.scripts.push(face);
    faceSlots.slot(face).sets.add(list);
    list.backend.added(face);
    list.recount();
    return this;
  }

  delete(...args: Array<unknown>): boolean {
    if (args.length === 0)
      throw missingArguments("FontFaceSet", 1, 0, "delete");
    const [face] = args;
    if (!isFace(face))
      throw new TypeError(
        "Failed to execute 'delete' on 'FontFaceSet': parameter 1 is not of type 'FontFace'.",
      );
    const list = lists.slot(this);
    const index = list.scripts.indexOf(face);
    if (index === -1) return false;
    list.scripts.splice(index, 1);
    faceSlots.slot(face).sets.delete(list);
    list.backend.deleted(face);
    list.recount();
    return true;
  }

  clear(): void {
    const list = lists.slot(this);
    const removed = list.scripts;
    list.scripts = [];
    for (const face of removed) {
      faceSlots.slot(face).sets.delete(list);
      list.backend.deleted(face);
    }
    list.recount();
  }

  forEach(
    callback: (face: FontFace, key: FontFace, set: FontFaceSet) => void,
    thisArgument?: unknown,
  ): void {
    for (const face of lists.slot(this).list())
      callback.call(thisArgument, face, face, this);
  }

  values(): IterableIterator<FontFace> {
    return iterate(lists.slot(this).list());
  }

  keys(): IterableIterator<FontFace> {
    return iterate(lists.slot(this).list());
  }

  entries(): IterableIterator<[FontFace, FontFace]> {
    return iterate(
      lists
        .slot(this)
        .list()
        .map((face): [FontFace, FontFace] => [face, face]),
    );
  }

  check(...args: Array<unknown>): boolean {
    if (args.length === 0) throw missingArguments("FontFaceSet", 1, 0, "check");
    const [font, text = " "] = args;
    let found: Array<FontFace>;
    try {
      found = lists.slot(this).matching(String(font), String(text));
    } catch (error) {
      if (error instanceof DOMException)
        throw new DOMException(
          `Failed to execute 'check' on 'FontFaceSet': ${error.message}`,
          error.name,
        );
      throw error;
    }
    return found.every((face) => faceSlots.slot(face).status === "loaded");
  }

  async load(...args: Array<unknown>): Promise<Array<FontFace>> {
    if (args.length === 0) throw missingArguments("FontFaceSet", 1, 0, "load");
    const [font, text = " "] = args;
    const found = lists.slot(this).matching(String(font), String(text));
    return Promise.all(found.map(async (face) => face.load()));
  }
}

const values: unknown = Reflect.get(FontFaceSet.prototype, "values");
Object.defineProperty(FontFaceSet.prototype, Symbol.iterator, {
  configurable: true,
  writable: true,
  value: values,
});
withEventHandlers(FontFaceSet, ["loading", "loadingdone", "loadingerror"]);
idl(FontFaceSet);

export function createFontFaceSet(
  backend: FaceBackend,
  isReady: boolean,
): FontFaceSet {
  return new FontFaceSet(CREATE, backend, isReady);
}

export function workerFonts(): FontFaceSet {
  return createFontFaceSet(
    { css: () => [], added: ignore, deleted: ignore, changed: ignore },
    false,
  );
}
