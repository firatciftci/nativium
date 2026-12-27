import type { Canvas } from "#web/canvas.native";
import type { Surface } from "#web/parts/canvas/canvas";
import { reportFamily } from "#native/linked";
import { toInt32 } from "#native/validate";
import { mountView } from "#native/view";
import {
  afterFrame,
  document,
  endFrame,
  flush,
  hostFailed,
  hostLoaded,
  interfaces,
  nativeHost,
  onFlush,
  slots,
  SNElement,
  watchAttributes,
  watchElements,
} from "#renderer";
import { commands, OP } from "#web/canvas-commands";
import { defineCanvas } from "#web/canvas-globals";
import {
  addImageSource,
  dataURLBytes,
  decodeImage,
  focusRings,
} from "#web/canvas-sources";
import CanvasView from "#web/canvas.native";
import { internalFetch } from "#web/csp";
import { DOMException } from "#web/events";
import { dropAnswer } from "#web/fetch";
import {
  DOMMatrix,
  DOMMatrixReadOnly,
  DOMPoint,
  DOMPointReadOnly,
  DOMQuad,
  DOMRect,
  DOMRectList,
  DOMRectReadOnly,
} from "#web/geometry";
import { captureCanvas } from "#web/mediastream";
import { part } from "#web/parts";

type Decoded = {
  src: string;
  state: "loading" | "done" | "broken";
  id: number;
  width: number;
  height: number;
};

const byId = new Map<number, CanvasElement>();

class CanvasElement {
  readonly element: SNElement;
  readonly surface: Surface;
  view: ReturnType<typeof mountView<Canvas>> = null;
  isTransferred = false;

  constructor(element: SNElement) {
    this.element = element;
    reportFamily("canvas");
    this.surface = new (part("canvas").Surface)(
      dimension(element, "width"),
      dimension(element, "height"),
      {
        fontBase: () =>
          Number(/^[\d.]+/.exec(computed(element, "font-size"))?.[0] ?? 10),
        direction: () =>
          computed(element, "direction") === "rtl" ? "rtl" : "ltr",
        color: () => computed(element, "color") || "black",
        presented: (isChanged) => {
          if (isChanged) this.sync();
          if (this.surface.isDirect) this.view?.methods.presented();
        },
      },
    );
    this.surface.element = element;
  }

  sync(): void {
    const { element } = this;
    const id = this.surface.id;
    if (id === 0 || !element.isConnected || !CanvasView.supported) {
      this.view?.close();
      this.view = null;
      byId.delete(id);
      commands.hide(id);
      return;
    }
    const props = {
      canvas: id,
      live: this.isTransferred,
      gpu:
        this.surface.context != null &&
        !(
          this.surface.context instanceof
          part("canvas").CanvasRenderingContext2D
        ),
      direct: this.surface.isDirect,
      width: toInt32(this.surface.width),
      height: toInt32(this.surface.height),
      ...presentation(element),
    };
    if (this.view != null) {
      this.view.update(props);
      return;
    }
    commands.show(id);
    byId.set(id, this);
    this.view = mountView(CanvasView, element, props);
  }

  draw(): void {
    this.view?.methods.draw();
  }
}

const canvases = new WeakMap<SNElement, CanvasElement>();
const elements = watchElements("canvas");
const decoded = new WeakMap<SNElement, Decoded>();
const installed = { isDone: false };

function computed(element: SNElement, property: string): string {
  if (!element.isConnected) return "";
  flush();
  return nativeHost()?.computed?.(slots(element).nodeId, property) ?? "";
}

function fraction(token: string | undefined): number {
  if (token == null) return 0.5;
  if (token.endsWith("%")) return Number(token.slice(0, -1)) / 100;
  if (token === "left" || token === "top") return 0;
  if (token === "right" || token === "bottom") return 1;
  return Number(/^-?[\d.]+/.exec(token)?.[0] ?? 0) === 0 ? 0 : 0.5;
}

export function presentation(element: SNElement): {
  fit: string;
  position: Array<number>;
  rendering: string;
} {
  const [x, y] = computed(element, "object-position").split(/\s+/, 2);
  return {
    fit: computed(element, "object-fit") || "fill",
    position: [fraction(x), fraction(y)],
    rendering: computed(element, "image-rendering") || "auto",
  };
}

function dimension(element: SNElement, name: "width" | "height"): number {
  const fallback = name === "width" ? 300 : 150;
  const text = element.getAttribute(name);
  if (text == null) return fallback;
  const match = /^\s*(\d+)/.exec(text);
  return match == null ? fallback : Number(match[1]);
}

function canvasOf(element: SNElement): CanvasElement {
  const found = canvases.get(element);
  if (found != null) return found;
  const created = new CanvasElement(element);
  canvases.set(element, created);
  return created;
}

function resized(element: SNElement): void {
  const canvas = canvases.get(element);
  if (canvas == null || canvas.isTransferred) return;
  canvas.surface.resize(
    dimension(element, "width"),
    dimension(element, "height"),
  );
  canvas.sync();
}

function syncCanvases(): void {
  for (const element of elements) canvases.get(element)?.sync();
}

async function bytesOf(src: string): Promise<Uint8Array> {
  const inline = dataURLBytes(src);
  if (inline != null) return inline;
  const response = await internalFetch(src);
  if (!response.ok) {
    dropAnswer(response);
    throw new Error(String(response.status));
  }
  return new Uint8Array(await response.arrayBuffer());
}

export async function canDecode(src: string): Promise<boolean> {
  try {
    const image = decodeImage(await bytesOf(src));
    if (image == null) return false;
    commands.push(OP.release, image.id);
    return true;
  } catch {
    return false;
  }
}

function decodeElement(element: SNElement): Decoded {
  const { src } = element;
  const known = decoded.get(element);
  if (known?.src === src) return known;
  if (known != null && known.id !== 0) commands.push(OP.release, known.id);
  const entry: Decoded = {
    src,
    state: src === "" ? "broken" : "loading",
    id: 0,
    width: 0,
    height: 0,
  };
  decoded.set(element, entry);
  if (src === "") return entry;
  void bytesOf(src)
    .then((bytes) => decodeImage(bytes))
    .catch(() => null)
    .then((image) => {
      if (decoded.get(element) !== entry) {
        if (image != null) commands.push(OP.release, image.id);
        return;
      }
      if (image == null) entry.state = "broken";
      else Object.assign(entry, image, { state: "done" });
      if (element.isConnected) return;
      if (image == null) hostFailed(slots(element).nodeId);
      else hostLoaded(slots(element).nodeId, image.width, image.height);
    });
  return entry;
}

function loadDetached(element: SNElement): void {
  if (element.isConnected) return;
  slots(element).isImageComplete = false;
  queueMicrotask(() => {
    if (!element.isConnected) decodeElement(element);
  });
}

function Image(width?: number, height?: number): SNElement {
  const element = document.createElement("img");
  if (width !== undefined) element.setAttribute("width", String(width));
  if (height !== undefined) element.setAttribute("height", String(height));
  return element;
}

Image.prototype = interfaces.named("HTMLImageElement").prototype;

function reflectDimension(name: "width" | "height"): PropertyDescriptor {
  return {
    configurable: true,
    get(this: SNElement) {
      return dimension(this, name);
    },
    set(this: SNElement, value: unknown) {
      const number = Math.trunc(Number(value));
      this.setAttribute(
        name,
        String(Number.isFinite(number) && number >= 0 ? number : 0),
      );
      resized(this);
    },
  };
}

export function installCanvas(): void {
  if (installed.isDone) return;
  installed.isDone = true;
  const host = nativeHost();
  if (host != null) host.frameEnd = endFrame;
  focusRings.isElement = (value) => value instanceof SNElement;
  focusRings.isFocused = (element, canvas) =>
    element instanceof SNElement &&
    canvas instanceof SNElement &&
    element !== canvas &&
    canvas.contains(element) &&
    document.activeElement === element;
  addImageSource((value) => {
    if (!(value instanceof SNElement)) return;
    if (slots(value).tag === "canvas") {
      return canvasOf(value).surface.source();
    }
    if (slots(value).tag !== "img") return;
    const entry = decodeElement(value);
    if (entry.state === "broken")
      throw new DOMException(
        "The HTMLImageElement provided is in the 'broken' state.",
        "InvalidStateError",
      );
    if (entry.state === "loading") return null;
    return {
      kind: "image",
      id: entry.id,
      width: entry.width,
      height: entry.height,
    };
  });
  watchAttributes("canvas", (element, name) => {
    if (name === "width" || name === "height") resized(element);
  });
  watchAttributes("img", (element, name) => {
    if (name === "src") loadDetached(element);
  });
  commands.onShow = (id) => byId.get(id)?.draw();
  interfaces.define({
    width: reflectDimension("width"),
    height: reflectDimension("height"),
    getContext: {
      configurable: true,
      value(
        this: SNElement,
        type: string,
        options: Record<string, unknown> = {},
      ): object | null {
        const canvas = canvasOf(this);
        const {
          bitmapRenderer,
          CanvasRenderingContext2D,
          webglContext,
          webgpuContext,
        } = part("canvas");
        if (canvas.isTransferred)
          throw new DOMException(
            "Failed to execute 'getContext' on 'HTMLCanvasElement': Cannot get context from a canvas that has transferred its control to offscreen.",
            "InvalidStateError",
          );
        const { surface } = canvas;
        if (type === "bitmaprenderer") {
          const renderer = bitmapRenderer(surface, false);
          canvas.sync();
          return renderer;
        }
        if (type !== "2d") {
          const gl =
            type === "webgpu"
              ? webgpuContext(surface, this, afterFrame)
              : webglContext(surface, this, type, options, afterFrame);
          if (gl != null) {
            surface.ensure();
            canvas.sync();
          }
          return gl ?? null;
        }
        if (
          surface.context != null &&
          !(surface.context instanceof CanvasRenderingContext2D)
        )
          return null;
        surface.context ??= new CanvasRenderingContext2D(surface, options);
        surface.ensure();
        canvas.sync();
        return surface.context;
      },
    },
    toDataURL: {
      configurable: true,
      value(this: SNElement, type?: string, quality?: number): string {
        const canvas = canvasOf(this);
        if (canvas.isTransferred)
          throw new DOMException(
            "Failed to execute 'toDataURL' on 'HTMLCanvasElement': Cannot get data URL from a canvas that has transferred its control to offscreen.",
            "InvalidStateError",
          );
        return canvas.surface.dataURL(type ?? "image/png", quality);
      },
    },
    toBlob: {
      configurable: true,
      value(
        this: SNElement,
        callback: (blob: Blob | null) => void,
        type?: string,
        quality?: number,
      ): void {
        if (typeof callback !== "function")
          throw new TypeError(
            "Failed to execute 'toBlob' on 'HTMLCanvasElement': parameter 1 is not of type 'Function'.",
          );
        const canvas = canvasOf(this);
        if (canvas.isTransferred)
          throw new DOMException(
            "Failed to execute 'toBlob' on 'HTMLCanvasElement': Cannot call toBlob on a canvas that has transferred its control to offscreen.",
            "InvalidStateError",
          );
        const blob = canvas.surface.blob(type ?? "image/png", quality);
        setTimeout(() => {
          callback(blob as Blob | null);
        }, 0);
      },
    },
    captureStream: {
      configurable: true,
      value(this: SNElement, frameRate?: unknown): object {
        const canvas = canvasOf(this);
        return captureCanvas(
          this,
          () => ({
            width: canvas.surface.width,
            height: canvas.surface.height,
          }),
          () => canvas.surface.source().id,
          frameRate,
        );
      },
    },
    transferControlToOffscreen: {
      configurable: true,
      value(this: SNElement): object {
        const canvas = canvasOf(this);
        if (canvas.surface.context != null || canvas.isTransferred)
          throw new DOMException(
            "Failed to execute 'transferControlToOffscreen' on 'HTMLCanvasElement': Cannot transfer control from a canvas that has a rendering context.",
            "InvalidStateError",
          );
        const { surface } = canvas;
        const id = surface.ensure();
        canvas.isTransferred = true;
        canvas.view?.close();
        canvas.view = null;
        canvas.sync();
        return new (part("canvas").OffscreenCanvas)(
          surface.width,
          surface.height,
          id,
        );
      },
    },
  });
  onFlush(syncCanvases);
  defineCanvas();
}

export const canvasWindowGlobals = {
  Image,
  DOMMatrix,
  DOMMatrixReadOnly,
  DOMPoint,
  DOMPointReadOnly,
  DOMQuad,
  DOMRect,
  DOMRectList,
  DOMRectReadOnly,
};
