import { DOMException } from "#web/events";
import { idl } from "#web/idl";
import type { GPUTexture } from "./api.ts";
import type { Dict } from "./encode.ts";
import {
  canvasTexture,
  destroyTexture,
  isDevice,
  presentTexture,
  readTexture,
  textureInfo,
  validateCanvasTexture,
} from "./api.ts";
import { convert } from "./convert.ts";

export type CanvasTarget = {
  canvas: object;
  width: () => number;
  height: () => number;
  publish: (pixels: Uint8ClampedArray, width: number, height: number) => void;
  presented: (isDirect: boolean) => void;
  changed: () => void;
};

type State = {
  target: CanvasTarget;
  configuration: Dict | null;
  texture: GPUTexture | null;
  isDirty: boolean;
  front: ReturnType<typeof textureInfo> | null;
};

const states = new WeakMap<object, State>();
const TOKEN = Symbol("canvas");
const FORMATS = new Set(["bgra8unorm", "rgba8unorm", "rgba16float"]);
const TRANSIENT_ATTACHMENT = 0x20;

function stateOf(value: unknown): State {
  const found =
    typeof value === "object" && value !== null ? states.get(value) : undefined;
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

function where(name: string): string {
  return `Failed to execute '${name}' on 'GPUCanvasContext': `;
}

function required(context: unknown, count: number, name: string): State {
  if (count > 0) return stateOf(context);
  stateOf(context);
  throw new TypeError(`${where(name)}1 argument required, but only 0 present.`);
}

function drop(state: State): void {
  if (state.texture != null) destroyTexture(state.texture);
  state.texture = null;
}

function toneMappingMode(value: unknown): string {
  const raw =
    typeof value === "object" && value !== null
      ? (Reflect.get(value, "mode") as unknown)
      : undefined;
  if (raw === undefined) return "standard";
  const mode = String(raw);
  if (mode !== "standard" && mode !== "extended")
    throw new TypeError(
      `${where("configure")}Failed to read the 'toneMapping' property from 'GPUCanvasConfiguration': Failed to read the 'mode' property from 'CanvasToneMapping': The provided value '${mode}' is not a valid enum value of type CanvasToneMappingMode.`,
    );
  return mode;
}

function textureDescriptor(state: State, configuration: Dict): Dict {
  return {
    size: [state.target.width(), state.target.height(), 1],
    format: configuration.format,
    usage: configuration.usage,
    viewFormats: configuration.viewFormats,
    label: "",
  };
}

export class GPUCanvasContext {
  constructor(token?: symbol) {
    if (token !== TOKEN) throw new TypeError("Illegal constructor");
  }

  get canvas(): object {
    return stateOf(this).target.canvas;
  }

  configure(configuration: unknown): void {
    const state = required(this, arguments.length, "configure");
    const dict = convert(
      ["d", "GPUCanvasConfiguration"],
      configuration,
      where("configure"),
    ) as Dict;
    if (!isDevice(dict.device))
      throw new TypeError(
        `${where("configure")}Failed to read the 'device' property from 'GPUCanvasConfiguration': Failed to convert value to 'GPUDevice'.`,
      );
    if (!FORMATS.has(String(dict.format)))
      throw new TypeError(
        `${where("configure")}Unsupported canvas texture format '${String(dict.format)}'.`,
      );
    if (((dict.usage as number) & TRANSIENT_ATTACHMENT) !== 0)
      throw new TypeError(
        `${where("configure")}Unsupported TransientAttachment texture usage`,
      );
    dict.toneMapping = { mode: toneMappingMode(dict.toneMapping) };
    drop(state);
    state.configuration = dict;
    validateCanvasTexture(dict.device, textureDescriptor(state, dict));
  }

  unconfigure(): void {
    const state = stateOf(this);
    drop(state);
    state.configuration = null;
  }

  getConfiguration(): Dict | null {
    const configuration = stateOf(this).configuration;
    return configuration == null
      ? null
      : {
          ...configuration,
          viewFormats: [...(configuration.viewFormats as Array<string>)],
        };
  }

  getCurrentTexture(): GPUTexture {
    const state = stateOf(this);
    const configuration = state.configuration;
    if (configuration == null)
      throw new DOMException(
        `${where("getCurrentTexture")}context is not configured.`,
        "InvalidStateError",
      );
    if (state.texture != null) return state.texture;
    state.texture = canvasTexture(
      configuration.device,
      textureDescriptor(state, configuration),
    );
    state.isDirty = true;
    state.target.changed();
    return state.texture;
  }
}
idl(GPUCanvasContext);

export function createCanvasContext(target: CanvasTarget): GPUCanvasContext {
  const context = new GPUCanvasContext(TOKEN);
  states.set(context, {
    target,
    configuration: null,
    texture: null,
    isDirty: false,
    front: null,
  });
  return context;
}

export function isCanvasContext(value: unknown): value is GPUCanvasContext {
  return value instanceof GPUCanvasContext;
}

function half(bits: number): number {
  const exponent = (bits >> 10) & 0x1f;
  const fraction = bits & 0x3_ff;
  const sign = bits & 0x80_00 ? -1 : 1;
  if (exponent === 0) return sign * fraction * 2 ** -24;
  if (exponent === 0x1f) return fraction === 0 ? sign * Infinity : NaN;
  return sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
}

function readPixels(
  info: ReturnType<typeof textureInfo>,
): Uint8ClampedArray<ArrayBuffer> | null {
  const read = readTexture(info);
  if (read == null) return null;
  if (info.format === "rgba16float") {
    const halves = new Uint16Array(read);
    const pixels = new Uint8ClampedArray(halves.length);
    for (const [at, bits] of halves.entries())
      pixels[at] = Math.round(half(bits) * 255);
    return pixels;
  }
  const pixels = new Uint8ClampedArray(read);
  const count = pixels.length;
  if (info.format === "bgra8unorm")
    for (let at = 0; at < count; at += 4) {
      const blue = pixels[at] ?? 0;
      pixels[at] = pixels[at + 2] ?? 0;
      pixels[at + 2] = blue;
    }
  return pixels;
}

function publish(
  state: State,
  info: ReturnType<typeof textureInfo>,
  isOpaque: boolean,
): void {
  const pixels = readPixels(info);
  if (pixels == null) {
    return;
  }

  for (let at = 0; at < pixels.length; at += 4) {
    const alpha = pixels[at + 3] ?? 0;
    if (isOpaque) pixels[at + 3] = 255;
    else if (alpha !== 0 && alpha !== 255)
      for (let channel = at; channel < at + 3; channel++)
        pixels[channel] = Math.min(
          255,
          Math.round(((pixels[channel] ?? 0) * 255) / alpha),
        );
  }
  state.target.publish(pixels, info.width, info.height);
}

export function presentCanvas(context: GPUCanvasContext, canvas = 0): void {
  const state = stateOf(context);
  const texture = state.texture;
  const configuration = state.configuration;
  if (texture == null || configuration == null || !state.isDirty) return;
  state.isDirty = false;
  const info = textureInfo(texture);
  const isOpaque = configuration.alphaMode !== "premultiplied";
  const front = canvas === 0 ? 0 : presentTexture(info, canvas, isOpaque);
  state.front = front === 0 ? null : { ...info, id: front };
  if (canvas !== 0) state.target.presented(front !== 0);
  if (front === 0) publish(state, info, isOpaque);
  drop(state);
}

export function publishCanvas(context: GPUCanvasContext): void {
  const state = stateOf(context);
  if (state.isDirty) {
    presentCanvas(context);
    return;
  }
  const { front, configuration } = state;
  if (front == null || configuration == null) return;
  state.front = null;
  publish(state, front, configuration.alphaMode !== "premultiplied");
}

export function resizeCanvas(context: GPUCanvasContext): void {
  drop(stateOf(context));
}
