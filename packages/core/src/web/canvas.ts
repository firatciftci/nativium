import { nativeHost } from "#connection";
import { commands, OP } from "./canvas-commands.ts";
import {
  dispatch,
  DOMException,
  EventTarget,
  trust,
  withEventHandlers,
} from "./events.ts";
import { Blob, blobBytes } from "./form-data.ts";
import {
  DOMMatrix,
  DOMMatrixReadOnly,
  DOMPoint,
  DOMPointReadOnly,
  DOMQuad,
  DOMRect,
  DOMRectList,
  DOMRectReadOnly,
  matrixInit,
} from "./geometry.ts";
import { registerHostType } from "./host-types.ts";
import { idl, illegal, mixin, slotted } from "./idl.ts";
import { part } from "./parts.ts";

type Matrix = [number, number, number, number, number, number];
type Rgba = [number, number, number, number];
type Paint = CanvasGradient | CanvasPattern | { color: string; rgba: Rgba };

const INTERNAL = Symbol("canvas");

function illegalConstructor(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

export type CanvasSource = {
  kind: "image" | "canvas";
  id: number;
  width: number;
  height: number;
};

export type SurfaceOwner = {
  fontBase: () => number;
  direction: () => "ltr" | "rtl";
  color: () => string;
  presented?: (isChanged: boolean) => void;
};

type Resolver = (value: object) => CanvasSource | null | undefined;

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const parsedFonts = new Map<string, string>();
const DEFAULT_FONT = "10px sans-serif";

function withSmallCaps(font: string, isSmallCaps: boolean): string {
  const words = font.split(" ");
  const size = words.findIndex((word) => /^[\d.e+-]+px$/.test(word));
  const head = words.slice(0, size).filter((word) => word !== "small-caps");
  if (isSmallCaps) head.push("small-caps");
  return [...head, ...words.slice(size)].join(" ");
}
const COMPOSITES = [
  "source-over",
  "source-in",
  "source-out",
  "source-atop",
  "destination-over",
  "destination-in",
  "destination-out",
  "destination-atop",
  "lighter",
  "copy",
  "xor",
  "multiply",
  "screen",
  "overlay",
  "darken",
  "lighten",
  "color-dodge",
  "color-burn",
  "hard-light",
  "soft-light",
  "difference",
  "exclusion",
  "hue",
  "saturation",
  "color",
  "luminosity",
];
const ALIGNS = ["start", "end", "left", "right", "center"];
const BASELINES = [
  "alphabetic",
  "top",
  "hanging",
  "middle",
  "ideographic",
  "bottom",
];
const CAPS = ["butt", "round", "square"];
const JOINS = ["miter", "round", "bevel"];
const QUALITIES = ["low", "medium", "high"];
const REPETITIONS = ["repeat", "repeat-x", "repeat-y", "no-repeat"];
const KERNINGS = new Set(["auto", "normal", "none"]);
const STRETCHES = new Map([
  ["ultra-condensed", 50],
  ["extra-condensed", 62.5],
  ["condensed", 75],
  ["semi-condensed", 87.5],
  ["normal", 100],
  ["semi-expanded", 112.5],
  ["expanded", 125],
  ["extra-expanded", 150],
  ["ultra-expanded", 200],
]);
const VARIANT_CAPS = [
  "normal",
  "small-caps",
  "all-small-caps",
  "petite-caps",
  "all-petite-caps",
  "unicase",
  "titling-caps",
];
const RENDERINGS = new Set([
  "auto",
  "optimizeSpeed",
  "optimizeLegibility",
  "geometricPrecision",
]);
const LENGTH_UNITS: Record<string, number> = {
  px: 1,
  pt: 4 / 3,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  q: 96 / 101.6,
  rem: 16,
};
const SOURCE_TYPES =
  "(CSSImageValue or HTMLCanvasElement or HTMLImageElement or HTMLVideoElement or ImageBitmap or OffscreenCanvas or SVGImageElement or VideoFrame)";
const BASE64 =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

const resolvers: Array<Resolver> = [];
const colors = new Map<string, Rgba | "current" | null>();
const releases =
  typeof FinalizationRegistry === "function"
    ? new FinalizationRegistry<[number, number]>(([code, id]) => {
        commands.push(code, id);
      })
    : null;

function track(owner: object, code: number, id: number): void {
  releases?.register(owner, [code, id], owner);
}

function prefix(method: string, type = "CanvasRenderingContext2D"): string {
  return `Failed to execute '${method}' on '${type}': `;
}

function isFiniteAll(values: Array<unknown>): boolean {
  return values.every((value) => Number.isFinite(Number(value)));
}

function nonFinite(method: string, type?: string): TypeError {
  return new TypeError(
    `${prefix(method, type)}The provided double value is non-finite.`,
  );
}

function multiply(left: Matrix, right: Matrix): Matrix {
  const [a, b, c, d, e, f] = left;
  const [A, B, C, D, E, F] = right;
  return [
    a * A + c * B,
    b * A + d * B,
    a * C + c * D,
    b * C + d * D,
    a * E + c * F + e,
    b * E + d * F + f,
  ];
}

function toLong(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.trunc(number);
}

function toUnsigned(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.trunc(number));
}

function encodeBase64(bytes: Uint8Array): string {
  let out = "";
  let index = 0;
  for (; index + 2 < bytes.length; index += 3) {
    const value =
      ((bytes[index] ?? 0) << 16) |
      ((bytes[index + 1] ?? 0) << 8) |
      (bytes[index + 2] ?? 0);
    out +=
      BASE64.charAt(value >> 18) +
      BASE64.charAt((value >> 12) & 63) +
      BASE64.charAt((value >> 6) & 63) +
      BASE64.charAt(value & 63);
  }
  const rest = bytes.length - index;
  if (rest === 1) {
    const value = (bytes[index] ?? 0) << 16;
    out += `${BASE64.charAt(value >> 18)}${BASE64.charAt((value >> 12) & 63)}==`;
  } else if (rest === 2) {
    const value = ((bytes[index] ?? 0) << 16) | ((bytes[index + 1] ?? 0) << 8);
    out += `${BASE64.charAt(value >> 18)}${BASE64.charAt((value >> 12) & 63)}${BASE64.charAt((value >> 6) & 63)}=`;
  }
  return out;
}

function decodeBase64(text: string): Uint8Array<ArrayBuffer> {
  const clean = text.replaceAll(/[^\w+/\-]/g, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let length = 0;
  let buffer = 0;
  let bits = 0;
  for (const character of clean) {
    let value = BASE64.indexOf(character);
    if (character === "-") value = 62;
    else if (character === "_") value = 63;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits < 8) continue;

    bits -= 8;
    out[length++] = (buffer >> bits) & 0xff;
  }
  return out.slice(0, length);
}

export function dataURLBytes(url: string): Uint8Array<ArrayBuffer> | null {
  const comma = url.indexOf(",");
  if (comma === -1 || !url.startsWith("data:")) return null;
  const header = url.slice(5, comma);
  const body = url.slice(comma + 1);
  if (header.endsWith(";base64")) return decodeBase64(body);
  return new TextEncoder().encode(decodeURIComponent(body));
}

export function parseColor(text: string): Rgba | "current" | null {
  const cached = colors.get(text);
  if (cached !== undefined) return cached;
  const values = commands.numbers(OP.parseColor, [commands.string(text)]);
  const parsed =
    values[0] === 1
      ? ([
          values[1] ?? 0,
          values[2] ?? 0,
          values[3] ?? 0,
          values[4] ?? 1,
        ] as Rgba)
      : values[0] === 2
        ? "current"
        : null;
  if (colors.size > 1024) colors.clear();
  colors.set(text, parsed);
  return parsed;
}

function serializeColor([r, g, b, a]: Rgba): string {
  const channel = (value: number): number => Math.round(value * 255);
  const level = Math.round(a * 255);
  if (level >= 255)
    return `#${[r, g, b]
      .map((value) => channel(value).toString(16).padStart(2, "0"))
      .join("")}`;
  const short = Number((level / 255).toFixed(2));
  const alpha =
    Math.round(short * 255) === level
      ? short
      : Number((level / 255).toFixed(3));
  return `rgba(${channel(r)}, ${channel(g)}, ${channel(b)}, ${alpha})`;
}

function resolveColor(text: string, owner: SurfaceOwner | null): Rgba | null {
  const parsed = parseColor(text);
  if (parsed !== "current") return parsed;
  const inherited = owner?.color() ?? "black";
  const resolved = parseColor(inherited);
  return resolved === "current" || resolved == null ? [0, 0, 0, 1] : resolved;
}

export function addImageSource(resolver: Resolver): void {
  resolvers.push(resolver);
}

function resolveSource(
  value: unknown,
  method: string,
  type?: string,
): CanvasSource | null {
  if (typeof value === "object" && value !== null) {
    for (const resolver of resolvers) {
      const found = resolver(value);
      if (found === undefined) continue;
      if (found != null && (found.width === 0 || found.height === 0))
        throw new DOMException(
          `${prefix(method, type)}The image argument is a canvas element with a width or height of 0.`,
          "InvalidStateError",
        );
      return found;
    }
  }
  throw new TypeError(
    `${prefix(method, type)}The provided value is not of type '${SOURCE_TYPES}'.`,
  );
}

const ENCODINGS = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const SAFARI_LABELS = new Set([
  "image/gif",
  "image/tiff",
  "image/bmp",
  "image/heic",
  "image/avif",
  "image/vnd.microsoft.icon",
]);

function encodedType(requested: string, bytes: Uint8Array): string {
  const host = Reflect.get(globalThis, "__nativium") as
    | { platform?: string }
    | undefined;
  if (host?.platform === "ios" && SAFARI_LABELS.has(requested))
    return requested;
  const isPNG = bytes[0] === 0x89 && bytes[1] === 0x50;
  return !isPNG && ENCODINGS.includes(requested) ? requested : "image/png";
}

export class Surface {
  id = 0;
  width: number;
  height: number;
  context: object | null = null;
  element: object | null = null;
  isDirect = false;
  beforeRead: (() => void) | null = null;
  onResize: ((width: number, height: number) => void) | null = null;
  readonly owner: SurfaceOwner | null;
  readonly isLive: boolean;

  constructor(
    width: number,
    height: number,
    owner: SurfaceOwner | null = null,
    id = 0,
  ) {
    this.width = width;
    this.height = height;
    this.owner = owner;
    this.id = id;
    this.isLive = id !== 0;
  }

  ensure(): number {
    if (this.id === 0) {
      this.id = commands.numbers(OP.create, [this.width, this.height])[0] ?? 0;
      if (!this.isLive) track(this, OP.destroy, this.id);
    }
    return this.id;
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    if (this.id !== 0) {
      commands.target(this.id);
      commands.push(OP.resize, this.id, width, height);
    }
    if (this.onResize != null) this.onResize(width, height);
    else if (this.context != null) painterOf(this.context).resetState();
  }

  presented(isDirect: boolean): void {
    const isChanged = this.isDirect !== isDirect;
    this.isDirect = isDirect;
    this.owner?.presented?.(isChanged);
  }

  source(): CanvasSource {
    this.beforeRead?.();
    return {
      kind: "canvas",
      id: this.ensure(),
      width: this.width,
      height: this.height,
    };
  }

  encode(type: string, quality: unknown): Uint8Array | null {
    if (this.width === 0 || this.height === 0) return null;
    this.beforeRead?.();
    commands.target(this.ensure());
    const kind = ENCODINGS.indexOf(type);
    const level = typeof quality === "number" ? quality : -1;
    return commands.query(OP.encode, [Math.max(kind, 0), level]);
  }

  dataURL(type: unknown, quality: unknown): string {
    const requested = String(type).toLowerCase();
    const bytes = this.encode(requested, quality);
    if (bytes == null) return "data:,";
    return `data:${encodedType(requested, bytes)};base64,${encodeBase64(bytes)}`;
  }

  blob(type: unknown, quality: unknown): Blob | null {
    const requested = String(type).toLowerCase();
    const bytes = this.encode(requested, quality);
    if (bytes == null) return null;
    return new Blob([bytes], { type: encodedType(requested, bytes) });
  }
}

const WEBGL_VERSIONS: Record<string, 1 | 2> = {
  webgl: 1,
  "experimental-webgl": 1,
  webgl2: 2,
};

export function webglContext(
  surface: Surface,
  canvas: EventTarget,
  type: string,
  options: unknown,
  schedule: (run: () => void) => void,
): object | null | undefined {
  const version = WEBGL_VERSIONS[type];
  if (version == null) return undefined;
  const existing = surface.context;
  if (existing != null) {
    const webgl = part("webgl");
    if (!webgl.isWebGLContext(existing)) return null;
    const isTwo = existing instanceof webgl.WebGL2RenderingContext;
    return isTwo === (version === 2) ? existing : null;
  }
  const host = nativeHost()?.gl?.() ?? null;
  if (host == null) return null;
  const webgl = part("webgl");
  webgl.setHost(host);
  const state = { isScheduled: false };
  const context = webgl.createContext(
    version,
    {
      canvas,
      width: () => surface.width,
      height: () => surface.height,
      fire: (name) => {
        const event = new webgl.WebGLContextEvent(name, {
          cancelable: name === "webglcontextlost",
          statusMessage: "",
        });
        trust(event);
        dispatch(canvas, event);
        return event.defaultPrevented;
      },
      publish: (pixels, width, height) => {
        if (width !== surface.width || height !== surface.height) return;
        commands.target(surface.ensure());
        commands.query(
          OP.putImageData,
          [width, height, 0, 0, 0, 0, width, height],
          pixels.buffer,
        );
      },
      presented: (isDirect) => {
        surface.presented(isDirect);
      },
      changed: () => {
        if (state.isScheduled) return;
        state.isScheduled = true;
        schedule(() => {
          state.isScheduled = false;
          if (
            surface.context != null &&
            Reflect.get(canvas, "isConnected") !== false
          )
            webgl.present(surface.context, surface.id);
        });
      },
    },
    options,
  );
  if (context == null) return null;
  surface.context = context;
  surface.beforeRead = () => {
    webgl.publishIfChanged(context);
  };
  surface.onResize = (width, height) => {
    webgl.resizeContext(context, width, height);
  };
  surface.ensure();
  return context;
}

export function webgpuContext(
  surface: Surface,
  canvas: EventTarget,
  schedule: (run: () => void) => void,
): object | null {
  const existing = surface.context;
  if (existing != null)
    return part("webgpu").isCanvasContext(existing) ? existing : null;
  const load = nativeHost()?.webgpu;
  if (load == null) return null;
  const webgpu = part("webgpu");
  const native = load();
  if (native != null) webgpu.setHost(native);
  const state = { isScheduled: false };
  const context = webgpu.createCanvasContext({
    canvas,
    width: () => surface.width,
    height: () => surface.height,
    publish: (pixels, width, height) => {
      if (width !== surface.width || height !== surface.height) return;
      commands.target(surface.ensure());
      commands.query(
        OP.putImageData,
        [width, height, 0, 0, 0, 0, width, height],
        pixels.buffer as ArrayBuffer,
      );
    },
    presented: (isDirect) => {
      surface.presented(isDirect);
    },
    changed: () => {
      if (state.isScheduled) return;
      state.isScheduled = true;
      schedule(() => {
        state.isScheduled = false;
        webgpu.presentCanvas(context, surface.id);
      });
    },
  });
  surface.context = context;
  surface.beforeRead = () => {
    webgpu.publishCanvas(context);
  };
  surface.onResize = () => {
    webgpu.resizeCanvas(context);
  };
  surface.ensure();
  return context;
}

const metrics = slotted<Array<number>>();

export class TextMetrics {
  constructor(token?: symbol, values: Array<number> = []) {
    if (token !== INTERNAL) throw illegalConstructor("TextMetrics");
    metrics.slots.set(this, values);
  }

  get width(): number {
    return metrics.slot(this)[0] ?? 0;
  }

  get actualBoundingBoxLeft(): number {
    return metrics.slot(this)[1] ?? 0;
  }

  get actualBoundingBoxRight(): number {
    return metrics.slot(this)[2] ?? 0;
  }

  get fontBoundingBoxAscent(): number {
    return metrics.slot(this)[3] ?? 0;
  }

  get fontBoundingBoxDescent(): number {
    return metrics.slot(this)[4] ?? 0;
  }

  get actualBoundingBoxAscent(): number {
    return metrics.slot(this)[5] ?? 0;
  }

  get actualBoundingBoxDescent(): number {
    return metrics.slot(this)[6] ?? 0;
  }

  get hangingBaseline(): number {
    return metrics.slot(this)[9] ?? 0;
  }

  get alphabeticBaseline(): number {
    return metrics.slot(this)[10] ?? 0;
  }

  get ideographicBaseline(): number {
    return metrics.slot(this)[11] ?? 0;
  }
}

idl(TextMetrics);

const images = slotted<{
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
}>();

function setImage(
  image: ImageData,
  width: number,
  height: number,
  data: Uint8ClampedArray<ArrayBuffer>,
): void {
  images.slots.set(image, { width, height, data });
  Object.defineProperty(image, "data", {
    value: data,
    enumerable: true,
    configurable: true,
  });
}

export class ImageData {
  constructor(
    first: number | Uint8ClampedArray<ArrayBuffer>,
    second: number,
    third?: number | object,
  ) {
    const label = prefix("constructor", "ImageData").replace(
      "execute 'constructor' on",
      "construct",
    );
    if (first instanceof Uint8ClampedArray) {
      if (first.length === 0)
        throw new DOMException(
          `${label}The input data has zero elements.`,
          "InvalidStateError",
        );
      if (first.length % 4 !== 0)
        throw new DOMException(
          `${label}The input data length is not a multiple of 4.`,
          "InvalidStateError",
        );
      const width = toUnsigned(second);
      if (width === 0)
        throw new DOMException(
          `${label}The source width is zero or not a number.`,
          "IndexSizeError",
        );
      if ((first.length / 4) % width !== 0)
        throw new DOMException(
          `${label}The input data length is not a multiple of (4 * width).`,
          "IndexSizeError",
        );
      const rows = first.length / 4 / width;
      if (typeof third === "number" && toUnsigned(third) !== rows)
        throw new DOMException(
          `${label}The input data length is not equal to (4 * width * height).`,
          "IndexSizeError",
        );
      setImage(this, width, rows, first);
      return;
    }
    const width = toUnsigned(first);
    if (width === 0)
      throw new DOMException(
        `${label}The source width is zero or not a number.`,
        "IndexSizeError",
      );
    const height = toUnsigned(second);
    if (height === 0)
      throw new DOMException(
        `${label}The source height is zero or not a number.`,
        "IndexSizeError",
      );
    if (width * height * 4 > 2 ** 31 - 1)
      throw new RangeError(`${label}Out of memory at ImageData creation.`);
    setImage(this, width, height, new Uint8ClampedArray(width * height * 4));
  }

  get width(): number {
    return images.slot(this).width;
  }

  get height(): number {
    return images.slot(this).height;
  }

  get data(): Uint8ClampedArray<ArrayBuffer> {
    return images.slot(this).data;
  }

  get colorSpace(): string {
    images.slot(this);
    return "srgb";
  }

  get pixelFormat(): string {
    images.slot(this);
    return "rgba-unorm8";
  }
}

idl(ImageData);

const gradients = slotted<{
  head: Array<number>;
  stops: Array<[number, Rgba]>;
  version: number;
}>();

export class CanvasGradient {
  constructor(token?: symbol, head: Array<number> = []) {
    if (token !== INTERNAL) throw illegalConstructor("CanvasGradient");
    gradients.slots.set(this, { head, stops: [], version: 0 });
  }

  addColorStop(offset: number, color: string): void {
    const slot = gradients.slot(this);
    const at = offset;
    if (!Number.isFinite(at))
      throw new TypeError(
        `${prefix("addColorStop", "CanvasGradient")}The provided double value is non-finite.`,
      );
    if (at < 0 || at > 1)
      throw new DOMException(
        `${prefix("addColorStop", "CanvasGradient")}The provided value (${at}) is outside the range (0.0, 1.0).`,
        "IndexSizeError",
      );
    const parsed = parseColor(color);
    if (parsed == null)
      throw new DOMException(
        `${prefix("addColorStop", "CanvasGradient")}The value provided ('${color}') could not be parsed as a color.`,
        "SyntaxError",
      );
    const rgba: Rgba = parsed === "current" ? [0, 0, 0, 1] : parsed;
    const { stops } = slot;
    let index = stops.length;
    while (index > 0 && (stops[index - 1]?.[0] ?? 0) > at) index--;
    stops.splice(index, 0, [at, rgba]);
    slot.version++;
  }
}

idl(CanvasGradient);

const patterns = slotted<{
  image: number;
  repetition: number;
  matrix: Matrix;
  version: number;
}>();

export class CanvasPattern {
  constructor(token?: symbol, image = 0, repetition = 0) {
    if (token !== INTERNAL) throw illegalConstructor("CanvasPattern");
    patterns.slots.set(this, {
      image,
      repetition,
      matrix: [...IDENTITY],
      version: 0,
    });
    track(this, OP.release, image);
  }

  setTransform(transform: unknown = {}): void {
    const slot = patterns.slot(this);
    const values = matrixInit(transform) as Matrix;
    if (!isFiniteAll(values)) return;
    slot.matrix = values;
    slot.version++;
  }
}

idl(CanvasPattern);

function paintVersion(paint: CanvasGradient | CanvasPattern): number {
  return paint instanceof CanvasGradient
    ? gradients.slot(paint).version
    : patterns.slot(paint).version;
}

function encodePaint(paint: CanvasGradient | CanvasPattern): Array<number> {
  if (paint instanceof CanvasGradient) {
    const { head, stops } = gradients.slot(paint);
    const out = [...head, stops.length];
    for (const [offset, rgba] of stops) out.push(offset, ...rgba);
    return out;
  }
  const { image, repetition, matrix } = patterns.slot(paint);
  return [4, image, repetition, ...matrix];
}

type Bitmap = { id: number; width: number; height: number };

const bitmaps = slotted<{ bitmap: Bitmap | null }>();

function bitmapHandle(image: ImageBitmap): CanvasSource | null {
  const { bitmap } = bitmaps.slot(image);
  return bitmap == null ? null : { kind: "image", ...bitmap };
}

function detachBitmap(image: ImageBitmap): Array<number> {
  const slot = bitmaps.slot(image);
  const { bitmap } = slot;
  if (bitmap == null) return [];
  releases?.unregister(image);
  slot.bitmap = null;
  return [bitmap.id, bitmap.width, bitmap.height];
}

export class ImageBitmap {
  constructor(token?: symbol, id = 0, width = 0, height = 0) {
    if (token !== INTERNAL) throw illegalConstructor("ImageBitmap");
    bitmaps.slots.set(this, { bitmap: { id, width, height } });
    track(this, OP.release, id);
  }

  get width(): number {
    return bitmaps.slot(this).bitmap?.width ?? 0;
  }

  get height(): number {
    return bitmaps.slot(this).bitmap?.height ?? 0;
  }

  close(): void {
    const slot = bitmaps.slot(this);
    const { bitmap } = slot;
    if (bitmap == null) return;
    slot.bitmap = null;
    commands.push(OP.release, bitmap.id);
  }
}

idl(ImageBitmap);

type PathPart =
  | { code: number; args: Array<number>; text?: undefined; path?: undefined }
  | { code: number; args: Array<number>; text: string; path?: undefined }
  | { code: 0; args: Matrix; path: Array<PathPart>; text?: undefined };

function checkRadius(method: string, radius: number, type: string): void {
  if (radius < 0)
    throw new DOMException(
      `${prefix(method, type)}The radius provided (${radius}) is negative.`,
      "IndexSizeError",
    );
}

function radiusList(radii: unknown): Array<unknown> {
  if (radii == null) return [0];
  if (
    typeof radii === "object" &&
    typeof Reflect.get(radii, Symbol.iterator) === "function"
  )
    return [...(radii as Iterable<unknown>)];
  return [radii];
}

function radiusPair(radius: unknown, type: string): [number, number] | null {
  const pair: [number, number] =
    typeof radius === "object" && radius !== null
      ? [
          Number(Reflect.get(radius, "x") ?? 0),
          Number(Reflect.get(radius, "y") ?? 0),
        ]
      : [Number(radius), Number(radius)];
  if (!isFiniteAll(pair)) return null;
  const negative = pair.find((value) => value < 0);
  if (negative != null)
    throw new RangeError(
      `${prefix("roundRect", type)}Radius value ${negative} is negative.`,
    );
  return pair;
}

function cornerRadii(radii: unknown, type: string): Array<number> | null {
  const list = radiusList(radii);
  if (list.length === 0 || list.length > 4)
    throw new RangeError(
      `${prefix("roundRect", type)}${list.length} radii provided. Between one and four radii are necessary.`,
    );
  const corners: Array<[number, number]> = [];
  for (const radius of list) {
    const pair = radiusPair(radius, type);
    if (pair == null) return null;
    corners.push(pair);
  }
  const [a, b = a, c = a, d = b] = corners as [
    [number, number],
    ...Array<[number, number]>,
  ];
  const orders: Record<number, Array<[number, number]>> = {
    2: [a, b, a, b],
    3: [a, b, c, b],
  };
  return (orders[corners.length] ?? [a, b, c, d]).flat();
}

type Sink = {
  readonly type: string;
  emit: (code: number, args: Array<number>, text?: string) => void;
};

const sinks = slotted<Sink>();

class PathSink implements Sink {
  readonly type = "Path2D";
  readonly parts: Array<PathPart> = [];

  emit(code: number, args: Array<number>, text?: string): void {
    this.parts.push({ code, args, text });
  }
}

function partsOf(path: Path2D): Array<PathPart> {
  const sink = sinks.slot(path);
  if (!(sink instanceof PathSink)) throw illegal();
  return sink.parts;
}

class PathBuilder {
  moveTo(x: number, y: number): void {
    const args = [x, y];
    if (isFiniteAll(args)) sinks.slot(this).emit(OP.move, args);
  }

  lineTo(x: number, y: number): void {
    const args = [x, y];
    if (isFiniteAll(args)) sinks.slot(this).emit(OP.line, args);
  }

  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
    const args = [cpx, cpy, x, y].map(Number);
    if (isFiniteAll(args)) sinks.slot(this).emit(OP.quad, args);
  }

  bezierCurveTo(
    cp1x: number,
    cp1y: number,
    cp2x: number,
    cp2y: number,
    x: number,
    y: number,
  ): void {
    const args = [cp1x, cp1y, cp2x, cp2y, x, y].map(Number);
    if (isFiniteAll(args)) sinks.slot(this).emit(OP.cubic, args);
  }

  arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): void {
    const args = [x1, y1, x2, y2, radius].map(Number);
    if (!isFiniteAll(args)) return;
    checkRadius("arcTo", args[4] ?? 0, sinks.slot(this).type);
    sinks.slot(this).emit(OP.arcTo, args);
  }

  arc(
    x: number,
    y: number,
    radius: number,
    startAngle: number,
    endAngle: number,
    isCounterclockwise = false,
  ): void {
    const args = [x, y, radius, startAngle, endAngle].map(Number);
    if (!isFiniteAll(args)) return;
    checkRadius("arc", args[2] ?? 0, sinks.slot(this).type);
    sinks.slot(this).emit(OP.arc, [...args, isCounterclockwise ? 1 : 0]);
  }

  ellipse(
    x: number,
    y: number,
    radiusX: number,
    radiusY: number,
    rotation: number,
    startAngle: number,
    endAngle: number,
    isCounterclockwise = false,
  ): void {
    const args = [x, y, radiusX, radiusY, rotation, startAngle, endAngle].map(
      Number,
    );
    if (!isFiniteAll(args)) return;
    if ((args[2] ?? 0) < 0)
      throw new DOMException(
        `${prefix("ellipse", sinks.slot(this).type)}The major-axis radius provided (${args[2]}) is negative.`,
        "IndexSizeError",
      );
    if ((args[3] ?? 0) < 0)
      throw new DOMException(
        `${prefix("ellipse", sinks.slot(this).type)}The minor-axis radius provided (${args[3]}) is negative.`,
        "IndexSizeError",
      );
    sinks.slot(this).emit(OP.ellipse, [...args, isCounterclockwise ? 1 : 0]);
  }

  rect(x: number, y: number, width: number, height: number): void {
    const args = [x, y, width, height].map(Number);
    if (isFiniteAll(args)) sinks.slot(this).emit(OP.rect, args);
  }

  roundRect(
    x: number,
    y: number,
    width: number,
    height: number,
    radii?: unknown,
  ): void {
    const args = [x, y, width, height].map(Number);
    const corners = cornerRadii(radii, sinks.slot(this).type);
    if (corners == null || !isFiniteAll(args)) return;
    sinks.slot(this).emit(OP.roundRect, [...args, ...corners]);
  }

  closePath(): void {
    sinks.slot(this).emit(OP.close, []);
  }
}

class Path2D {
  constructor(...args: [path?: Path2D | string]) {
    const [path] = args;
    const sink = new PathSink();
    sinks.slots.set(this, sink);
    if (path instanceof Path2D) sink.parts.push(...partsOf(path));
    else if (path != null)
      sink.parts.push({ code: OP.pathData, args: [], text: path });
  }

  addPath(path: Path2D, transform?: unknown): void {
    if (!(path instanceof Path2D))
      throw new TypeError(
        `${prefix("addPath", "Path2D")}parameter 1 is not of type 'Path2D'.`,
      );
    const matrix = matrixInit(transform ?? {}) as Matrix;
    if (!isFiniteAll(matrix)) return;
    partsOf(this).push({ code: 0, args: matrix, path: [...partsOf(path)] });
  }
}

mixin(Path2D, PathBuilder);
idl(Path2D);

function replay(parts: Array<PathPart>, transform: Matrix): void {
  for (const part of parts) {
    if (part.path != null) {
      const nested = multiply(transform, part.args);
      commands.push(OP.pathMatrix, ...nested);
      replay(part.path, nested);
      commands.push(OP.pathMatrix, ...transform);
    } else if (part.text != null)
      commands.push(part.code, commands.string(part.text));
    else commands.push(part.code, ...part.args);
  }
}

type State = {
  fill: Paint;
  stroke: Paint;
  fillVersion: number;
  strokeVersion: number;
  alpha: number;
  composite: string;
  lineWidth: number;
  lineCap: string;
  lineJoin: string;
  miterLimit: number;
  dash: Array<number>;
  dashOffset: number;
  shadowX: number;
  shadowY: number;
  shadowBlur: number;
  shadowColor: string;
  shadowRgba: Rgba;
  font: string;
  unparsedFont: string | null;
  fontSize: number;
  align: string;
  baseline: string;
  direction: string;
  letterSpacing: string;
  wordSpacing: string;
  kerning: string;
  stretch: string;
  variantCaps: string;
  rendering: string;
  smoothing: boolean;
  quality: string;
  filter: string;
  lang: string;
  transform: Matrix;
};

function fillRule(value: unknown): number {
  return value === "evenodd" ? 1 : 0;
}

function defaults(): State {
  return {
    fill: { color: "#000000", rgba: [0, 0, 0, 1] },
    stroke: { color: "#000000", rgba: [0, 0, 0, 1] },
    fillVersion: 0,
    strokeVersion: 0,
    alpha: 1,
    composite: "source-over",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    miterLimit: 10,
    dash: [],
    dashOffset: 0,
    shadowX: 0,
    shadowY: 0,
    shadowBlur: 0,
    shadowColor: "rgba(0, 0, 0, 0)",
    shadowRgba: [0, 0, 0, 0],
    font: DEFAULT_FONT,
    unparsedFont: null,
    fontSize: 10,
    align: "start",
    baseline: "alphabetic",
    direction: "inherit",
    letterSpacing: "0px",
    wordSpacing: "0px",
    kerning: "auto",
    stretch: "normal",
    variantCaps: "normal",
    rendering: "auto",
    smoothing: true,
    quality: "low",
    filter: "none",
    lang: "inherit",
    transform: [...IDENTITY],
  };
}

class Painter implements Sink {
  state = defaults();

  stack: Array<State> = [];

  readonly settings: Record<string, unknown>;

  readonly surface: Surface;

  readonly type: string;

  constructor(
    surface: Surface,
    settings: Record<string, unknown>,
    type: string,
  ) {
    this.surface = surface;
    this.type = type;
    this.settings = settings;
  }

  begin(): void {
    commands.target(this.surface.ensure());
  }

  setMatrix(matrix: Matrix): void {
    if (!isFiniteAll(matrix)) return;
    this.state.transform = matrix;
    this.emit(OP.transform, matrix);
  }

  paintOf(value: unknown): Paint | null {
    if (value instanceof CanvasGradient || value instanceof CanvasPattern)
      return value;
    const rgba = resolveColor(String(value), this.surface.owner);
    return rgba == null ? null : { color: serializeColor(rgba), rgba };
  }

  sendPaint(which: 0 | 1, paint: Paint): number {
    this.begin();
    if (paint instanceof CanvasGradient || paint instanceof CanvasPattern) {
      commands.push(OP.style, which, ...encodePaint(paint));
      return paintVersion(paint);
    }
    commands.push(OP.style, which, 0, ...paint.rgba);
    return 0;
  }

  syncPaint(which: 0 | 1): void {
    const paint = which === 0 ? this.state.fill : this.state.stroke;
    if (!(paint instanceof CanvasGradient || paint instanceof CanvasPattern))
      return;
    const sent =
      which === 0 ? this.state.fillVersion : this.state.strokeVersion;
    if (paintVersion(paint) === sent) return;
    const version = this.sendPaint(which, paint);
    if (which === 0) this.state.fillVersion = version;
    else this.state.strokeVersion = version;
  }

  sendShadow(): void {
    const { shadowX, shadowY, shadowBlur, shadowRgba } = this.state;
    this.emit(OP.shadow, [shadowX, shadowY, shadowBlur, ...shadowRgba]);
  }

  sendSmoothing(): void {
    this.emit(OP.smoothing, [
      this.state.smoothing ? 1 : 0,
      QUALITIES.indexOf(this.state.quality),
    ]);
  }

  spacing(text: string): number | null {
    const match = /^(-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)([a-z%]*)$/i.exec(
      text.trim(),
    );
    if (match == null) return null;
    const value = Number(match[1]);
    const unit = (match[2] ?? "").toLowerCase();
    if (unit === "" && value !== 0) return null;
    if (unit === "em") return value * this.state.fontSize;
    if (unit === "") return 0;
    const factor = LENGTH_UNITS[unit];
    return factor == null ? null : value * factor;
  }

  sendFont(): void {
    const { font, variantCaps, stretch } = this.state;
    this.begin();
    commands.push(
      OP.font,
      commands.string(font),
      10,
      VARIANT_CAPS.indexOf(variantCaps),
      STRETCHES.get(stretch) ?? 100,
    );
  }

  sendText(): void {
    const { align, baseline, letterSpacing, wordSpacing, kerning } = this.state;
    this.emit(OP.text, [
      ALIGNS.indexOf(align),
      BASELINES.indexOf(baseline),
      this.isRTL() ? 1 : 0,
      this.spacing(letterSpacing) ?? 0,
      this.spacing(wordSpacing) ?? 0,
      kerning === "none" ? 1 : 0,
    ]);
  }

  isRTL(): boolean {
    const { direction } = this.state;
    if (direction === "inherit")
      return this.surface.owner?.direction() === "rtl";
    return direction === "rtl";
  }

  withPath(path: unknown): number {
    if (!(path instanceof Path2D)) return 0;
    this.begin();
    commands.push(OP.scratch);
    replay(partsOf(path), IDENTITY);
    commands.push(OP.scratchEnd);
    return 1;
  }

  text(
    code: number,
    text: unknown,
    x: number,
    y: number,
    maxWidth?: number,
  ): void {
    const point = [x, y];
    if (!isFiniteAll(point)) return;
    const limit = maxWidth ?? NaN;
    if (maxWidth !== undefined && !Number.isFinite(limit)) return;
    this.syncPaint(code === OP.fillText ? 0 : 1);
    this.begin();
    commands.push(code, commands.string(String(text)), ...point, limit);
  }

  emit(code: number, args: Array<number>): void {
    this.begin();
    commands.push(code, ...args);
  }

  resetState(): void {
    this.state = defaults();
    this.stack = [];
  }
}

function painterOf(context: object): Painter {
  const sink = sinks.slot(context);
  if (!(sink instanceof Painter)) throw illegal();
  return sink;
}

function attachPainter(
  context: object,
  surface: Surface | undefined,
  settings: Record<string, unknown>,
  type: string,
): void {
  if (!(surface instanceof Surface)) throw illegalConstructor(type);
  sinks.slots.set(context, new Painter(surface, settings, type));
}

class BaseContext {
  getContextAttributes(): Record<string, unknown> {
    const painter = painterOf(this);
    return {
      alpha: painter.settings.alpha !== false,
      colorSpace: "srgb",
      desynchronized: painter.settings.desynchronized === true,
      willReadFrequently: painter.settings.willReadFrequently === true,
    };
  }

  isContextLost(): boolean {
    return false;
  }

  save(): void {
    const painter = painterOf(this);
    painter.stack.push({ ...painter.state, dash: [...painter.state.dash] });
    painter.emit(OP.save, []);
  }

  restore(): void {
    const painter = painterOf(this);
    const previous = painter.stack.pop();
    if (previous == null) return;
    painter.state = previous;
    painter.emit(OP.restore, []);
  }

  reset(): void {
    const painter = painterOf(this);
    painter.resetState();
    painter.emit(OP.reset, []);
  }

  scale(x: number, y: number): void {
    const painter = painterOf(this);
    painter.setMatrix(multiply(painter.state.transform, [x, 0, 0, y, 0, 0]));
  }

  rotate(angle: number): void {
    if (!Number.isFinite(angle)) return;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const painter = painterOf(this);
    painter.setMatrix(
      multiply(painter.state.transform, [cos, sin, -sin, cos, 0, 0]),
    );
  }

  translate(x: number, y: number): void {
    const painter = painterOf(this);
    painter.setMatrix(multiply(painter.state.transform, [1, 0, 0, 1, x, y]));
  }

  transform(
    a: number,
    b: number,
    c: number,
    d: number,
    e: number,
    f: number,
  ): void {
    const values = [a, b, c, d, e, f].map(Number) as Matrix;
    if (!isFiniteAll(values)) return;
    const painter = painterOf(this);
    painter.setMatrix(multiply(painter.state.transform, values));
  }

  setTransform(
    a?: number | object,
    b?: number,
    c?: number,
    d?: number,
    e?: number,
    f?: number,
  ): void {
    const painter = painterOf(this);
    if (typeof a === "object" || a === undefined) {
      painter.setMatrix(matrixInit(a ?? {}) as Matrix);
      return;
    }
    painter.setMatrix([a, b, c, d, e, f].map(Number) as Matrix);
  }

  getTransform(): DOMMatrix {
    const painter = painterOf(this);
    return new DOMMatrix(painter.state.transform);
  }

  resetTransform(): void {
    const painter = painterOf(this);
    painter.setMatrix([...IDENTITY]);
  }

  get globalAlpha(): number {
    const painter = painterOf(this);
    return painter.state.alpha;
  }

  set globalAlpha(value: number) {
    const alpha = value;
    if (!Number.isFinite(alpha) || alpha < 0 || alpha > 1) return;
    const painter = painterOf(this);
    painter.state.alpha = alpha;
    painter.emit(OP.alpha, [alpha]);
  }

  get globalCompositeOperation(): string {
    const painter = painterOf(this);
    return painter.state.composite;
  }

  set globalCompositeOperation(value: string) {
    const index = COMPOSITES.indexOf(value);
    if (index === -1) return;
    const painter = painterOf(this);
    painter.state.composite = value;
    painter.emit(OP.composite, [index]);
  }

  get fillStyle(): string | CanvasGradient | CanvasPattern {
    const painter = painterOf(this);
    const { fill } = painter.state;
    return "color" in fill ? fill.color : fill;
  }

  set fillStyle(value: unknown) {
    const painter = painterOf(this);
    const paint = painter.paintOf(value);
    if (paint == null) return;
    painter.state.fill = paint;
    painter.state.fillVersion = painter.sendPaint(0, paint);
  }

  get strokeStyle(): string | CanvasGradient | CanvasPattern {
    const painter = painterOf(this);
    const { stroke } = painter.state;
    return "color" in stroke ? stroke.color : stroke;
  }

  set strokeStyle(value: unknown) {
    const painter = painterOf(this);
    const paint = painter.paintOf(value);
    if (paint == null) return;
    painter.state.stroke = paint;
    painter.state.strokeVersion = painter.sendPaint(1, paint);
  }

  get lineWidth(): number {
    const painter = painterOf(this);
    return painter.state.lineWidth;
  }

  set lineWidth(value: number) {
    const width = value;
    if (!Number.isFinite(width) || width <= 0) return;
    const painter = painterOf(this);
    painter.state.lineWidth = width;
    painter.emit(OP.lineWidth, [width]);
  }

  get lineCap(): string {
    const painter = painterOf(this);
    return painter.state.lineCap;
  }

  set lineCap(value: string) {
    const index = CAPS.indexOf(value);
    if (index === -1) return;
    const painter = painterOf(this);
    painter.state.lineCap = value;
    painter.emit(OP.lineCap, [index]);
  }

  get lineJoin(): string {
    const painter = painterOf(this);
    return painter.state.lineJoin;
  }

  set lineJoin(value: string) {
    const index = JOINS.indexOf(value);
    if (index === -1) return;
    const painter = painterOf(this);
    painter.state.lineJoin = value;
    painter.emit(OP.lineJoin, [index]);
  }

  get miterLimit(): number {
    const painter = painterOf(this);
    return painter.state.miterLimit;
  }

  set miterLimit(value: number) {
    const limit = value;
    if (!Number.isFinite(limit) || limit <= 0) return;
    const painter = painterOf(this);
    painter.state.miterLimit = limit;
    painter.emit(OP.miter, [limit]);
  }

  setLineDash(segments: Iterable<number>): void {
    const values = [...segments].map(Number);
    if (!isFiniteAll(values) || values.some((value) => value < 0)) return;
    const dash = values.length % 2 === 1 ? [...values, ...values] : values;
    const painter = painterOf(this);
    painter.state.dash = dash;
    painter.emit(OP.dash, [dash.length, ...dash]);
  }

  getLineDash(): Array<number> {
    const painter = painterOf(this);
    return [...painter.state.dash];
  }

  get lineDashOffset(): number {
    const painter = painterOf(this);
    return painter.state.dashOffset;
  }

  set lineDashOffset(value: number) {
    const offset = value;
    if (!Number.isFinite(offset)) return;
    const painter = painterOf(this);
    painter.state.dashOffset = offset;
    painter.emit(OP.dashOffset, [offset]);
  }

  get shadowOffsetX(): number {
    const painter = painterOf(this);
    return painter.state.shadowX;
  }

  set shadowOffsetX(value: number) {
    if (!Number.isFinite(value)) return;
    const painter = painterOf(this);
    painter.state.shadowX = value;
    painter.sendShadow();
  }

  get shadowOffsetY(): number {
    const painter = painterOf(this);
    return painter.state.shadowY;
  }

  set shadowOffsetY(value: number) {
    if (!Number.isFinite(value)) return;
    const painter = painterOf(this);
    painter.state.shadowY = value;
    painter.sendShadow();
  }

  get shadowBlur(): number {
    const painter = painterOf(this);
    return painter.state.shadowBlur;
  }

  set shadowBlur(value: number) {
    const blur = value;
    if (!Number.isFinite(blur) || blur < 0) return;
    const painter = painterOf(this);
    painter.state.shadowBlur = blur;
    painter.sendShadow();
  }

  get shadowColor(): string {
    const painter = painterOf(this);
    return painter.state.shadowColor;
  }

  set shadowColor(value: string) {
    const painter = painterOf(this);
    const rgba = resolveColor(value, painter.surface.owner);
    if (rgba == null) return;
    painter.state.shadowRgba = rgba;
    painter.state.shadowColor = serializeColor(rgba);
    painter.sendShadow();
  }

  get filter(): string {
    const painter = painterOf(this);
    return painter.state.filter;
  }

  set filter(value: string) {
    const text = value;
    const painter = painterOf(this);
    if (
      text === painter.state.filter ||
      commands.query(OP.parseFilter, [commands.string(text)])[0] !== 1
    )
      return;
    painter.state.filter = text;
    painter.begin();
    commands.push(OP.filter, commands.string(text));
  }

  get imageSmoothingEnabled(): boolean {
    const painter = painterOf(this);
    return painter.state.smoothing;
  }

  set imageSmoothingEnabled(value: boolean) {
    const painter = painterOf(this);
    painter.state.smoothing = value;
    painter.sendSmoothing();
  }

  get imageSmoothingQuality(): string {
    const painter = painterOf(this);
    return painter.state.quality;
  }

  set imageSmoothingQuality(value: string) {
    if (!QUALITIES.includes(value)) return;
    const painter = painterOf(this);
    painter.state.quality = value;
    painter.sendSmoothing();
  }

  get font(): string {
    const painter = painterOf(this);
    return painter.state.font;
  }

  set font(value: string) {
    const painter = painterOf(this);
    const base = painter.surface.owner?.fontBase() ?? 10;
    const key = `${base} ${value}`;
    let parsed = parsedFonts.get(key);
    if (parsed == null) {
      parsed = new TextDecoder().decode(
        commands.query(OP.parseFont, [commands.string(value), base]),
      );
      if (parsedFonts.size >= 256) parsedFonts.clear();
      parsedFonts.set(key, parsed);
    }
    const [serialized = "", stretch = "100"] = parsed.split("\n", 2);
    const { state } = painter;
    if (
      serialized === "" ||
      (painter.surface.owner == null && value === state.unparsedFont)
    )
      return;
    state.font = serialized;
    state.unparsedFont = value;
    state.fontSize = Number(/([\d.]+)px/.exec(serialized)?.[1] ?? 10);
    state.variantCaps = serialized.split(" ").includes("small-caps")
      ? "small-caps"
      : "normal";
    state.stretch = "normal";
    for (const [name, percent] of STRETCHES)
      if (percent === Number(stretch)) state.stretch = name;
    painter.sendFont();
    painter.sendText();
  }

  get textAlign(): string {
    const painter = painterOf(this);
    return painter.state.align;
  }

  set textAlign(value: string) {
    if (!ALIGNS.includes(value)) return;
    const painter = painterOf(this);
    painter.state.align = value;
    painter.sendText();
  }

  get textBaseline(): string {
    const painter = painterOf(this);
    return painter.state.baseline;
  }

  set textBaseline(value: string) {
    if (!BASELINES.includes(value)) return;
    const painter = painterOf(this);
    painter.state.baseline = value;
    painter.sendText();
  }

  get direction(): string {
    const painter = painterOf(this);
    return painter.state.direction;
  }

  set direction(value: string) {
    if (!["ltr", "rtl", "inherit"].includes(value)) return;
    const painter = painterOf(this);
    painter.state.direction = value;
    painter.sendText();
  }

  get lang(): string {
    return painterOf(this).state.lang;
  }

  set lang(value: unknown) {
    painterOf(this).state.lang = String(value);
  }

  get letterSpacing(): string {
    const painter = painterOf(this);
    return painter.state.letterSpacing;
  }

  set letterSpacing(value: string) {
    const text = value.trim();
    const painter = painterOf(this);
    if (painter.spacing(text) == null) return;
    painter.state.letterSpacing = text;
    painter.sendText();
  }

  get wordSpacing(): string {
    const painter = painterOf(this);
    return painter.state.wordSpacing;
  }

  set wordSpacing(value: string) {
    const text = value.trim();
    const painter = painterOf(this);
    if (painter.spacing(text) == null) return;
    painter.state.wordSpacing = text;
    painter.sendText();
  }

  get fontKerning(): string {
    const painter = painterOf(this);
    return painter.state.kerning;
  }

  set fontKerning(value: string) {
    if (!KERNINGS.has(value)) return;
    const painter = painterOf(this);
    painter.state.kerning = value;
    painter.sendText();
  }

  get fontStretch(): string {
    const painter = painterOf(this);
    return painter.state.stretch;
  }

  set fontStretch(value: string) {
    if (!STRETCHES.has(value)) return;
    const painter = painterOf(this);
    painter.state.stretch = value;
    painter.sendFont();
  }

  get fontVariantCaps(): string {
    const painter = painterOf(this);
    return painter.state.variantCaps;
  }

  set fontVariantCaps(value: string) {
    if (!VARIANT_CAPS.includes(value)) return;
    const painter = painterOf(this);
    painter.state.variantCaps = value;
    painter.state.font = withSmallCaps(
      painter.state.font,
      value === "small-caps",
    );
    painter.sendFont();
  }

  get textRendering(): string {
    const painter = painterOf(this);
    return painter.state.rendering;
  }

  set textRendering(value: string) {
    const painter = painterOf(this);
    if (RENDERINGS.has(value)) painter.state.rendering = value;
  }

  createLinearGradient(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ): CanvasGradient {
    const values = [x0, y0, x1, y1].map(Number);
    const painter = painterOf(this);
    if (!isFiniteAll(values))
      throw nonFinite("createLinearGradient", painter.type);
    return new CanvasGradient(INTERNAL, [1, ...values]);
  }

  createRadialGradient(
    x0: number,
    y0: number,
    r0: number,
    x1: number,
    y1: number,
    r1: number,
  ): CanvasGradient {
    const values = [x0, y0, r0, x1, y1, r1].map(Number);
    const painter = painterOf(this);
    if (!isFiniteAll(values))
      throw nonFinite("createRadialGradient", painter.type);
    if ((values[2] ?? 0) < 0 || (values[5] ?? 0) < 0)
      throw new DOMException(
        `${prefix("createRadialGradient", painter.type)}The ${(values[2] ?? 0) < 0 ? "r0" : "r1"} provided is less than 0.`,
        "IndexSizeError",
      );
    return new CanvasGradient(INTERNAL, [2, ...values]);
  }

  createConicGradient(
    startAngle: number,
    x: number,
    y: number,
  ): CanvasGradient {
    const values = [startAngle, x, y].map(Number);
    const painter = painterOf(this);
    if (!isFiniteAll(values))
      throw nonFinite("createConicGradient", painter.type);
    return new CanvasGradient(INTERNAL, [3, ...values]);
  }

  createPattern(
    image: unknown,
    repetition: string | null,
  ): CanvasPattern | null {
    const painter = painterOf(this);
    const source = resolveSource(image, "createPattern", painter.type);
    const mode =
      repetition == null || repetition === "" ? "repeat" : repetition;
    const index = REPETITIONS.indexOf(mode);
    if (index === -1)
      throw new DOMException(
        `${prefix("createPattern", painter.type)}The provided type ('${mode}') is not one of 'repeat', 'no-repeat', 'repeat-x', or 'repeat-y'.`,
        "SyntaxError",
      );
    if (source == null) return null;
    const id = snapshotOf(source, [
      0,
      0,
      source.width,
      source.height,
      source.width,
      source.height,
      0,
      1,
    ]);
    return id === 0 ? null : new CanvasPattern(INTERNAL, id, index);
  }

  beginPath(): void {
    const painter = painterOf(this);
    painter.emit(OP.begin, []);
  }

  fill(path?: unknown, rule?: unknown): void {
    const isPath = path instanceof Path2D;
    const painter = painterOf(this);
    const source = painter.withPath(path);
    painter.syncPaint(0);
    painter.emit(OP.fill, [fillRule(isPath ? rule : path), source]);
  }

  stroke(path?: unknown): void {
    const painter = painterOf(this);
    const source = painter.withPath(path);
    painter.syncPaint(1);
    painter.emit(OP.stroke, [source]);
  }

  clip(path?: unknown, rule?: unknown): void {
    const isPath = path instanceof Path2D;
    const painter = painterOf(this);
    const source = painter.withPath(path);
    painter.emit(OP.clip, [fillRule(isPath ? rule : path), source]);
  }

  isPointInPath(...args: Array<unknown>): boolean {
    const isPath = args[0] instanceof Path2D;
    const painter = painterOf(this);
    const source = painter.withPath(args[0]);
    const [x, y, rule] = isPath ? args.slice(1) : args;
    const point = [Number(x), Number(y)];
    if (!isFiniteAll(point)) return false;
    painter.begin();
    return (
      commands.query(OP.inPath, [...point, fillRule(rule), source])[0] === 1
    );
  }

  isPointInStroke(...args: Array<unknown>): boolean {
    const isPath = args[0] instanceof Path2D;
    const painter = painterOf(this);
    const source = painter.withPath(args[0]);
    const [x, y] = isPath ? args.slice(1) : args;
    const point = [Number(x), Number(y)];
    if (!isFiniteAll(point)) return false;
    painter.begin();
    return commands.query(OP.inStroke, [...point, source])[0] === 1;
  }

  fillRect(x: number, y: number, width: number, height: number): void {
    const args = [x, y, width, height].map(Number);
    if (!isFiniteAll(args)) return;
    const painter = painterOf(this);
    painter.syncPaint(0);
    painter.emit(OP.fillRect, args);
  }

  strokeRect(x: number, y: number, width: number, height: number): void {
    const args = [x, y, width, height].map(Number);
    if (!isFiniteAll(args)) return;
    const painter = painterOf(this);
    painter.syncPaint(1);
    painter.emit(OP.strokeRect, args);
  }

  clearRect(x: number, y: number, width: number, height: number): void {
    const args = [x, y, width, height].map(Number);
    const painter = painterOf(this);
    if (isFiniteAll(args)) painter.emit(OP.clearRect, args);
  }

  fillText(text: string, x: number, y: number, maxWidth?: number): void {
    const painter = painterOf(this);
    painter.text(OP.fillText, text, x, y, maxWidth);
  }

  strokeText(text: string, x: number, y: number, maxWidth?: number): void {
    const painter = painterOf(this);
    painter.text(OP.strokeText, text, x, y, maxWidth);
  }

  measureText(text: string): TextMetrics {
    const painter = painterOf(this);
    painter.begin();
    return new TextMetrics(
      INTERNAL,
      commands.numbers(OP.measure, [commands.string(text)]),
    );
  }

  drawImage(image: unknown, ...values: Array<number>): void {
    const painter = painterOf(this);
    if (![2, 4, 8].includes(values.length))
      throw new TypeError(
        `${prefix("drawImage", painter.type)}Valid arities are: [3, 5, 9], but ${values.length + 1} arguments provided.`,
      );
    const source = resolveSource(image, "drawImage", painter.type);
    if (source == null) return;
    const numbers = values.map(Number);
    if (!isFiniteAll(numbers)) return;
    let [sx, sy, sw, sh] = [0, 0, source.width, source.height];
    let [dx = 0, dy = 0, dw = source.width, dh = source.height] = numbers;
    if (numbers.length === 8)
      [sx = 0, sy = 0, sw = 0, sh = 0, dx = 0, dy = 0, dw = 0, dh = 0] =
        numbers;
    if (sw < 0) [sx, sw] = [sx + sw, -sw];
    if (sh < 0) [sy, sh] = [sy + sh, -sh];
    if (dw < 0) [dx, dw] = [dx + dw, -dw];
    if (dh < 0) [dy, dh] = [dy + dh, -dh];
    if (sw === 0 || sh === 0 || dw === 0 || dh === 0) return;
    painter.emit(source.kind === "image" ? OP.drawImage : OP.drawCanvas, [
      source.id,
      sx,
      sy,
      sw,
      sh,
      dx,
      dy,
      dw,
      dh,
    ]);
  }

  createImageData(first: number | ImageData, height?: number): ImageData {
    if (first instanceof ImageData)
      return new ImageData(first.width, first.height);
    const width = Math.abs(toLong(first));
    const rows = Math.abs(toLong(height));
    const painter = painterOf(this);
    if (width === 0 || rows === 0)
      throw new DOMException(
        `${prefix("createImageData", painter.type)}The source ${width === 0 ? "width" : "height"} is 0.`,
        "IndexSizeError",
      );
    return new ImageData(width, rows);
  }

  getImageData(sx: number, sy: number, sw: number, sh: number): ImageData {
    let [x, y, width, height] = [sx, sy, sw, sh].map((value) =>
      toLong(value),
    ) as [number, number, number, number];
    const painter = painterOf(this);
    if (width === 0 || height === 0)
      throw new DOMException(
        `${prefix("getImageData", painter.type)}The source ${width === 0 ? "width" : "height"} is 0.`,
        "IndexSizeError",
      );
    if (width < 0) [x, width] = [x + width, -width];
    if (height < 0) [y, height] = [y + height, -height];
    if (width * height * 4 > 2 ** 31 - 1)
      throw new RangeError(
        `${prefix("getImageData", painter.type)}Out of memory at ImageData creation.`,
      );
    painter.begin();
    const bytes = commands.query(OP.getImageData, [x, y, width, height]);
    const data = new Uint8ClampedArray(width * height * 4);
    data.set(bytes.subarray(0, data.length));
    return new ImageData(data, width, height);
  }

  putImageData(
    imageData: ImageData,
    dx: number,
    dy: number,
    dirtyX = 0,
    dirtyY = 0,
    dirtyWidth?: number,
    dirtyHeight?: number,
  ): void {
    const painter = painterOf(this);
    if (!(imageData instanceof ImageData))
      throw new TypeError(
        `${prefix("putImageData", painter.type)}parameter 1 is not of type 'ImageData'.`,
      );
    const values = [
      imageData.width,
      imageData.height,
      toLong(dx),
      toLong(dy),
      toLong(dirtyX),
      toLong(dirtyY),
      toLong(dirtyWidth ?? imageData.width),
      toLong(dirtyHeight ?? imageData.height),
    ];
    painter.begin();
    commands.query(
      OP.putImageData,
      values,
      imageData.data.buffer.slice(
        imageData.data.byteOffset,
        imageData.data.byteOffset + imageData.data.byteLength,
      ),
    );
  }
}

export const focusRings = {
  isElement: (_value: unknown): boolean => false,
  isFocused: (_element: unknown, _canvas: unknown): boolean => false,
};

export class CanvasRenderingContext2D {
  constructor(surface?: Surface, settings: Record<string, unknown> = {}) {
    attachPainter(this, surface, settings, "CanvasRenderingContext2D");
  }

  get canvas(): unknown {
    return painterOf(this).surface.element;
  }

  drawFocusIfNeeded(...args: Array<unknown>): void {
    const painter = painterOf(this);
    const context = prefix("drawFocusIfNeeded", "CanvasRenderingContext2D");
    if (args.length === 0)
      throw new TypeError(`${context}1 argument required, but only 0 present.`);
    const [first, second] = args;
    const hasPath = first instanceof Path2D && args.length > 1;
    const element = hasPath ? second : first;
    if (!focusRings.isElement(element))
      throw new TypeError(
        `${context}parameter ${hasPath ? 2 : 1} is not of type 'Element'.`,
      );
    if (!focusRings.isFocused(element, painter.surface.element)) return;
    const source = painter.withPath(hasPath ? first : undefined);
    const { state } = painter;
    painter.stack.push({ ...state, dash: [...state.dash] });
    painter.emit(OP.save, []);
    const ring: Paint = { color: "", rgba: [0, 95 / 255, 204 / 255, 1] };
    painter.state = {
      ...state,
      stroke: ring,
      strokeVersion: painter.sendPaint(1, ring),
      shadowRgba: [0, 0, 0, 0],
    };
    painter.emit(OP.alpha, [1]);
    painter.emit(OP.composite, [0]);
    painter.emit(OP.lineWidth, [5]);
    painter.emit(OP.lineJoin, [JOINS.indexOf("round")]);
    painter.emit(OP.dash, [0]);
    painter.sendShadow();
    painter.emit(OP.stroke, [source]);
    painter.state = painter.stack.pop() ?? state;
    painter.emit(OP.restore, []);
  }
}

export class OffscreenCanvasRenderingContext2D {
  constructor(surface?: Surface, settings: Record<string, unknown> = {}) {
    attachPainter(this, surface, settings, "OffscreenCanvasRenderingContext2D");
  }

  get canvas(): unknown {
    return painterOf(this).surface.element;
  }
}

for (const context of [
  CanvasRenderingContext2D,
  OffscreenCanvasRenderingContext2D,
]) {
  mixin(context, BaseContext, PathBuilder);
  idl(context);
}

function snapshotOf(source: CanvasSource, values: Array<number>): number {
  if (source.kind === "image")
    return commands.numbers(OP.imageSnapshot, [source.id, ...values])[0] ?? 0;
  commands.target(source.id);
  return commands.numbers(OP.snapshot, values)[0] ?? 0;
}

const offscreen = new WeakMap<OffscreenCanvas, Surface | null>();

function offscreenSurface(canvas: OffscreenCanvas, method: string): Surface {
  const surface = offscreen.get(canvas);
  if (surface == null)
    throw new DOMException(
      `${prefix(method, "OffscreenCanvas")}Cannot ${method === "getContext" ? "get context" : "use"} from a canvas that has transferred its control to offscreen.`,
      "InvalidStateError",
    );
  return surface;
}

export class OffscreenCanvas extends EventTarget {
  declare oncontextlost: ((event: Event) => void) | null;
  declare oncontextrestored: ((event: Event) => void) | null;

  constructor(width: number, height: number, id = 0) {
    super();
    const surface = new Surface(
      toUnsigned(width),
      toUnsigned(height),
      null,
      id,
    );
    surface.element = this;
    offscreen.set(this, surface);
  }

  get width(): number {
    return offscreen.get(this)?.width ?? 0;
  }

  set width(value: number) {
    const surface = offscreen.get(this);
    surface?.resize(toUnsigned(value), surface.height);
  }

  get height(): number {
    return offscreen.get(this)?.height ?? 0;
  }

  set height(value: number) {
    const surface = offscreen.get(this);
    surface?.resize(surface.width, toUnsigned(value));
  }

  getContext(
    type: string,
    options: Record<string, unknown> = {},
  ): object | null {
    if (type !== "2d") {
      const target = offscreenSurface(this, "getContext");
      const gl = webglContext(target, this, type, options, (run) => {
        setTimeout(run, 0);
      });
      if (gl !== undefined) return gl;
      if (type === "webgpu")
        return webgpuContext(target, this, (run) => {
          setTimeout(run, 0);
        });
      if (type === "bitmaprenderer") return bitmapRenderer(target, true);
      throw new TypeError(
        `${prefix("getContext", "OffscreenCanvas")}The provided value '${type}' is not a valid enum value of type OffscreenRenderingContextType.`,
      );
    }
    const surface = offscreenSurface(this, "getContext");
    if (
      surface.context != null &&
      !(surface.context instanceof OffscreenCanvasRenderingContext2D)
    )
      return null;
    surface.context ??= new OffscreenCanvasRenderingContext2D(surface, options);
    surface.ensure();
    return surface.context;
  }

  transferToImageBitmap(): ImageBitmap {
    const surface = offscreenSurface(this, "transferToImageBitmap");
    const { width, height } = surface;
    const id = snapshotOf(surface.source(), [
      0,
      0,
      width,
      height,
      width,
      height,
      0,
      1,
    ]);
    commands.target(surface.id);
    commands.push(OP.save);
    commands.push(OP.transform, ...IDENTITY);
    commands.push(OP.clearRect, 0, 0, width, height);
    commands.push(OP.restore);
    return new ImageBitmap(INTERNAL, id, width, height);
  }

  async convertToBlob(
    options: { type?: string; quality?: number } = {},
  ): Promise<Blob> {
    const surface = offscreenSurface(this, "convertToBlob");
    const blob = surface.blob(options.type ?? "image/png", options.quality);
    if (blob == null)
      throw new DOMException(
        `${prefix("convertToBlob", "OffscreenCanvas")}The size of the OffscreenCanvas is zero.`,
        "IndexSizeError",
      );
    return blob;
  }
}

const renderers = slotted<{
  surface: Surface;
  isStretched: boolean;
  image: [number, number, number] | null;
}>();

function paintBitmap(context: ImageBitmapRenderingContext): void {
  const { surface, isStretched, image } = renderers.slot(context);
  commands.target(surface.ensure());
  commands.push(OP.save);
  commands.push(OP.transform, ...IDENTITY);
  commands.push(OP.clearRect, 0, 0, surface.width, surface.height);
  if (image != null) {
    const [id, width, height] = image;
    commands.push(
      OP.drawImage,
      id,
      0,
      0,
      width,
      height,
      0,
      0,
      isStretched ? surface.width : width,
      isStretched ? surface.height : height,
    );
  }
  commands.push(OP.restore);
}

export class ImageBitmapRenderingContext {
  constructor(token?: symbol, surface?: Surface, isStretched = false) {
    if (token !== INTERNAL || surface == null)
      throw illegalConstructor("ImageBitmapRenderingContext");
    renderers.slots.set(this, { surface, isStretched, image: null });
    surface.onResize = () => {
      paintBitmap(this);
    };
  }

  get canvas(): unknown {
    return renderers.slot(this).surface.element;
  }

  transferFromImageBitmap(...args: Array<unknown>): void {
    const slot = renderers.slot(this);
    const method = prefix(
      "transferFromImageBitmap",
      "ImageBitmapRenderingContext",
    );
    if (args.length === 0)
      throw new TypeError(`${method}1 argument required, but only 0 present.`);
    const [bitmap] = args;
    if (bitmap != null && !(bitmap instanceof ImageBitmap))
      throw new TypeError(`${method}parameter 1 is not of type 'ImageBitmap'.`);
    if (bitmap != null && bitmapHandle(bitmap) == null)
      throw new DOMException(
        `${method}The input ImageBitmap has been detached`,
        "InvalidStateError",
      );
    if (slot.image != null) commands.push(OP.release, slot.image[0]);
    const [id, width = 0, height = 0] =
      bitmap == null ? [] : detachBitmap(bitmap);
    slot.image = id == null ? null : [id, width, height];
    paintBitmap(this);
  }
}

idl(ImageBitmapRenderingContext);

export function bitmapRenderer(
  surface: Surface,
  isStretched: boolean,
): ImageBitmapRenderingContext | null {
  if (surface.context instanceof ImageBitmapRenderingContext)
    return surface.context;
  if (surface.context != null) return null;
  const context = new ImageBitmapRenderingContext(
    INTERNAL,
    surface,
    isStretched,
  );
  surface.context = context;
  surface.ensure();
  return context;
}

withEventHandlers(OffscreenCanvas, ["contextlost", "contextrestored"]);
idl(OffscreenCanvas);

addImageSource((value) => {
  if (value instanceof ImageBitmap) {
    const handle = bitmapHandle(value);
    if (handle == null)
      throw new DOMException(
        "The image source is detached.",
        "InvalidStateError",
      );
    return handle;
  }
  if (!(value instanceof OffscreenCanvas)) return;
  const surface = offscreen.get(value);
  if (surface == null)
    throw new DOMException(
      "The image source is detached.",
      "InvalidStateError",
    );
  return surface.source();
});

registerHostType({
  name: "ImageBitmap",
  matches: (value) => value instanceof ImageBitmap,
  clone: (value) => {
    const handle = bitmapHandle(value as ImageBitmap);
    if (handle == null) return [0, 0, 0];
    const id = snapshotOf(handle, [
      0,
      0,
      handle.width,
      handle.height,
      handle.width,
      handle.height,
      0,
      1,
    ]);
    return [id, handle.width, handle.height];
  },
  transfer: (value) => detachBitmap(value as ImageBitmap),
  isDetached: (value) => bitmapHandle(value as ImageBitmap) == null,
  create: ([id = 0, width = 0, height = 0]) =>
    new ImageBitmap(INTERNAL, id, width, height),
});

registerHostType({
  name: "OffscreenCanvas",
  matches: (value) => value instanceof OffscreenCanvas,
  transfer: (value) => {
    const canvas = value as OffscreenCanvas;
    const surface = offscreenSurface(canvas, "postMessage");
    if (surface.context != null)
      throw new DOMException(
        "Cannot transfer an OffscreenCanvas with a rendering context.",
        "InvalidStateError",
      );
    const id = surface.ensure();
    releases?.unregister(surface);
    offscreen.set(canvas, null);
    return [id, surface.width, surface.height];
  },
  isDetached: (value) => offscreen.get(value as OffscreenCanvas) == null,
  create: ([id = 0, width = 0, height = 0]) =>
    new OffscreenCanvas(width, height, id),
});

async function bytesOf(blob: Blob): Promise<Uint8Array> {
  return blobBytes(blob);
}

export function decodeImage(
  bytes: Uint8Array,
): { id: number; width: number; height: number } | null {
  const copy = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  const [id = 0, width = 0, height = 0] = commands.numbers(OP.decode, [], copy);
  return id === 0 ? null : { id, width, height };
}

type BitmapOptions = {
  imageOrientation?: string;
  resizeWidth?: number;
  resizeHeight?: number;
  resizeQuality?: string;
};

async function bitmapSource(image: unknown): Promise<CanvasSource | null> {
  const method = "createImageBitmap";
  if (image instanceof Blob) {
    const decoded = decodeImage(await bytesOf(image));
    if (decoded == null)
      throw new DOMException(
        `${prefix(method, "Window")}The source image could not be decoded.`,
        "InvalidStateError",
      );
    const source: CanvasSource = { kind: "image", ...decoded };
    track(source, OP.release, decoded.id);
    return source;
  }
  if (image instanceof ImageData) {
    const copy = image.data.buffer.slice(
      image.data.byteOffset,
      image.data.byteOffset + image.data.byteLength,
    );
    const id =
      commands.numbers(
        OP.imageFromData,
        [image.width, image.height],
        copy,
      )[0] ?? 0;
    const source: CanvasSource = {
      kind: "image",
      id,
      width: image.width,
      height: image.height,
    };
    track(source, OP.release, id);
    return source;
  }
  return resolveSource(image, method, "Window");
}

function scaledSize(
  width: number,
  height: number,
  options: BitmapOptions | undefined,
): [number, number] {
  const ratio = width / height;
  const { resizeWidth, resizeHeight } = options ?? {};
  return [
    resizeWidth ??
      (resizeHeight == null ? width : Math.round(resizeHeight * ratio)),
    resizeHeight ??
      (resizeWidth == null ? height : Math.round(resizeWidth / ratio)),
  ];
}

async function createImageBitmap(
  image: unknown,
  ...rest: Array<unknown>
): Promise<ImageBitmap> {
  const hasCrop = rest.length >= 4;
  const crop = hasCrop ? rest.slice(0, 4).map((value) => toLong(value)) : [];
  if (crop[2] === 0 || crop[3] === 0)
    throw new DOMException(
      `${prefix("createImageBitmap", "Window")}The crop rect ${crop[2] === 0 ? "width" : "height"} is 0.`,
      "IndexSizeError",
    );
  const options = rest[hasCrop ? 4 : 0] as BitmapOptions | undefined;
  const source = await bitmapSource(image);
  if (source == null)
    throw new DOMException(
      `${prefix("createImageBitmap", "Window")}The image element contains no image data.`,
      "InvalidStateError",
    );
  let [sx = 0, sy = 0, sw = source.width, sh = source.height] = crop;
  if (sw < 0) [sx, sw] = [sx + sw, -sw];
  if (sh < 0) [sy, sh] = [sy + sh, -sh];
  const [width, height] = scaledSize(sw, sh, options);
  const quality = ["pixelated", "low", "medium", "high"].indexOf(
    options?.resizeQuality ?? "low",
  );
  const id = snapshotOf(source, [
    sx,
    sy,
    sw,
    sh,
    width,
    height,
    options?.imageOrientation === "flipY" ? 1 : 0,
    Math.max(0, quality),
  ]);
  return new ImageBitmap(INTERNAL, id, width, height);
}

export const canvasGlobals = {
  CanvasRenderingContext2D,
  OffscreenCanvasRenderingContext2D,
  ImageBitmapRenderingContext,
  CanvasGradient,
  CanvasPattern,
  ImageData,
  ImageBitmap,
  OffscreenCanvas,
  Path2D,
  TextMetrics,
  DOMMatrix,
  DOMMatrixReadOnly,
  DOMPoint,
  DOMPointReadOnly,
  DOMQuad,
  DOMRect,
  DOMRectList,
  DOMRectReadOnly,
  createImageBitmap,
};
