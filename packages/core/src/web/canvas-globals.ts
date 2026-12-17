import { defineFrom } from "./define.ts";
import { registerLazyHostType } from "./host-types.ts";
import { part } from "./parts.ts";

export function defineCanvas(): void {
  defineFrom("canvas", [
    "CanvasRenderingContext2D",
    "OffscreenCanvasRenderingContext2D",
    "ImageBitmapRenderingContext",
    "CanvasGradient",
    "CanvasPattern",
    "ImageData",
    "ImageBitmap",
    "OffscreenCanvas",
    "Path2D",
    "TextMetrics",
    "createImageBitmap",
  ]);
  registerLazyHostType("ImageBitmap", () => part("canvas"));
  registerLazyHostType("OffscreenCanvas", () => part("canvas"));
}
