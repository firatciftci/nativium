export type WebRTCHost = {
  webrtcLoad: (deliver: () => void) => number;
  webrtcCall: (
    op: number,
    args: ArrayBuffer,
    out: ArrayBuffer,
    data: ArrayBuffer | null,
    offset: number,
    length: number,
  ) => number;
  webrtcPoll: (out: ArrayBuffer) => number;
  webrtcRelease: (id: number) => void;
};

export const OP = {
  createPeer: 1,
  closePeer: 2,
  createOffer: 3,
  createAnswer: 4,
  setLocal: 5,
  setRemote: 6,
  addCandidate: 7,
  createChannel: 8,
  send: 9,
  closeChannel: 10,
  setConfiguration: 11,
  restartIce: 12,
  shouldFireNegotiation: 13,
  channelInfo: 14,
  addTrack: 15,
  addTransceiver: 16,
  removeTrack: 17,
  replaceTrack: 18,
  setDirection: 19,
  stopTransceiver: 20,
  transceivers: 21,
  setVolume: 22,
  outputLevel: 23,
  getStats: 24,
  canInsertDtmf: 25,
  insertDtmf: 26,
  generateCertificate: 27,
  capabilities: 28,
  setCodecPreferences: 29,
  headerExtensions: 30,
  setHeaderExtensions: 31,
  setJitterTarget: 32,
  createTransform: 33,
  bindTransform: 34,
  attachTransform: 35,
  writeFrame: 36,
  cloneFrame: 37,
  retainFrame: 38,
  readFrame: 39,
  setFrameData: 40,
  keyFrameRequest: 41,
  transferChannel: 42,
  livePeers: 43,
} as const;

export const EVENT = {
  result: 1,
  channelMaxMessage: 2,
  gatheringState: 3,
  iceState: 4,
  connectionState: 5,
  negotiationNeeded: 6,
  candidate: 7,
  candidateError: 8,
  dataChannel: 9,
  channelState: 10,
  channelMessage: 11,
  channelBuffered: 12,
  channelSendFailed: 13,
  sctpState: 14,
  dtlsState: 15,
  dtmfTone: 16,
  iceGathering: 17,
  iceCandidate: 18,
  icePair: 19,
  frame: 20,
} as const;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class Reader {
  private readonly numbers: Float64Array;
  private readonly view: Uint8Array;
  private at = 0;

  constructor(buffer: ArrayBuffer, length = buffer.byteLength) {
    this.numbers = new Float64Array(buffer, 0, Math.floor(length / 8));
    this.view = new Uint8Array(buffer, 0, length);
  }

  number(): number {
    const value = this.numbers[this.at] ?? 0;
    this.at += 1;
    return value;
  }

  flag(): boolean {
    return this.number() !== 0;
  }

  bytes(): Uint8Array<ArrayBuffer> {
    const length = this.number();
    const start = this.at * 8;
    this.at += Math.ceil(length / 8);
    return this.view.slice(start, start + length);
  }

  string(): string {
    return decoder.decode(this.bytes());
  }
}

export class Wire {
  private buffer = new ArrayBuffer(1 << 12);
  private numbers = new Float64Array(this.buffer);
  private view = new Uint8Array(this.buffer);
  private at = 0;
  private events = new ArrayBuffer(1 << 16);
  private out = new ArrayBuffer(1 << 18);
  readonly host: WebRTCHost;

  constructor(host: WebRTCHost) {
    this.host = host;
  }

  private reserve(slots: number): void {
    if (this.at + slots <= this.numbers.length) return;
    const grown = new ArrayBuffer(
      Math.max(this.buffer.byteLength * 2, (this.at + slots) * 8),
    );
    new Uint8Array(grown).set(this.view);
    this.buffer = grown;
    this.numbers = new Float64Array(grown);
    this.view = new Uint8Array(grown);
  }

  number(value: number): this {
    this.reserve(1);
    this.numbers[this.at] = value;
    this.at += 1;
    return this;
  }

  flag(isOn: boolean): this {
    return this.number(isOn ? 1 : 0);
  }

  string(text: string): this {
    const encoded = encoder.encode(text);
    this.number(encoded.length);
    this.reserve(Math.ceil(encoded.length / 8));
    this.view.set(encoded, this.at * 8);
    this.at += Math.ceil(encoded.length / 8);
    return this;
  }

  call(op: number, data: Uint8Array | null = null): number {
    this.at = 0;
    return this.host.webrtcCall(
      op,
      this.buffer,
      this.out,
      data == null ? null : (data.buffer as ArrayBuffer),
      data?.byteOffset ?? 0,
      data?.byteLength ?? 0,
    );
  }

  result(): Reader {
    return new Reader(this.out);
  }

  read(op: number): Reader | null {
    const slots = this.at;
    const args = this.buffer.slice(0, slots * 8);
    for (;;) {
      const length = this.call(op);
      if (length === 0) return null;
      if (length <= this.out.byteLength) return new Reader(this.out, length);
      this.out = new ArrayBuffer(length * 2);
      new Uint8Array(this.buffer).set(new Uint8Array(args));
      this.at = slots;
    }
  }

  poll(): Reader | null {
    for (;;) {
      const length = this.host.webrtcPoll(this.events);
      if (length === 0) return null;
      if (length <= this.events.byteLength)
        return new Reader(this.events, length);
      this.events = new ArrayBuffer(length * 2);
    }
  }
}
