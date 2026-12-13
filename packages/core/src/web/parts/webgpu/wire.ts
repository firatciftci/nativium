export type WebGPUHost = {
  webgpuCall: (
    op: number,
    args: ArrayBuffer,
    out: ArrayBuffer,
    data: ArrayBuffer | null,
    offset: number,
    length: number,
  ) => number;
  webgpuPoll: (out: ArrayBuffer) => number;
  webgpuRelease: (id: number) => void;
};

export const OP = {
  requestAdapter: 1,
  adapterInfo: 2,
  adapterLimits: 3,
  adapterFeatures: 4,
  requestDevice: 5,
  deviceQueue: 6,
  deviceDestroy: 7,
  createBuffer: 8,
  bufferMap: 9,
  bufferRead: 10,
  bufferWrite: 11,
  bufferUnmap: 12,
  bufferDestroy: 13,
  createTexture: 14,
  textureView: 15,
  textureDestroy: 16,
  createSampler: 17,
  createBindGroupLayout: 18,
  createPipelineLayout: 19,
  createBindGroup: 20,
  createShaderModule: 21,
  compilationInfo: 22,
  createComputePipeline: 23,
  createRenderPipeline: 24,
  pipelineBindGroupLayout: 25,
  createCommandEncoder: 26,
  beginComputePass: 27,
  beginRenderPass: 28,
  copyBufferToBuffer: 29,
  copyBufferToTexture: 30,
  copyTextureToBuffer: 31,
  copyTextureToTexture: 32,
  clearBuffer: 33,
  resolveQuerySet: 34,
  encoderFinish: 35,
  pushDebugGroup: 36,
  popDebugGroup: 37,
  insertDebugMarker: 38,
  setPipeline: 39,
  setBindGroup: 40,
  dispatch: 41,
  dispatchIndirect: 42,
  passEnd: 43,
  setVertexBuffer: 44,
  setIndexBuffer: 45,
  draw: 46,
  drawIndexed: 47,
  drawIndirect: 48,
  drawIndexedIndirect: 49,
  setViewport: 50,
  setScissorRect: 51,
  setBlendConstant: 52,
  setStencilReference: 53,
  beginOcclusionQuery: 54,
  endOcclusionQuery: 55,
  executeBundles: 56,
  createRenderBundleEncoder: 57,
  bundleFinish: 58,
  queueSubmit: 59,
  queueWriteBuffer: 60,
  queueWriteTexture: 61,
  queueWorkDone: 62,
  createQuerySet: 63,
  querySetDestroy: 64,
  pushErrorScope: 65,
  popErrorScope: 66,
  deviceLimits: 67,
  deviceFeatures: 68,
  wgslFeatures: 69,
  readTexture: 70,
  injectError: 71,
  copyExternalImage: 72,
  setImmediates: 73,
  importExternalTexture: 74,
  expireExternalTexture: 75,
  validateTexture: 76,
  present: 77,
} as const;

export const EVENT = {
  adapter: 1,
  device: 2,
  lost: 3,
  error: 4,
  map: 5,
  workDone: 6,
  errorScope: 7,
  compilation: 8,
  computePipeline: 9,
  renderPipeline: 10,
} as const;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class Reader {
  private readonly numbers: Float64Array;
  private readonly bytes: Uint8Array;
  private at = 0;

  constructor(buffer: ArrayBuffer, length = buffer.byteLength) {
    this.numbers = new Float64Array(buffer, 0, Math.floor(length / 8));
    this.bytes = new Uint8Array(buffer, 0, length);
  }

  get isDone(): boolean {
    return this.at >= this.numbers.length;
  }

  number(): number {
    const value = this.numbers[this.at] ?? 0;
    this.at += 1;
    return value;
  }

  string(): string {
    const length = this.number();
    const start = this.at * 8;
    this.at += Math.ceil(length / 8);
    return decoder.decode(this.bytes.subarray(start, start + length));
  }
}

export class Wire {
  private buffer = new ArrayBuffer(1 << 16);
  private numbers = new Float64Array(this.buffer);
  private bytes = new Uint8Array(this.buffer);
  private at = 0;
  private events = new ArrayBuffer(1 << 16);
  readonly out = new ArrayBuffer(1 << 16);

  readonly host: WebGPUHost;

  constructor(host: WebGPUHost) {
    this.host = host;
  }

  private reserve(slots: number): void {
    if (this.at + slots <= this.numbers.length) return;
    const grown = new ArrayBuffer(
      Math.max(this.buffer.byteLength * 2, (this.at + slots) * 8),
    );
    new Uint8Array(grown).set(this.bytes);
    this.buffer = grown;
    this.numbers = new Float64Array(grown);
    this.bytes = new Uint8Array(grown);
  }

  number(value: number): this {
    this.reserve(1);
    this.numbers[this.at] = value;
    this.at += 1;
    return this;
  }

  bool(isOn: boolean): this {
    return this.number(isOn ? 1 : 0);
  }

  string(text: string): this {
    const encoded = encoder.encode(text);
    this.number(encoded.length);
    this.reserve(Math.ceil(encoded.length / 8));
    this.bytes.set(encoded, this.at * 8);
    this.at += Math.ceil(encoded.length / 8);
    return this;
  }

  call(
    op: number,
    data: ArrayBuffer | null = null,
    offset = 0,
    length = 0,
  ): number {
    this.at = 0;
    return this.host.webgpuCall(
      op,
      this.buffer,
      this.out,
      data,
      offset,
      length,
    );
  }

  result(): Reader {
    return new Reader(this.out);
  }

  poll(): Reader | null {
    for (;;) {
      const length = this.host.webgpuPoll(this.events);
      if (length === 0) return null;
      if (length <= this.events.byteLength)
        return new Reader(this.events, length);
      this.events = new ArrayBuffer(length * 2);
    }
  }
}
