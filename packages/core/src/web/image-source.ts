function sourceSize(value: object): { width: number; height: number } {
  for (const [width, height] of [
    ["naturalWidth", "naturalHeight"],
    ["videoWidth", "videoHeight"],
    ["displayWidth", "displayHeight"],
    ["width", "height"],
  ] as const) {
    const w: unknown = Reflect.get(value, width);
    const h: unknown = Reflect.get(value, height);
    if (typeof w === "number" && typeof h === "number")
      return { width: w, height: h };
  }
  return { width: 0, height: 0 };
}

export function sourcePixels(
  value: unknown,
  where: string,
): {
  pixels: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
} | null {
  const ImageDataType: unknown = Reflect.get(globalThis, "ImageData");
  if (typeof ImageDataType === "function" && value instanceof ImageDataType) {
    const data: unknown = Reflect.get(value, "data");
    const { width, height } = sourceSize(value);
    if (data instanceof Uint8ClampedArray)
      return { pixels: new Uint8ClampedArray(data), width, height };
  }
  if (typeof value !== "object" || value === null)
    throw new TypeError(
      `${where}The provided value is not of type '(ImageBitmap or ImageData or HTMLImageElement or HTMLCanvasElement or HTMLVideoElement or OffscreenCanvas or VideoFrame)'.`,
    );
  const { width, height } = sourceSize(value);
  if (width === 0 || height === 0)
    return { pixels: new Uint8ClampedArray(0), width: 0, height: 0 };
  const Offscreen: unknown = Reflect.get(globalThis, "OffscreenCanvas");
  if (typeof Offscreen !== "function") return null;
  const canvas: unknown = Reflect.construct(Offscreen, [width, height]);
  const context: unknown = Reflect.apply(
    Reflect.get(canvas as object, "getContext") as (type: string) => unknown,
    canvas,
    ["2d"],
  );
  if (typeof context !== "object" || context === null) return null;
  Reflect.apply(
    Reflect.get(context, "drawImage") as (...args: Array<unknown>) => void,
    context,
    [value, 0, 0],
  );
  const image: unknown = Reflect.apply(
    Reflect.get(context, "getImageData") as (...args: Array<number>) => unknown,
    context,
    [0, 0, width, height],
  );
  const data: unknown =
    typeof image === "object" && image !== null
      ? Reflect.get(image, "data")
      : null;
  if (!(data instanceof Uint8ClampedArray)) return null;
  return { pixels: new Uint8ClampedArray(data), width, height };
}
