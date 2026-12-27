import { DOMException } from "./events.ts";

export const OP = {
  target: 1,
  save: 2,
  restore: 3,
  reset: 4,
  transform: 5,
  alpha: 6,
  composite: 7,
  style: 8,
  lineWidth: 9,
  lineCap: 10,
  lineJoin: 11,
  miter: 12,
  dash: 13,
  dashOffset: 14,
  shadow: 15,
  font: 16,
  text: 17,
  smoothing: 18,
  filter: 19,
  begin: 20,
  move: 21,
  line: 22,
  quad: 23,
  cubic: 24,
  arc: 25,
  arcTo: 26,
  ellipse: 27,
  rect: 28,
  roundRect: 29,
  close: 30,
  scratch: 31,
  scratchEnd: 32,
  pathMatrix: 33,
  pathData: 34,
  fill: 40,
  stroke: 41,
  clip: 42,
  fillRect: 43,
  strokeRect: 44,
  clearRect: 45,
  fillText: 46,
  strokeText: 47,
  drawImage: 48,
  drawCanvas: 49,
  putImageData: 50,
  resize: 51,
  destroy: 52,
  release: 53,
  show: 54,
  create: 60,
  getImageData: 61,
  measure: 62,
  parseFont: 63,
  inPath: 64,
  inStroke: 65,
  encode: 66,
  decode: 67,
  snapshot: 68,
  imageSnapshot: 69,
  imageFromData: 70,
  parseColor: 72,
  parseFilter: 73,
  fontStore: 80,
  fontCheck: 81,
  fontReserve: 82,
  fontRelease: 83,
  fontLocal: 84,
} as const;

export type CanvasHostCall = (
  commands: ArrayBuffer,
  count: number,
  strings: Array<string>,
  data: ArrayBuffer | null,
) => ArrayBuffer | null;

const connection: { call: CanvasHostCall | null } = { call: null };

export function connectCanvas(call: CanvasHostCall): void {
  connection.call = call;
}

function hostCall(): CanvasHostCall {
  const host = Reflect.get(globalThis, "__nativium") as
    | { canvas?: CanvasHostCall }
    | undefined;
  const call = connection.call ?? host?.canvas;
  if (call == null)
    throw new DOMException(
      "This platform has no 2D canvas support.",
      "NotSupportedError",
    );
  return call;
}

class Commands {
  private buffer = new Float64Array(8192);
  private length = 0;
  private strings: Array<string> = [];
  private current = 0;
  private isScheduled = false;
  private readonly touched = new Set<number>();
  private readonly shown = new Set<number>();
  onShow: ((id: number) => void) | null = null;

  private reserve(count: number): void {
    if (this.length + count <= this.buffer.length) return;
    let size = this.buffer.length * 2;
    while (size < this.length + count) size *= 2;
    const next = new Float64Array(size);
    next.set(this.buffer.subarray(0, this.length));
    this.buffer = next;
  }

  private schedule(): void {
    if (this.isScheduled) return;
    this.isScheduled = true;
    queueMicrotask(() => {
      this.isScheduled = false;
      this.flush();
    });
  }

  show(id: number): void {
    this.shown.add(id);
    this.touched.delete(id);
    this.push(OP.show, id, 1);
    this.run();
    this.onShow?.(id);
  }

  hide(id: number): void {
    this.shown.delete(id);
  }

  target(id: number): void {
    this.touched.add(id);
    if (this.current === id) return;
    this.current = id;
    this.reserve(2);
    this.buffer[this.length++] = OP.target;
    this.buffer[this.length++] = id;
  }

  string(text: string): number {
    this.strings.push(text);
    return this.strings.length - 1;
  }

  push(code: number, ...values: Array<number>): void {
    this.reserve(values.length + 1);
    this.buffer[this.length++] = code;
    for (const value of values) this.buffer[this.length++] = value;
    this.schedule();
  }

  pushAll(values: ArrayLike<number>): void {
    this.reserve(values.length);
    for (let index = 0; index < values.length; index++)
      this.buffer[this.length++] = values[index] ?? 0;
    this.schedule();
  }

  run(data: ArrayBuffer | null = null): Uint8Array {
    const length = this.length;
    const strings = this.strings;
    this.length = 0;
    this.strings = [];
    this.current = 0;
    const isEmpty = length === 0 && data == null;
    const result = isEmpty
      ? null
      : hostCall()(this.buffer.buffer, length, strings, data);
    return new Uint8Array(result ?? new ArrayBuffer(0));
  }

  flush(): void {
    const changed = [...this.touched].filter((id) => this.shown.has(id));
    this.touched.clear();
    this.reserve(changed.length * 3);
    for (const id of changed) {
      this.buffer[this.length++] = OP.show;
      this.buffer[this.length++] = id;
      this.buffer[this.length++] = 0;
    }
    if (this.length > 0) this.run();
    for (const id of changed) this.onShow?.(id);
  }

  query(
    code: number,
    values: Array<number>,
    data: ArrayBuffer | null = null,
  ): Uint8Array {
    this.push(code, ...values);
    return this.run(data);
  }

  numbers(
    code: number,
    values: Array<number>,
    data: ArrayBuffer | null = null,
  ): Array<number> {
    const bytes = this.query(code, values, data);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out: Array<number> = [];
    for (let offset = 0; offset + 8 <= bytes.byteLength; offset += 8)
      out.push(view.getFloat64(offset, true));
    return out;
  }
}

export const commands = new Commands();
