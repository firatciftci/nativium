import { afterEach, describe, expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { installWindow } from "#dom/window";
import { canvasRun } from "#headless-canvas";
import { commands, connectCanvas, OP } from "#web/canvas-commands";
import { structuredClone } from "#web/clone";
import { launch } from "@nativium/core/headless";
import Canvas from "./fixtures/Canvas.ts";
import Offscreen from "./fixtures/workers/offscreen.ts?worker";

installWindow();

const session: { app: Headless | null } = { app: null };

afterEach(async () => {
  await session.app?.destroy();
  session.app = null;
});

function board(): HTMLCanvasElement {
  session.app = launch(Canvas);
  const found: unknown = document.querySelector("#board");
  if (!(found instanceof HTMLCanvasElement)) throw new TypeError("no canvas");
  return found;
}

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const found = canvas.getContext("2d");
  if (found == null) throw new Error("no 2d context");
  return found;
}

function pixel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
): Array<number> {
  return [...ctx.getImageData(x, y, 1, 1).data];
}

describe("hTMLCanvasElement", () => {
  it("reflects width and height and resets the bitmap when they change", () => {
    const canvas = board();
    expect([canvas.width, canvas.height]).toEqual([100, 50]);
    const ctx = context(canvas);
    expect(canvas.getContext("2d")).toBe(ctx);
    expect(canvas.getContext("webgl")).toBeNull();
    ctx.fillStyle = "red";
    ctx.fillRect(0, 0, 10, 10);
    expect(pixel(ctx, 5, 5)).toEqual([255, 0, 0, 255]);
    canvas.width = 200;
    expect(canvas.getAttribute("width")).toBe("200");
    expect(pixel(ctx, 5, 5)).toEqual([0, 0, 0, 0]);
    expect(ctx.fillStyle).toBe("#000000");
  });

  it("encodes PNG data URLs and blobs", async () => {
    const canvas = board();
    const ctx = context(canvas);
    ctx.fillStyle = "#00f";
    ctx.fillRect(0, 0, 100, 50);
    expect(canvas.toDataURL()).toMatch(/^data:image\/png;base64,iVBORw0KGgo/);
    expect(canvas.toDataURL("image/jpeg", 0.5)).toMatch(
      /^data:image\/jpeg;base64,\/9j\//,
    );
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve);
    });
    expect(blob?.type).toBe("image/png");
  });
});

describe("canvasRenderingContext2D", () => {
  it("keeps state across save and restore", () => {
    const ctx = context(board());
    ctx.fillStyle = "rgba(255, 0, 0, 0.5)";
    expect(ctx.fillStyle).toBe("rgba(255, 0, 0, 0.5)");
    ctx.save();
    ctx.fillStyle = "blue";
    ctx.lineWidth = 4;
    ctx.translate(10, 0);
    ctx.restore();
    expect(ctx.fillStyle).toBe("rgba(255, 0, 0, 0.5)");
    expect(ctx.lineWidth).toBe(1);
    expect(ctx.getTransform().e).toBe(0);
    ctx.fillStyle = "not a color";
    expect(ctx.fillStyle).toBe("rgba(255, 0, 0, 0.5)");
    ctx.lineWidth = -1;
    expect(ctx.lineWidth).toBe(1);
    ctx.font = "bold 20px serif";
    expect(ctx.font).toBe("bold 20px serif");
    ctx.font = "garbage";
    expect(ctx.font).toBe("bold 20px serif");
  });

  it("draws paths, gradients, and transforms", () => {
    const ctx = context(board());
    const gradient = ctx.createLinearGradient(0, 0, 100, 0);
    gradient.addColorStop(0, "black");
    gradient.addColorStop(1, "white");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 100, 10);
    const [left] = pixel(ctx, 1, 5);
    const [right] = pixel(ctx, 98, 5);
    expect(left).toBeLessThan(10);
    expect(right).toBeGreaterThan(245);
    ctx.fillStyle = "lime";
    ctx.beginPath();
    ctx.arc(50, 30, 10, 0, Math.PI * 2);
    ctx.fill();
    expect(pixel(ctx, 50, 30)).toEqual([0, 255, 0, 255]);
    expect(ctx.isPointInPath(50, 30)).toBe(true);
    expect(ctx.isPointInPath(80, 30)).toBe(false);
    const path = new Path2D("M0 40 h10 v10 h-10 Z");
    ctx.translate(5, 0);
    ctx.fillStyle = "blue";
    ctx.fill(path);
    expect(pixel(ctx, 12, 45)).toEqual([0, 0, 255, 255]);
    expect(pixel(ctx, 2, 45)).toEqual([0, 0, 0, 0]);
  });

  it("round-trips image data", () => {
    const ctx = context(board());
    const data = ctx.createImageData(2, 2);
    data.data.set([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 0, 0]);
    ctx.putImageData(data, 10, 10);
    expect([...ctx.getImageData(10, 10, 2, 2).data]).toEqual([...data.data]);
    expect(() => ctx.getImageData(0, 0, 0, 1)).toThrow(/width is 0/);
  });

  it("measures text with the test font", () => {
    const ctx = context(board());
    ctx.font = "10px Ahem";
    const metrics = ctx.measureText("abc");
    expect(metrics.width).toBe(30);
    expect(metrics.fontBoundingBoxAscent).toBe(8);
    expect(metrics.fontBoundingBoxDescent).toBe(2);
    ctx.fillText("a", 0, 10);
    expect(pixel(ctx, 5, 5)).toEqual([0, 0, 0, 255]);
  });

  it("draws one canvas onto another", () => {
    const ctx = context(board());
    const other = new OffscreenCanvas(4, 4);
    const offscreen = other.getContext("2d");
    if (offscreen == null) throw new Error("no offscreen context");
    offscreen.fillStyle = "red";
    offscreen.fillRect(0, 0, 4, 4);
    ctx.drawImage(other, 20, 20, 8, 8);
    expect(pixel(ctx, 27, 27)).toEqual([255, 0, 0, 255]);
  });

  it("decodes data URL images through Image", async () => {
    const source = new OffscreenCanvas(3, 2);
    const offscreen = source.getContext("2d");
    offscreen?.fillRect(0, 0, 3, 2);
    const blob = await source.convertToBlob();
    const bitmap = await createImageBitmap(blob);
    expect([bitmap.width, bitmap.height]).toEqual([3, 2]);
    const ctx = context(board());
    const image = new Image();
    const loaded = new Promise((resolve) => {
      image.addEventListener("load", resolve, { once: true });
    });
    image.src = ctx.canvas.toDataURL();
    await loaded;
    expect(image.naturalWidth).toBe(100);
    ctx.drawImage(bitmap, 0, 0);
    expect(pixel(ctx, 1, 1)).toEqual([0, 0, 0, 255]);
    const copy = structuredClone(bitmap) as ImageBitmap;
    expect(copy.width).toBe(3);
  });

  it("shows a canvas once its script is done, not at a measurement on the way", async () => {
    const seen: Array<string> = [];
    connectCanvas((buffer, count, strings, data) => {
      const code = new Float64Array(buffer, 0, count).at(-3);
      seen.push(code === OP.show ? "shown" : "ran");
      return canvasRun(buffer, count, strings, data);
    });
    const { onShow } = commands;
    commands.onShow = () => {
      seen.push("drawn");
    };
    try {
      const canvas = new OffscreenCanvas(10, 10);
      const ctx = canvas.getContext("2d");
      if (ctx == null) throw new Error("no 2d context");
      const id = commands.numbers(OP.create, [10, 10])[0] ?? 0;
      commands.show(id);
      seen.length = 0;
      commands.target(id);
      commands.push(OP.clearRect, 0, 0, 10, 10);
      ctx.measureText("a");
      commands.target(id);
      commands.push(OP.clearRect, 0, 0, 10, 10);
      await Promise.resolve();
      expect(seen).toEqual(["ran", "shown", "drawn"]);
      commands.hide(id);
      commands.target(id);
      commands.push(OP.clearRect, 0, 0, 10, 10);
      await Promise.resolve();
      expect(seen).toEqual(["ran", "shown", "drawn", "ran"]);
    } finally {
      connectCanvas(canvasRun);
      commands.onShow = onShow;
    }
  });

  it("transfers control to a worker", async () => {
    const canvas = board();
    const offscreen = canvas.transferControlToOffscreen();
    expect(() => canvas.getContext("2d")).toThrow(/transferred/);
    const worker = new Offscreen();
    const reply = new Promise<MessageEvent>((resolve) => {
      worker.addEventListener("message", resolve, { once: true });
    });
    worker.postMessage({ canvas: offscreen }, [offscreen]);
    const message = await reply;
    expect(message.data).toEqual({ width: 100 });
    const reader = new OffscreenCanvas(1, 1);
    const ctx = reader.getContext("2d");
    ctx?.drawImage(canvas, 0, 0);
    worker.terminate();
  });
});
