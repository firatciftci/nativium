import type { Host } from "#host";
import {
  dispatch,
  DOMException,
  Event,
  EventTarget,
  MessageEvent,
  missingArguments,
  trust,
  withEventHandlers,
} from "#web/events";
import { Blob, blobBytes, bytesOfView } from "#web/form-data";
import { idl } from "#web/idl";
import {
  hostTrack,
  MediaStream,
  MediaStreamTrack,
} from "#web/parts/mediastream";
import type { RTCCertificate } from "./certificate.ts";
import type { Dict } from "./convert.ts";
import type {
  RTCRtpReceiver,
  RTCRtpTransceiver,
  TransceiverSet,
} from "./rtp.ts";
import type { RTCStatsReport } from "./stats.ts";
import type { Reader, WebRTCHost } from "./wire.ts";
import {
  certificateHandle,
  keyRequest,
  wrapCertificate,
} from "./certificate.ts";
import {
  dictionary,
  enforceRange,
  enumValue,
  long,
  member,
  sequence,
  stringSequence,
} from "./convert.ts";
import {
  closeTransceivers,
  dtmfToneChanged,
  readDirection,
  readKind,
  RTCRtpSender,
  senderTransceiver,
  setSenderTrack,
  syncTransceivers,
  transceiverId,
  transceiverOf,
} from "./rtp.ts";
import { emptyStats, readStats } from "./stats.ts";
import { EVENT, OP, Wire } from "./wire.ts";

const TOKEN = Symbol("webrtc");
const CLOSED_MESSAGE = "The RTCPeerConnection's signalingState is 'closed'.";
const MODIFIED_SDP =
  "The SDP does not match the previously generated SDP for this type";
const MAX_SEND_QUEUE = 16 * 1024 * 1024;
const SDP_TYPES = ["offer", "pranswer", "answer", "rollback"] as const;
const BUNDLE_POLICIES = ["balanced", "max-compat", "max-bundle"] as const;
const MUX_POLICIES = ["negotiate", "require"] as const;
const TRANSPORT_POLICIES = ["relay", "all"] as const;
const PRIORITIES = ["very-low", "low", "medium", "high"] as const;
const BINARY_TYPES = ["blob", "arraybuffer"] as const;
const ERROR_NAMES = [
  "",
  "OperationError",
  "OperationError",
  "InvalidAccessError",
  "RangeError",
  "SyntaxError",
  "InvalidStateError",
  "InvalidModificationError",
  "NetworkError",
  "OperationError",
  "OperationError",
  "OperationError",
];
const ERROR_DETAILS = [
  "",
  "data-channel-failure",
  "dtls-failure",
  "fingerprint-failure",
  "sctp-failure",
  "sdp-syntax-error",
  "hardware-encoder-not-available",
  "hardware-encoder-error",
];

type SdpType = (typeof SDP_TYPES)[number];
type Pending = {
  resolve: (reader: Reader) => void;
  reject: (reader: Reader) => void;
};
type NativeError = {
  type: number;
  detail: number;
  sctpCause: number;
  message: string;
};

const engine: { wire: Wire | null; nextRequest: number } = {
  wire: null,
  nextRequest: 1,
};
const requests = new Map<number, Pending>();
const peers = new Map<number, RTCPeerConnection>();
const channels = new Map<number, RTCDataChannel>();
const registry = new FinalizationRegistry<number>((id) =>
  engine.wire?.host.webrtcRelease(id),
);

export function outputLevel(): number {
  return host().call(OP.outputLevel);
}

function host(): Wire {
  if (engine.wire != null) return engine.wire;
  const native = (globalThis as typeof globalThis & { __nativium?: Host })
    .__nativium;
  const loaded: WebRTCHost | null = native?.webrtc?.() ?? null;
  if (!loaded?.webrtcLoad(deliver))
    throw new DOMException(
      "Failed to initialize native PeerConnection.",
      "NotSupportedError",
    );
  engine.wire = new Wire(loaded);
  return engine.wire;
}

function request(pending: Pending): number {
  const id = engine.nextRequest;
  engine.nextRequest += 1;
  requests.set(id, pending);
  return id;
}

async function requestStats(
  peer: number,
  selector: 0 | 1 | 2,
  transceiver: number,
): Promise<RTCStatsReport> {
  return new Promise((resolve) => {
    const id = request({
      resolve: (reader) => resolve(readStats(reader)),
      reject: () => resolve(emptyStats()),
    });
    host()
      .number(peer)
      .number(id)
      .number(selector)
      .number(transceiver)
      .call(OP.getStats);
  });
}

function readError(reader: Reader): NativeError {
  return {
    type: reader.number(),
    detail: reader.number(),
    sctpCause: reader.number(),
    message: reader.string(),
  };
}

function toException(error: NativeError, method: string): Error | DOMException {
  const message = `Failed to execute '${method}' on 'RTCPeerConnection': ${error.message}`;
  if (
    error.type === 11 ||
    (error.detail !== 0 && ERROR_NAMES[error.type] === "OperationError")
  )
    return new RTCError(
      {
        errorDetail: ERROR_DETAILS[error.detail] ?? "data-channel-failure",
        ...(error.sctpCause >= 0 && { sctpCauseCode: error.sctpCause }),
      },
      message,
    );
  const name = ERROR_NAMES[error.type] ?? "OperationError";
  if (name === "RangeError") return new RangeError(message);
  return new DOMException(message, name);
}

type Description = { type: SdpType; sdp: string } | null;

function readDescription(reader: Reader): Description {
  if (!reader.flag()) return null;
  return { type: reader.string() as SdpType, sdp: reader.string() };
}

const described = new WeakMap<object, RTCSessionDescription>();

function describe(found: Description): RTCSessionDescription | null {
  if (found == null) return null;
  const known = described.get(found) ?? new RTCSessionDescription(found);
  described.set(found, known);
  return known;
}

function deliver(): void {
  const reader = engine.wire?.poll();
  if (reader == null) return;
  const kind = reader.number();
  const id = reader.number();
  if (kind === EVENT.result) {
    const pending = requests.get(id);
    if (pending == null) return;
    requests.delete(id);
    if (reader.flag()) pending.resolve(reader);
    else pending.reject(reader);
    return;
  }
  const channel = channels.get(id);
  if (channel != null) {
    channelEvent(channel, kind, reader);
    return;
  }
  const peer = peers.get(id);
  if (peer != null) peerEvent(peer, kind, reader);
}

type SignalingState =
  | "stable"
  | "have-local-offer"
  | "have-remote-offer"
  | "have-local-pranswer"
  | "have-remote-pranswer"
  | "closed";
type GatheringState = "new" | "gathering" | "complete";
type IceConnectionState =
  | "new"
  | "checking"
  | "connected"
  | "completed"
  | "disconnected"
  | "failed"
  | "closed";
type ConnectionState =
  | "new"
  | "connecting"
  | "connected"
  | "disconnected"
  | "failed"
  | "closed";
type ChannelState = "connecting" | "open" | "closing" | "closed";

type Configuration = {
  bundlePolicy: (typeof BUNDLE_POLICIES)[number];
  certificates: Array<NonNullable<ReturnType<typeof certificateHandle>>>;
  encodedInsertableStreams: boolean;
  iceCandidatePoolSize: number;
  iceServers: Array<{
    urls: Array<string>;
    username: string;
    credential: string;
  }>;
  iceTransportPolicy: (typeof TRANSPORT_POLICIES)[number];
  rtcpMuxPolicy: (typeof MUX_POLICIES)[number];
};

function isValidURL(url: URL, isTurn: boolean): boolean {
  const scheme = url.protocol.slice(0, -1);
  if (!isTurn)
    return (scheme === "stun" || scheme === "stuns") && url.search === "";
  if (scheme !== "turn" && scheme !== "turns") return false;
  if (url.search === "") return true;
  const parts = url.search
    .slice(1)
    .split("=")
    .filter((part) => part !== "");
  return parts.length >= 2 && parts[0] === "transport";
}

function parseConfiguration(value: unknown, prefix: string): Configuration {
  const dict = dictionary(value, "RTCConfiguration", prefix);
  const bundlePolicy =
    dict.bundlePolicy === undefined
      ? "balanced"
      : enumValue(
          dict.bundlePolicy,
          BUNDLE_POLICIES,
          "RTCBundlePolicy",
          member("RTCConfiguration", "bundlePolicy", prefix),
        );
  const certificates: Configuration["certificates"] = [];
  if (dict.certificates !== undefined) {
    const where = member("RTCConfiguration", "certificates", prefix);
    for (const value of sequence(dict.certificates, where)) {
      const handle = certificateHandle(value);
      if (handle == null)
        throw new TypeError(
          `${where}Failed to convert value to 'RTCCertificate'.`,
        );
      certificates.push(handle);
    }
  }
  const isEncodedInsertableStreams = Boolean(dict.encodedInsertableStreams);
  const iceCandidatePoolSize =
    dict.iceCandidatePoolSize === undefined
      ? 0
      : enforceRange(
          dict.iceCandidatePoolSize,
          255,
          "octet",
          member("RTCConfiguration", "iceCandidatePoolSize", prefix),
        );
  const servers: Array<Dict> = [];
  if (dict.iceServers !== undefined) {
    const where = member("RTCConfiguration", "iceServers", prefix);
    if (
      dict.iceServers === null ||
      typeof dict.iceServers !== "object" ||
      typeof (dict.iceServers as Iterable<unknown>)[Symbol.iterator] !==
        "function"
    )
      throw new TypeError(
        `${where}The object must have a callable @@iterator property.`,
      );
    for (const server of dict.iceServers as Iterable<unknown>)
      servers.push(dictionary(server, "RTCIceServer", where));
  }
  const iceTransportPolicy =
    dict.iceTransportPolicy === undefined
      ? "all"
      : enumValue(
          dict.iceTransportPolicy,
          TRANSPORT_POLICIES,
          "RTCIceTransportPolicy",
          member("RTCConfiguration", "iceTransportPolicy", prefix),
        );
  const rtcpMuxPolicy =
    dict.rtcpMuxPolicy === undefined
      ? "require"
      : enumValue(
          dict.rtcpMuxPolicy,
          MUX_POLICIES,
          "RTCRtcpMuxPolicy",
          member("RTCConfiguration", "rtcpMuxPolicy", prefix),
        );
  const iceServers: Configuration["iceServers"] = [];
  for (const server of servers) {
    const where = member("RTCConfiguration", "iceServers", prefix);
    const credential =
      server.credential === undefined ? undefined : String(server.credential);
    const url = server.url === undefined ? undefined : String(server.url);
    const urls =
      server.urls === undefined
        ? undefined
        : typeof server.urls === "string" ||
            server.urls === null ||
            typeof server.urls !== "object"
          ? [String(server.urls)]
          : stringSequence(server.urls, where);
    const username =
      server.username === undefined ? undefined : String(server.username);
    const strings = urls ?? (url == null ? null : [url]);
    if (strings == null) throw new TypeError(`${prefix}Malformed RTCIceServer`);
    const converted: Array<string> = [];
    for (const text of strings) {
      let parsed: URL;
      try {
        parsed = new URL(text);
      } catch {
        throw new DOMException(
          `${prefix}'${text}' is not a valid URL.`,
          "SyntaxError",
        );
      }
      const isTurn = isValidURL(parsed, true);
      if (!isTurn && !isValidURL(parsed, false))
        throw new DOMException(
          `${prefix}'${text}' is not a valid stun or turn URL.`,
          "SyntaxError",
        );
      if (isTurn && (username === undefined || credential === undefined))
        throw new DOMException(
          `${prefix}Both username and credential are required when the URL scheme is "turn" or "turns".`,
          "InvalidAccessError",
        );
      converted.push(parsed.href);
    }
    iceServers.push({
      urls: converted,
      username: username ?? "",
      credential: credential ?? "",
    });
  }
  return {
    bundlePolicy,
    certificates,
    encodedInsertableStreams: isEncodedInsertableStreams,
    iceCandidatePoolSize,
    iceServers,
    iceTransportPolicy,
    rtcpMuxPolicy,
  };
}

function writeConfiguration(target: Wire, config: Configuration): void {
  target.number(config.iceServers.length);
  for (const server of config.iceServers) {
    target.number(server.urls.length);
    for (const url of server.urls) target.string(url);
    target.string(server.username).string(server.credential);
  }
  target
    .string(config.iceTransportPolicy)
    .string(config.bundlePolicy)
    .string(config.rtcpMuxPolicy)
    .number(config.iceCandidatePoolSize);
}

function fingerprintLine(sdp: string, at: number): string {
  let end = sdp.indexOf("\r\n", at + 1);
  if (end === -1) end = sdp.indexOf("\n", at + 1);
  return end === -1 ? sdp.slice(at) : sdp.slice(at, end);
}

function isFingerprintChanged(previous: string, next: string): boolean {
  const nextAt = next.indexOf("\na=fingerprint:");
  if (nextAt === -1) return false;
  const previousAt = previous.indexOf("\na=fingerprint:");
  if (previousAt === -1) return true;
  return (
    fingerprintLine(previous, previousAt) !== fingerprintLine(next, nextAt)
  );
}

function isAllowedFor(state: SignalingState, type: SdpType): boolean {
  if (type === "offer")
    return ["stable", "have-local-offer", "have-remote-pranswer"].includes(
      state,
    );
  if (type === "answer" || type === "pranswer")
    return state === "have-local-pranswer" || state === "have-remote-offer";
  return false;
}

type PeerSlot = {
  id: number;
  configuration: Configuration;
  signalingState: SignalingState;
  iceGatheringState: GatheringState;
  iceConnectionState: IceConnectionState;
  connectionState: ConnectionState;
  isClosed: boolean;
  pendingLocal: Description;
  currentLocal: Description;
  pendingRemote: Description;
  currentRemote: Description;
  lastOffer: string;
  lastAnswer: string;
  pendingOffers: number;
  pendingAnswers: number;
  sctp: RTCSctpTransport | null;
  rtp: TransceiverSet;
};

const peerSlots = new WeakMap<object, PeerSlot>();

function peerSlot(self: object): PeerSlot {
  const found = peerSlots.get(self);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

function applyTransceivers(
  slot: PeerSlot,
  id: number,
  prefix: string,
): RTCRtpTransceiver {
  const reader = host().result();
  if (id === 0) {
    const error = readError(reader);
    throw new DOMException(`${prefix}${error.message}`, "InvalidStateError");
  }
  syncTransceivers(slot.rtp, reader, null);
  const transceiver = transceiverOf(slot.rtp, id);
  if (transceiver == null)
    throw new DOMException(
      `${prefix}The transceiver is missing.`,
      "OperationError",
    );
  return transceiver;
}

function updateDescriptions(slot: PeerSlot, reader: Reader): void {
  slot.pendingLocal = readDescription(reader);
  slot.currentLocal = readDescription(reader);
  slot.pendingRemote = readDescription(reader);
  slot.currentRemote = readDescription(reader);
}

function fire(target: EventTarget, event: Event): void {
  trust(event);
  dispatch(target, event);
}

function changeSignalingState(
  peer: RTCPeerConnection,
  slot: PeerSlot,
  state: SignalingState,
): void {
  if (slot.signalingState === state || slot.signalingState === "closed") return;
  slot.signalingState = state;
  if (!slot.isClosed) fire(peer, new Event("signalingstatechange"));
}

function applyState(
  peer: RTCPeerConnection,
  slot: PeerSlot,
  reader: Reader,
): void {
  const signaling = reader.string() as SignalingState;
  updateDescriptions(slot, reader);
  updateSctp(slot, reader);
  const fireTracks = syncTransceivers(
    slot.rtp,
    reader,
    slot.isClosed ? null : peer,
  );
  if (slot.isClosed) return;
  if (
    signaling === "have-remote-offer" &&
    slot.signalingState === "have-local-offer"
  ) {
    const pendingRemote = slot.pendingRemote;
    slot.pendingRemote = null;
    changeSignalingState(peer, slot, "stable");
    slot.pendingRemote = pendingRemote;
  }
  changeSignalingState(peer, slot, signaling);
  fireTracks();
}

function updateSctp(slot: PeerSlot, reader: Reader): void {
  if (!reader.flag()) {
    slot.sctp = null;
    return;
  }
  const state = reader.string() as RTCSctpTransportState;
  const maxMessageSize = reader.number();
  const maxChannels = reader.number();
  const dtlsState = reader.string() as RTCDtlsTransportState;
  const isNew = slot.sctp == null;
  slot.sctp ??= new RTCSctpTransport(
    TOKEN,
    new RTCDtlsTransport(TOKEN, dtlsState),
  );
  const sctp = sctpSlot(slot.sctp);
  if (isNew) sctp.state = state;
  sctp.maxMessageSize = maxMessageSize < 0 ? Infinity : maxMessageSize;
  if (maxChannels >= 0) sctp.maxChannels = maxChannels;
}

function peerEvent(
  peer: RTCPeerConnection,
  kind: number,
  reader: Reader,
): void {
  const slot = peerSlot(peer);
  if (slot.isClosed) return;
  switch (kind) {
    case EVENT.gatheringState: {
      const state = reader.string() as GatheringState;
      if (slot.iceGatheringState !== state) {
        slot.iceGatheringState = state;
        fire(peer, new Event("icegatheringstatechange"));
      }
      if (state === "complete" && !peerSlot(peer).isClosed)
        fire(
          peer,
          new RTCPeerConnectionIceEvent("icecandidate", { candidate: null }),
        );
      return;
    }
    case EVENT.iceConnectionState: {
      const state = reader.string() as IceConnectionState;
      if (slot.iceConnectionState === state) return;
      slot.iceConnectionState = state;
      fire(peer, new Event("iceconnectionstatechange"));
      return;
    }
    case EVENT.connectionState: {
      const state = reader.string() as ConnectionState;
      if (slot.connectionState === state) return;
      slot.connectionState = state;
      fire(peer, new Event("connectionstatechange"));
      return;
    }
    case EVENT.negotiationNeeded: {
      const event = reader.number();
      if (
        host().number(slot.id).number(event).call(OP.shouldFireNegotiation) ===
        0
      )
        return;
      fire(peer, new Event("negotiationneeded"));
      return;
    }
    case EVENT.candidate: {
      const candidate = reader.string();
      const sdpMid = reader.string();
      const sdpMLineIndex = reader.number();
      const usernameFragment = reader.string();
      reader.string();
      updateDescriptions(slot, reader);
      const init = { candidate, sdpMid, sdpMLineIndex, usernameFragment };
      fire(
        peer,
        new RTCPeerConnectionIceEvent("icecandidate", {
          candidate: new RTCIceCandidate(init),
        }),
      );
      return;
    }
    case EVENT.candidateError: {
      const address = reader.string();
      const port = reader.number();
      const url = reader.string();
      const errorCode = reader.number();
      const errorText = reader.string();
      fire(
        peer,
        new RTCPeerConnectionIceErrorEvent("icecandidateerror", {
          address: address === "" ? null : address,
          port: port <= 0 ? null : port,
          url,
          errorCode,
          errorText,
        }),
      );
      return;
    }
    case EVENT.dataChannel: {
      const channel = readChannel(reader);
      const state = channelSlot(channel);
      state.readyState = "open";
      state.maxMessageSize =
        slot.sctp == null ? Infinity : sctpSlot(slot.sctp).maxMessageSize;
      fire(peer, new RTCDataChannelEvent("datachannel", { channel }));
      if (channelSlot(channel).readyState === "open")
        fire(channel, new Event("open"));
      return;
    }
    case EVENT.sctpState: {
      if (slot.sctp == null) return;
      const sctp = sctpSlot(slot.sctp);
      const state = reader.string() as RTCSctpTransportState;
      const maxMessageSize = reader.number();
      const maxChannels = reader.number();
      sctp.maxMessageSize = maxMessageSize < 0 ? Infinity : maxMessageSize;
      sctp.maxChannels = maxChannels < 0 ? null : maxChannels;
      if (sctp.state === state || sctp.state === "closed") return;
      sctp.state = state;
      fire(slot.sctp, new Event("statechange"));
      return;
    }
    case EVENT.dtmfTone: {
      dtmfToneChanged(slot.rtp, reader.number(), reader.string());
      return;
    }
    case EVENT.dtlsState: {
      if (slot.sctp == null) return;
      const dtls = sctpSlot(slot.sctp).transport;
      const state = reader.string() as RTCDtlsTransportState;
      const found = dtlsSlot(dtls);
      if (found.state === state || found.state === "closed") return;
      found.state = state;
      fire(dtls, new Event("statechange"));
    }
  }
}

type RTCSctpTransportState = "connecting" | "connected" | "closed";
type RTCDtlsTransportState =
  | "new"
  | "connecting"
  | "connected"
  | "closed"
  | "failed";

const dtlsSlots = new WeakMap<object, { state: RTCDtlsTransportState }>();

function dtlsSlot(self: object): { state: RTCDtlsTransportState } {
  const found = dtlsSlots.get(self);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

export class RTCDtlsTransport extends EventTarget {
  constructor(token?: symbol, state: RTCDtlsTransportState = "new") {
    if (token !== TOKEN) throw new TypeError("Illegal constructor");
    super();
    dtlsSlots.set(this, { state });
  }

  get iceTransport(): null {
    dtlsSlot(this);
    return null;
  }

  get state(): RTCDtlsTransportState {
    return dtlsSlot(this).state;
  }

  getRemoteCertificates(): Array<ArrayBuffer> {
    dtlsSlot(this);
    return [];
  }
}
withEventHandlers(RTCDtlsTransport, ["statechange", "error"]);
idl(RTCDtlsTransport);

type SctpSlot = {
  transport: RTCDtlsTransport;
  state: RTCSctpTransportState;
  maxMessageSize: number;
  maxChannels: number | null;
};

const sctpSlots = new WeakMap<object, SctpSlot>();

function sctpSlot(self: object): SctpSlot {
  const found = sctpSlots.get(self);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

export class RTCSctpTransport extends EventTarget {
  constructor(token?: symbol, transport?: RTCDtlsTransport) {
    if (token !== TOKEN || transport == null)
      throw new TypeError("Illegal constructor");
    super();
    sctpSlots.set(this, {
      transport,
      state: "connecting",
      maxMessageSize: Infinity,
      maxChannels: null,
    });
  }

  get transport(): RTCDtlsTransport {
    return sctpSlot(this).transport;
  }

  get state(): RTCSctpTransportState {
    return sctpSlot(this).state;
  }

  get maxMessageSize(): number {
    return sctpSlot(this).maxMessageSize;
  }

  get maxChannels(): number | null {
    return sctpSlot(this).maxChannels;
  }
}
withEventHandlers(RTCSctpTransport, ["statechange"]);
idl(RTCSctpTransport);

export class RTCPeerConnection extends EventTarget {
  static async generateCertificate(
    ...args: Array<unknown>
  ): Promise<RTCCertificate> {
    if (args.length === 0)
      throw missingArguments("RTCPeerConnection", 1, 0, "generateCertificate");
    const { isRsa, modulus, expires } = keyRequest(args[0]);
    return new Promise((resolve, reject) => {
      const id = request({
        resolve: (reader) => {
          const handle = {
            id: reader.number(),
            expires: reader.number(),
            fingerprint: { algorithm: reader.string(), value: reader.string() },
          };
          registry.register(handle, handle.id);
          resolve(wrapCertificate(handle));
        },
        reject: (reader) => {
          reject(
            new DOMException(
              `Failed to execute 'generateCertificate' on 'RTCPeerConnection': ${readError(reader).message}`,
              "OperationError",
            ),
          );
        },
      });
      host()
        .number(id)
        .flag(isRsa)
        .number(modulus)
        .number(expires)
        .call(OP.generateCertificate);
    });
  }

  constructor(configuration?: unknown) {
    super();
    const prefix = "Failed to construct 'RTCPeerConnection': ";
    const config = parseConfiguration(configuration, prefix);
    if (config.certificates.some((handle) => handle.expires <= Date.now()))
      throw new DOMException(
        `${prefix}Expired certificate(s).`,
        "InvalidAccessError",
      );
    const target = host();
    writeConfiguration(target, config);
    target.number(config.certificates.length);
    for (const handle of config.certificates) target.number(handle.id);
    const id = target.call(OP.createPeer);
    if (id === 0)
      throw new DOMException(
        "Failed to initialize native PeerConnection.",
        "OperationError",
      );
    peerSlots.set(this, {
      id,
      configuration: config,
      signalingState: "stable",
      iceGatheringState: "new",
      iceConnectionState: "new",
      connectionState: "new",
      isClosed: false,
      pendingLocal: null,
      currentLocal: null,
      pendingRemote: null,
      currentRemote: null,
      lastOffer: "",
      lastAnswer: "",
      pendingOffers: 0,
      pendingAnswers: 0,
      sctp: null,
      rtp: {
        list: [],
        streams: new Map(),
        control: {
          setDirection: (transceiver, direction) =>
            host()
              .number(id)
              .number(transceiver)
              .string(direction)
              .call(OP.setDirection),
          stop: (transceiver) =>
            host().number(id).number(transceiver).call(OP.stopTransceiver),
          replace: (transceiver, track) =>
            host()
              .number(id)
              .number(transceiver)
              .number(track == null ? 0 : hostTrack(track))
              .call(OP.replaceTrack),
          output: (transceiver, volume) =>
            host()
              .number(id)
              .number(transceiver)
              .number(volume)
              .call(OP.setVolume),
          stats: async (transceiver, selector) =>
            requestStats(id, selector, transceiver),
          canInsertDtmf: (transceiver) =>
            host().number(id).number(transceiver).call(OP.canInsertDtmf) === 1,
          insertDtmf: (transceiver, tone, duration, gap) =>
            host()
              .number(id)
              .number(transceiver)
              .string(tone)
              .number(duration)
              .number(gap)
              .call(OP.insertDtmf) === 1,
        },
      },
    });
    peers.set(id, this);
    registry.register(this, id);
  }

  private async createDescription(
    slot: PeerSlot,
    op: number,
    isIceRestart: boolean,
    audio: number,
    video: number,
  ): Promise<RTCSessionDescriptionInit> {
    const isOffer = op === OP.createOffer;
    return new Promise((resolve, reject) => {
      const id = request({
        resolve: (reader) => {
          const found = readDescription(reader);
          if (isOffer) slot.pendingOffers -= 1;
          else slot.pendingAnswers -= 1;
          if (found == null) return;
          if (found.type === "offer") slot.lastOffer = found.sdp;
          else if (found.type === "answer") slot.lastAnswer = found.sdp;
          if (slot.isClosed) return;
          resolve({ type: found.type, sdp: found.sdp });
        },
        reject: (reader) => {
          if (isOffer) slot.pendingOffers -= 1;
          else slot.pendingAnswers -= 1;
          if (slot.isClosed) return;
          reject(
            toException(
              readError(reader),
              isOffer ? "createOffer" : "createAnswer",
            ),
          );
        },
      });
      host()
        .number(slot.id)
        .number(id)
        .flag(isIceRestart)
        .number(audio)
        .number(video)
        .call(op);
    });
  }

  private async applyDescription(
    slot: PeerSlot,
    isLocal: boolean,
    type: string,
    sdp: string,
    isImplicit: boolean,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const id = request({
        resolve: (reader) => {
          applyState(this, slot, reader);
          if (!slot.isClosed) resolve();
        },
        reject: (reader) => {
          const error = readError(reader);
          if (!slot.isClosed)
            reject(
              toException(
                error,
                isLocal ? "setLocalDescription" : "setRemoteDescription",
              ),
            );
        },
      });
      host()
        .number(slot.id)
        .number(id)
        .flag(isImplicit)
        .string(type)
        .string(sdp)
        .call(isLocal ? OP.setLocal : OP.setRemote);
    });
  }

  get localDescription(): RTCSessionDescription | null {
    const slot = peerSlot(this);
    return describe(slot.pendingLocal ?? slot.currentLocal);
  }

  get currentLocalDescription(): RTCSessionDescription | null {
    return describe(peerSlot(this).currentLocal);
  }

  get pendingLocalDescription(): RTCSessionDescription | null {
    return describe(peerSlot(this).pendingLocal);
  }

  get remoteDescription(): RTCSessionDescription | null {
    const slot = peerSlot(this);
    return describe(slot.pendingRemote ?? slot.currentRemote);
  }

  get currentRemoteDescription(): RTCSessionDescription | null {
    return describe(peerSlot(this).currentRemote);
  }

  get pendingRemoteDescription(): RTCSessionDescription | null {
    return describe(peerSlot(this).pendingRemote);
  }

  get signalingState(): SignalingState {
    return peerSlot(this).signalingState;
  }

  get iceGatheringState(): GatheringState {
    return peerSlot(this).iceGatheringState;
  }

  get iceConnectionState(): IceConnectionState {
    return peerSlot(this).iceConnectionState;
  }

  get connectionState(): ConnectionState {
    return peerSlot(this).connectionState;
  }

  get canTrickleIceCandidates(): boolean | null {
    const remote = this.remoteDescription;
    if (remote == null) return null;
    return remote.sdp.includes("a=ice-options:trickle");
  }

  get sctp(): RTCSctpTransport | null {
    return peerSlot(this).sctp;
  }

  async createOffer(
    ...args: Array<unknown>
  ): Promise<RTCSessionDescriptionInit | undefined> {
    const slot = peerSlot(this);
    const [first, second, third] = args;
    if (typeof first === "function")
      return legacy(this.createOffer(third), first, second);
    if (slot.signalingState === "closed")
      throw new DOMException(
        `Failed to execute 'createOffer' on 'RTCPeerConnection': ${CLOSED_MESSAGE}`,
        "InvalidStateError",
      );
    if (
      slot.signalingState !== "stable" &&
      slot.signalingState !== "have-local-offer"
    )
      throw new DOMException(
        "Failed to execute 'createOffer' on 'RTCPeerConnection': PeerConnection cannot create an offer in a state other than stable or have-local-offer.",
        "InvalidStateError",
      );
    const options = dictionary(
      first,
      "RTCOfferOptions",
      "Failed to execute 'createOffer' on 'RTCPeerConnection': ",
    );
    const isIceRestart = Boolean(options.iceRestart);
    const audio =
      options.offerToReceiveAudio === undefined
        ? -1
        : Math.max(long(options.offerToReceiveAudio), 0);
    const video =
      options.offerToReceiveVideo === undefined
        ? -1
        : Math.max(long(options.offerToReceiveVideo), 0);
    slot.pendingOffers += 1;
    return this.createDescription(
      slot,
      OP.createOffer,
      isIceRestart,
      audio,
      video,
    );
  }

  async createAnswer(
    ...args: Array<unknown>
  ): Promise<RTCSessionDescriptionInit | undefined> {
    const slot = peerSlot(this);
    const [first, second] = args;
    if (typeof first === "function")
      return legacy(this.createAnswer(), first, second);
    if (slot.signalingState === "closed")
      throw new DOMException(
        `Failed to execute 'createAnswer' on 'RTCPeerConnection': ${CLOSED_MESSAGE}`,
        "InvalidStateError",
      );
    slot.pendingAnswers += 1;
    return this.createDescription(slot, OP.createAnswer, false, -1, -1);
  }

  async setLocalDescription(...args: Array<unknown>): Promise<void> {
    const [first, second, third] = args;
    if (typeof second === "function")
      return legacy(this.setLocalDescription(first), second, third);
    const slot = peerSlot(this);
    if (slot.isClosed)
      throw new DOMException(
        `Failed to execute 'setLocalDescription' on 'RTCPeerConnection': ${CLOSED_MESSAGE}`,
        "InvalidStateError",
      );
    const prefix =
      "Failed to execute 'setLocalDescription' on 'RTCPeerConnection': ";
    const init = dictionary(first, "RTCSessionDescriptionInit", prefix);
    if (init.type === undefined)
      return this.applyDescription(slot, true, "", "", true);
    const sdpMember = init.sdp === undefined ? "" : String(init.sdp);
    const type = enumValue(
      init.type,
      SDP_TYPES,
      "RTCSdpType",
      member("RTCSessionDescriptionInit", "type", prefix),
    );
    let sdp = sdpMember;
    if (sdp === "") {
      sdp =
        type === "offer"
          ? slot.lastOffer
          : type === "answer" || type === "pranswer"
            ? slot.lastAnswer
            : "";
      if (sdp === "" && type !== "rollback") {
        const isCreating =
          (type === "offer" ? slot.pendingOffers : slot.pendingAnswers) > 0;
        if (!isCreating && !isAllowedFor(slot.signalingState, type))
          throw new DOMException(
            "Failed to execute 'setLocalDescription' on 'RTCPeerConnection': The type of the description does not match the expected signaling state.",
            "InvalidStateError",
          );
        return this.applyDescription(slot, true, "", "", true);
      }
    }
    if (type !== "rollback") {
      if (slot.signalingState === "closed")
        throw new DOMException(
          `Failed to execute 'setLocalDescription' on 'RTCPeerConnection': ${CLOSED_MESSAGE}`,
          "InvalidStateError",
        );
      const previous = type === "offer" ? slot.lastOffer : slot.lastAnswer;
      if (sdp !== previous && isFingerprintChanged(previous, sdp))
        throw new DOMException(
          `Failed to execute 'setLocalDescription' on 'RTCPeerConnection': ${MODIFIED_SDP}`,
          "InvalidModificationError",
        );
    }
    return this.applyDescription(slot, true, type, sdp, false);
  }

  async setRemoteDescription(...args: Array<unknown>): Promise<void> {
    const slot = peerSlot(this);
    const [first, second, third] = args;
    if (typeof second === "function")
      return legacy(this.setRemoteDescription(first), second, third);
    if (args.length === 0)
      throw missingArguments("RTCPeerConnection", 1, 0, "setRemoteDescription");
    const prefix =
      "Failed to execute 'setRemoteDescription' on 'RTCPeerConnection': ";
    const init = dictionary(first, "RTCSessionDescriptionInit", prefix);
    const sdp = init.sdp === undefined ? "" : String(init.sdp);
    const type =
      init.type === undefined
        ? null
        : enumValue(
            init.type,
            SDP_TYPES,
            "RTCSdpType",
            member("RTCSessionDescriptionInit", "type", prefix),
          );
    if (slot.isClosed)
      throw new DOMException(`${prefix}${CLOSED_MESSAGE}`, "InvalidStateError");
    return this.applyDescription(slot, false, type ?? "", sdp, false);
  }

  async addIceCandidate(...args: Array<unknown>): Promise<void> {
    const slot = peerSlot(this);
    const [first, second, third] = args;
    if (typeof second === "function")
      return legacy(this.addIceCandidate(first), second, third);
    if (slot.signalingState === "closed")
      throw new DOMException(
        `Failed to execute 'addIceCandidate' on 'RTCPeerConnection': ${CLOSED_MESSAGE}`,
        "InvalidStateError",
      );
    const prefix =
      "Failed to execute 'addIceCandidate' on 'RTCPeerConnection': ";
    const init =
      first instanceof RTCIceCandidate
        ? first.toJSON()
        : dictionary(first, "RTCIceCandidateInit", prefix);
    const candidate =
      init.candidate === undefined ? "" : String(init.candidate);
    if (candidate === "") return;
    const sdpMid = init.sdpMid == null ? null : String(init.sdpMid);
    const sdpMLineIndex =
      init.sdpMLineIndex == null ? null : Number(init.sdpMLineIndex) & 0xff_ff;
    if (sdpMid == null && sdpMLineIndex == null)
      throw new TypeError(
        `${prefix}Candidate missing values for both sdpMid and sdpMLineIndex`,
      );
    return new Promise((resolve, reject) => {
      const id = request({
        resolve: (reader) => {
          reader.string();
          updateDescriptions(slot, reader);
          if (!slot.isClosed) resolve();
        },
        reject: (reader) => {
          const error = readError(reader);
          reader.string();
          updateDescriptions(slot, reader);
          if (!slot.isClosed) reject(toException(error, "addIceCandidate"));
        },
      });
      host()
        .number(slot.id)
        .number(id)
        .string(candidate)
        .string(sdpMid ?? "")
        .number(sdpMLineIndex ?? 0)
        .call(OP.addCandidate);
    });
  }

  restartIce(): void {
    const slot = peerSlot(this);
    if (slot.isClosed) return;
    host().number(slot.id).call(OP.restartIce);
  }

  async getStats(selector: unknown = null): Promise<RTCStatsReport> {
    const slot = peerSlot(this);
    if (selector == null) return requestStats(slot.id, 0, 0);
    if (!(selector instanceof MediaStreamTrack))
      throw new TypeError(
        "Failed to execute 'getStats' on 'RTCPeerConnection': parameter 1 is not of type 'MediaStreamTrack'.",
      );
    const matches: Array<[1 | 2, RTCRtpTransceiver]> = [];
    for (const transceiver of slot.rtp.list) {
      if (transceiver.sender.track === selector) matches.push([1, transceiver]);
      if (transceiver.receiver.track === selector)
        matches.push([2, transceiver]);
    }
    const [match] = matches;
    if (match == null || matches.length > 1)
      throw new DOMException(
        "Failed to execute 'getStats' on 'RTCPeerConnection': There is no sender or receiver for the track.",
        "InvalidAccessError",
      );
    return requestStats(slot.id, match[0], transceiverId(match[1]));
  }

  getConfiguration(): Dict {
    const { configuration } = peerSlot(this);
    return {
      bundlePolicy: configuration.bundlePolicy,
      certificates: configuration.certificates.map((handle) =>
        wrapCertificate(handle),
      ),
      encodedInsertableStreams: configuration.encodedInsertableStreams,
      iceCandidatePoolSize: configuration.iceCandidatePoolSize,
      iceServers: configuration.iceServers.map((server) => ({
        urls: [...server.urls],
        username: server.username,
        credential: server.credential,
      })),
      iceTransportPolicy: configuration.iceTransportPolicy,
      rtcpMuxPolicy: configuration.rtcpMuxPolicy,
    };
  }

  setConfiguration(configuration?: unknown): void {
    const slot = peerSlot(this);
    if (slot.signalingState === "closed")
      throw new DOMException(
        `Failed to execute 'setConfiguration' on 'RTCPeerConnection': ${CLOSED_MESSAGE}`,
        "InvalidStateError",
      );
    const prefix =
      "Failed to execute 'setConfiguration' on 'RTCPeerConnection': ";
    const config = parseConfiguration(configuration, prefix);
    const { certificates } = slot.configuration;
    if (
      config.encodedInsertableStreams !==
        slot.configuration.encodedInsertableStreams ||
      config.certificates.length !== certificates.length ||
      config.certificates.some(
        (handle, index) => handle !== certificates[index],
      )
    )
      throw new DOMException(
        `${prefix}Attempted to modify the PeerConnection's configuration in an unsupported way.`,
        "InvalidModificationError",
      );
    const target = host();
    writeConfiguration(target.number(slot.id), config);
    if (target.call(OP.setConfiguration) !== 0) {
      slot.configuration = config;
      return;
    }
    const { type } = readError(target.result());
    if (type === 7)
      throw new DOMException(
        `${prefix}Attempted to modify the PeerConnection's configuration in an unsupported way.`,
        "InvalidModificationError",
      );
    if (type === 5)
      throw new DOMException(
        `${prefix}The given configuration has a syntax error.`,
        "SyntaxError",
      );
    if (type === 3)
      throw new DOMException(
        `${prefix}The given configuration has invalid parameters.`,
        "InvalidAccessError",
      );
    throw new DOMException(
      `${prefix}Could not update the PeerConnection with the given configuration.`,
      "OperationError",
    );
  }

  createDataChannel(...args: Array<unknown>): RTCDataChannel {
    if (args.length === 0)
      throw missingArguments("RTCPeerConnection", 1, 0, "createDataChannel");
    const slot = peerSlot(this);
    const prefix =
      "Failed to execute 'createDataChannel' on 'RTCPeerConnection': ";
    const label = String(args[0]);
    const init = dictionary(args[1], "RTCDataChannelInit", prefix);
    const where = (key: string): string =>
      member("RTCDataChannelInit", key, prefix);
    const id =
      init.id === undefined
        ? -1
        : enforceRange(init.id, 65_535, "unsigned short", where("id"));
    const maxPacketLifeTime =
      init.maxPacketLifeTime === undefined
        ? -1
        : enforceRange(
            init.maxPacketLifeTime,
            65_535,
            "unsigned short",
            where("maxPacketLifeTime"),
          );
    const maxRetransmits =
      init.maxRetransmits === undefined
        ? -1
        : enforceRange(
            init.maxRetransmits,
            65_535,
            "unsigned short",
            where("maxRetransmits"),
          );
    const priority =
      init.priority === undefined
        ? "low"
        : enumValue(
            init.priority,
            PRIORITIES,
            "RTCPriorityType",
            where("priority"),
          );
    if (PRIORITIES.includes(priority) && slot.signalingState === "closed")
      throw new DOMException(`${prefix}${CLOSED_MESSAGE}`, "InvalidStateError");
    const isNegotiated = Boolean(init.negotiated);
    const isOrdered = init.ordered === undefined || Boolean(init.ordered);
    const protocol = init.protocol === undefined ? "" : String(init.protocol);
    const encoder = new TextEncoder();
    if (encoder.encode(label).length > 65_535)
      throw new TypeError(`${prefix}RTCDataChannel label too long`);
    if (encoder.encode(protocol).length > 65_535)
      throw new TypeError(`${prefix}RTCDataChannel protocol too long`);
    const channelId = isNegotiated ? id : -1;
    if (isNegotiated && channelId === -1)
      throw new TypeError(
        `${prefix}RTCDataChannel must have id set if negotiated is true`,
      );
    if (maxPacketLifeTime >= 0 && maxRetransmits >= 0)
      throw new TypeError(
        `${prefix}RTCDataChannel cannot have both max retransmits and max lifetime`,
      );
    if (channelId >= 65_535)
      throw new TypeError(`${prefix}RTCDataChannel cannot have id > 65534`);
    const target = host()
      .number(slot.id)
      .string(label)
      .flag(isOrdered)
      .number(maxPacketLifeTime)
      .number(maxRetransmits)
      .string(protocol)
      .flag(isNegotiated)
      .number(channelId)
      .number(PRIORITIES.indexOf(priority));
    if (target.call(OP.createChannel) === 0)
      throw new DOMException(
        `${prefix}RTCDataChannel creation failed`,
        "OperationError",
      );
    return readChannel(target.result());
  }

  addTrack(...args: Array<unknown>): RTCRtpSender {
    if (args.length === 0)
      throw missingArguments("RTCPeerConnection", 1, 0, "addTrack");
    const slot = peerSlot(this);
    const prefix = "Failed to execute 'addTrack' on 'RTCPeerConnection': ";
    const [track, ...rest] = args;
    if (!(track instanceof MediaStreamTrack))
      throw new TypeError(
        `${prefix}parameter 1 is not of type 'MediaStreamTrack'.`,
      );
    const streams: Array<string> = [];
    for (const [index, stream] of rest.entries()) {
      if (!(stream instanceof MediaStream))
        throw new TypeError(
          `${prefix}parameter ${index + 2} is not of type 'MediaStream'.`,
        );
      streams.push(stream.id);
    }
    if (slot.signalingState === "closed")
      throw new DOMException(`${prefix}${CLOSED_MESSAGE}`, "InvalidStateError");
    if (slot.rtp.list.some((item) => item.sender.track === track))
      throw new DOMException(
        `${prefix}A sender already exists for the track.`,
        "InvalidAccessError",
      );
    const target = host().number(slot.id).number(hostTrack(track));
    target.number(streams.length);
    for (const stream of streams) target.string(stream);
    const transceiver = applyTransceivers(
      slot,
      target.call(OP.addTrack),
      prefix,
    );
    setSenderTrack(transceiver, track);
    return transceiver.sender;
  }

  removeTrack(sender: unknown): void {
    if (arguments.length === 0)
      throw missingArguments("RTCPeerConnection", 1, 0, "removeTrack");
    const slot = peerSlot(this);
    const prefix = "Failed to execute 'removeTrack' on 'RTCPeerConnection': ";
    if (!(sender instanceof RTCRtpSender))
      throw new TypeError(
        `${prefix}parameter 1 is not of type 'RTCRtpSender'.`,
      );
    if (slot.signalingState === "closed")
      throw new DOMException(`${prefix}${CLOSED_MESSAGE}`, "InvalidStateError");
    const transceiver = senderTransceiver(slot.rtp, sender);
    if (transceiver == null)
      throw new DOMException(
        `${prefix}The sender was not created by this peer connection.`,
        "InvalidAccessError",
      );
    if (sender.track == null) return;
    const result = host()
      .number(slot.id)
      .number(transceiverId(transceiver))
      .call(OP.removeTrack);
    applyTransceivers(slot, result, prefix);
    setSenderTrack(transceiver, null);
  }

  addTransceiver(...args: Array<unknown>): RTCRtpTransceiver {
    if (args.length === 0)
      throw missingArguments("RTCPeerConnection", 1, 0, "addTransceiver");
    const slot = peerSlot(this);
    const prefix =
      "Failed to execute 'addTransceiver' on 'RTCPeerConnection': ";
    const [trackOrKind, init] = args;
    const track = trackOrKind instanceof MediaStreamTrack ? trackOrKind : null;
    const kind = track == null ? readKind(trackOrKind, prefix) : track.kind;
    const dict = dictionary(init, "RTCRtpTransceiverInit", prefix);
    const direction =
      dict.direction === undefined
        ? "sendrecv"
        : readDirection(dict.direction, prefix);
    const streams: Array<string> = [];
    const given = (dict.streams ?? []) as Iterable<unknown>;
    for (const stream of given) {
      if (!(stream instanceof MediaStream))
        throw new TypeError(
          `${member("RTCRtpTransceiverInit", "streams", prefix)}Failed to convert value to 'MediaStream'.`,
        );
      streams.push(stream.id);
    }
    if (slot.signalingState === "closed")
      throw new DOMException(`${prefix}${CLOSED_MESSAGE}`, "InvalidStateError");
    const target = host()
      .number(slot.id)
      .number(track == null ? 0 : hostTrack(track))
      .string(kind)
      .string(direction)
      .number(streams.length);
    for (const stream of streams) target.string(stream);
    const transceiver = applyTransceivers(
      slot,
      target.call(OP.addTransceiver),
      prefix,
    );
    setSenderTrack(transceiver, track);
    return transceiver;
  }

  getTransceivers(): Array<RTCRtpTransceiver> {
    return [...peerSlot(this).rtp.list];
  }

  getSenders(): Array<RTCRtpSender> {
    return peerSlot(this).rtp.list.map((item) => item.sender);
  }

  getReceivers(): Array<RTCRtpReceiver> {
    return peerSlot(this).rtp.list.map((item) => item.receiver);
  }

  close(): void {
    const slot = peerSlot(this);
    slot.pendingOffers = 0;
    slot.pendingAnswers = 0;
    if (slot.signalingState === "closed") return;
    host().number(slot.id).call(OP.closePeer);
    closeTransceivers(slot.rtp);
    slot.isClosed = true;
    slot.iceConnectionState = "closed";
    slot.connectionState = "closed";
    slot.signalingState = "closed";
    if (slot.sctp != null) {
      const sctp = sctpSlot(slot.sctp);
      sctp.state = "closed";
      dtlsSlot(sctp.transport).state = "closed";
    }
    peers.delete(slot.id);
  }
}
withEventHandlers(RTCPeerConnection, [
  "negotiationneeded",
  "icecandidate",
  "icecandidateerror",
  "signalingstatechange",
  "iceconnectionstatechange",
  "icegatheringstatechange",
  "connectionstatechange",
  "datachannel",
  "track",
]);
idl(RTCPeerConnection);

async function legacy<T>(
  promise: Promise<T>,
  success: unknown,
  failure: unknown,
): Promise<undefined> {
  let value: T;
  try {
    value = await promise;
  } catch (error) {
    if (typeof failure === "function")
      (failure as (error: unknown) => void)(error);
    return undefined;
  }
  if (typeof success === "function") (success as (value: T) => void)(value);
  return undefined;
}

type RTCSessionDescriptionInit = { type: SdpType; sdp: string };

const descriptionSlots = new WeakMap<
  object,
  { type: SdpType | null; sdp: string }
>();

function descriptionSlot(self: object): { type: SdpType | null; sdp: string } {
  const found = descriptionSlots.get(self);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

export class RTCSessionDescription {
  constructor(init?: unknown) {
    const prefix = "Failed to construct 'RTCSessionDescription': ";
    const dict = dictionary(init, "RTCSessionDescriptionInit", prefix);
    const sdp = dict.sdp === undefined ? "" : String(dict.sdp);
    const type =
      dict.type === undefined
        ? null
        : enumValue(
            dict.type,
            SDP_TYPES,
            "RTCSdpType",
            member("RTCSessionDescriptionInit", "type", prefix),
          );
    descriptionSlots.set(this, { type, sdp });
  }

  get type(): SdpType | null {
    return descriptionSlot(this).type;
  }

  set type(value: unknown) {
    descriptionSlot(this).type =
      value == null
        ? null
        : enumValue(
            value,
            SDP_TYPES,
            "RTCSdpType",
            "Failed to set the 'type' property on 'RTCSessionDescription': ",
          );
  }

  get sdp(): string {
    return descriptionSlot(this).sdp;
  }

  set sdp(value: unknown) {
    descriptionSlot(this).sdp = value == null ? "" : String(value);
  }

  toJSON(): { type: SdpType | null; sdp: string } {
    const slot = descriptionSlot(this);
    return { type: slot.type, sdp: slot.sdp };
  }
}
idl(RTCSessionDescription);

type CandidateFields = {
  candidate: string;
  sdpMid: string | null;
  sdpMLineIndex: number | null;
  usernameFragment: string | null;
  foundation: string | null;
  component: "rtp" | "rtcp" | null;
  priority: number | null;
  address: string | null;
  protocol: "udp" | "tcp" | null;
  port: number | null;
  type: "host" | "srflx" | "prflx" | "relay" | null;
  tcpType: "active" | "passive" | "so" | null;
  relatedAddress: string | null;
  relatedPort: number | null;
  relayProtocol: "udp" | "tcp" | "tls" | null;
  url: string | null;
};

const candidateSlots = new WeakMap<object, CandidateFields>();

function candidateSlot(self: object): CandidateFields {
  const found = candidateSlots.get(self);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

const UINT32 = 4_294_967_295;

function integer(text: string, min: number, max: number): number | null {
  if (!/^-?\d+$/.test(text)) return null;
  const value = Number(text);
  return value >= min && value <= max ? value : null;
}

function candidateHost(text: string): string {
  if (!text.includes(":") || text.startsWith("[")) return text;
  try {
    return new URL(`http://[${text}]/`).hostname;
  } catch {
    return text;
  }
}

function parseCandidate(fields: CandidateFields): void {
  const newline = fields.candidate.indexOf("\n");
  if (newline !== -1 && newline !== fields.candidate.length - 1) return;
  let line =
    newline === -1 ? fields.candidate : fields.candidate.slice(0, newline);
  if (line.length > 2 && line.startsWith("a=")) line = line.slice(2);
  if (line.endsWith("\r")) line = line.slice(0, -1);
  const colon = line.indexOf(":");
  if (colon === -1 || line.slice(0, colon) !== "candidate") return;
  const parts = line.slice(colon + 1).split(" ");
  if (parts.length < 8 || parts[6] !== "typ") return;
  const [foundation = "", componentText = "", transport = ""] = parts;
  const component = integer(componentText, -2_147_483_648, 2_147_483_647);
  const priority = integer(parts[3] ?? "", 0, UINT32);
  const port = integer(parts[5] ?? "", 0, 65_535);
  const protocol = transport.toLowerCase();
  const isTcp = ["tcp", "ssltcp", "tls"].includes(protocol);
  const type = parts[7] ?? "";
  if (
    component == null ||
    priority == null ||
    port == null ||
    (protocol !== "udp" && !isTcp) ||
    !["host", "srflx", "prflx", "relay"].includes(type)
  )
    return;
  let index = 8;
  let relatedAddress: string | null = null;
  let relatedPort: number | null = null;
  if (parts.length >= index + 2 && parts[index] === "raddr") {
    relatedAddress = candidateHost(parts[index + 1] ?? "");
    relatedPort = 0;
    index += 2;
  }
  if (parts.length >= index + 2 && parts[index] === "rport") {
    const value = integer(parts[index + 1] ?? "", 0, 65_535);
    if (value == null) return;
    relatedAddress ??= "";
    relatedPort = value;
    index += 2;
  }
  let tcpType: string | null = isTcp ? "passive" : null;
  if (parts.length >= index + 2 && parts[index] === "tcptype") {
    tcpType = parts[index + 1] ?? "";
    if (!isTcp || !["active", "passive", "so"].includes(tcpType)) return;
    index += 2;
  }
  for (; index + 1 < parts.length; index += 2) {
    const key = parts[index];
    const value = parts[index + 1] ?? "";
    if (
      (key === "generation" && integer(value, 0, UINT32) == null) ||
      ((key === "network-id" || key === "network-cost") &&
        integer(value, 0, 65_535) == null) ||
      (key === "fingerprint" && value.split(";").length !== 2)
    )
      return;
  }
  fields.foundation = foundation;
  fields.component = component === 1 ? "rtp" : component === 2 ? "rtcp" : null;
  fields.priority = priority;
  fields.address = candidateHost(parts[4] ?? "");
  fields.protocol = protocol === "udp" || protocol === "tcp" ? protocol : null;
  fields.port = port;
  fields.type = type as CandidateFields["type"];
  fields.tcpType = tcpType as CandidateFields["tcpType"];
  fields.relatedAddress = relatedAddress;
  fields.relatedPort = relatedPort;
}

export class RTCIceCandidate {
  constructor(init?: unknown) {
    const prefix = "Failed to construct 'RTCIceCandidate': ";
    const dict = dictionary(init, "RTCIceCandidateInit", prefix);
    const candidate =
      dict.candidate === undefined ? "" : String(dict.candidate);
    const sdpMLineIndex =
      dict.sdpMLineIndex == null ? null : Number(dict.sdpMLineIndex) & 0xff_ff;
    const sdpMid = dict.sdpMid == null ? null : String(dict.sdpMid);
    if (sdpMid == null && sdpMLineIndex == null)
      throw new TypeError(`${prefix}sdpMid and sdpMLineIndex are both null.`);
    const usernameFragment =
      dict.usernameFragment == null ? null : String(dict.usernameFragment);
    const fields: CandidateFields = {
      candidate,
      sdpMid,
      sdpMLineIndex,
      usernameFragment,
      foundation: null,
      component: null,
      priority: null,
      address: null,
      protocol: null,
      port: null,
      type: null,
      tcpType: null,
      relatedAddress: null,
      relatedPort: null,
      relayProtocol: null,
      url: null,
    };
    parseCandidate(fields);
    candidateSlots.set(this, fields);
  }

  get candidate(): string {
    return candidateSlot(this).candidate;
  }

  get sdpMid(): string | null {
    return candidateSlot(this).sdpMid;
  }

  get sdpMLineIndex(): number | null {
    return candidateSlot(this).sdpMLineIndex;
  }

  get foundation(): string | null {
    return candidateSlot(this).foundation;
  }

  get component(): string | null {
    return candidateSlot(this).component;
  }

  get priority(): number | null {
    return candidateSlot(this).priority;
  }

  get address(): string | null {
    return candidateSlot(this).address;
  }

  get protocol(): string | null {
    return candidateSlot(this).protocol;
  }

  get port(): number | null {
    return candidateSlot(this).port;
  }

  get type(): string | null {
    return candidateSlot(this).type;
  }

  get tcpType(): string | null {
    return candidateSlot(this).tcpType;
  }

  get relatedAddress(): string | null {
    return candidateSlot(this).relatedAddress;
  }

  get relatedPort(): number | null {
    return candidateSlot(this).relatedPort;
  }

  get usernameFragment(): string | null {
    return candidateSlot(this).usernameFragment;
  }

  get url(): string | null {
    return candidateSlot(this).url;
  }

  get relayProtocol(): string | null {
    return candidateSlot(this).relayProtocol;
  }

  toJSON(): Dict {
    const slot = candidateSlot(this);
    return {
      candidate: slot.candidate,
      sdpMid: slot.sdpMid ?? "",
      ...(slot.sdpMLineIndex != null && { sdpMLineIndex: slot.sdpMLineIndex }),
      usernameFragment: slot.usernameFragment ?? "",
    };
  }
}
idl(RTCIceCandidate);

const iceEventSlots = new WeakMap<object, RTCIceCandidate | null>();

export class RTCPeerConnectionIceEvent extends Event {
  constructor(type: unknown, init?: unknown) {
    if (arguments.length === 0)
      throw missingArguments("RTCPeerConnectionIceEvent", 1, 0);
    const prefix = "Failed to construct 'RTCPeerConnectionIceEvent': ";
    const dict = dictionary(init, "RTCPeerConnectionIceEventInit", prefix);
    const candidate = dict.candidate ?? null;
    if (candidate != null && !(candidate instanceof RTCIceCandidate))
      throw new TypeError(
        `${member("RTCPeerConnectionIceEventInit", "candidate", prefix)}Failed to convert value to 'RTCIceCandidate'.`,
      );
    super(String(type), dict);
    iceEventSlots.set(this, candidate);
  }

  get candidate(): RTCIceCandidate | null {
    if (!iceEventSlots.has(this)) throw new TypeError("Illegal invocation");
    return iceEventSlots.get(this) ?? null;
  }
}
idl(RTCPeerConnectionIceEvent);

type IceErrorFields = {
  address: string | null;
  port: number | null;
  url: string;
  errorCode: number;
  errorText: string;
};

const iceErrorSlots = new WeakMap<object, IceErrorFields>();

function iceErrorSlot(self: object): IceErrorFields {
  const found = iceErrorSlots.get(self);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

export class RTCPeerConnectionIceErrorEvent extends Event {
  constructor(type: unknown, init: unknown) {
    if (arguments.length < 2)
      throw missingArguments(
        "RTCPeerConnectionIceErrorEvent",
        2,
        arguments.length,
      );
    const prefix = "Failed to construct 'RTCPeerConnectionIceErrorEvent': ";
    const dict = dictionary(init, "RTCPeerConnectionIceErrorEventInit", prefix);
    if (dict.errorCode === undefined)
      throw new TypeError(
        `${member("RTCPeerConnectionIceErrorEventInit", "errorCode", prefix)}Required member is undefined.`,
      );
    super(String(type), dict);
    iceErrorSlots.set(this, {
      address: dict.address == null ? null : String(dict.address),
      port: dict.port == null ? null : Number(dict.port) & 0xff_ff,
      url: dict.url === undefined ? "" : String(dict.url),
      errorCode: Number(dict.errorCode) & 0xff_ff,
      errorText: dict.errorText === undefined ? "" : String(dict.errorText),
    });
  }

  get address(): string | null {
    return iceErrorSlot(this).address;
  }

  get port(): number | null {
    return iceErrorSlot(this).port;
  }

  get url(): string {
    return iceErrorSlot(this).url;
  }

  get errorCode(): number {
    return iceErrorSlot(this).errorCode;
  }

  get errorText(): string {
    return iceErrorSlot(this).errorText;
  }
}
idl(RTCPeerConnectionIceErrorEvent);

type ErrorFields = {
  errorDetail: string;
  sdpLineNumber: number | null;
  sctpCauseCode: number | null;
  receivedAlert: number | null;
  sentAlert: number | null;
  httpRequestStatusCode: number | null;
};

const errorSlots = new WeakMap<object, ErrorFields>();

function errorSlot(self: object): ErrorFields {
  const found = errorSlots.get(self);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

const ERROR_DETAIL_TYPES = [
  "data-channel-failure",
  "dtls-failure",
  "fingerprint-failure",
  "sctp-failure",
  "sdp-syntax-error",
  "hardware-encoder-not-available",
  "hardware-encoder-error",
] as const;

export class RTCError extends DOMException {
  constructor(init: unknown, message: unknown = "") {
    if (arguments.length === 0) throw missingArguments("RTCError", 1, 0);
    const prefix = "Failed to construct 'RTCError': ";
    const dict = dictionary(init, "RTCErrorInit", prefix);
    if (dict.errorDetail === undefined)
      throw new TypeError(
        `${member("RTCErrorInit", "errorDetail", prefix)}Required member is undefined.`,
      );
    const optional = (key: string): number | null =>
      dict[key] == null ? null : Number(dict[key]);
    const errorDetail = enumValue(
      dict.errorDetail,
      ERROR_DETAIL_TYPES,
      "RTCErrorDetailType",
      member("RTCErrorInit", "errorDetail", prefix),
    );
    super(message, "OperationError");
    errorSlots.set(this, {
      errorDetail,
      httpRequestStatusCode: optional("httpRequestStatusCode"),
      receivedAlert: optional("receivedAlert"),
      sctpCauseCode: optional("sctpCauseCode"),
      sdpLineNumber: optional("sdpLineNumber"),
      sentAlert: optional("sentAlert"),
    });
  }

  get errorDetail(): string {
    return errorSlot(this).errorDetail;
  }

  get sdpLineNumber(): number | null {
    return errorSlot(this).sdpLineNumber;
  }

  get sctpCauseCode(): number | null {
    return errorSlot(this).sctpCauseCode;
  }

  get receivedAlert(): number | null {
    return errorSlot(this).receivedAlert;
  }

  get sentAlert(): number | null {
    return errorSlot(this).sentAlert;
  }

  get httpRequestStatusCode(): number | null {
    return errorSlot(this).httpRequestStatusCode;
  }
}
idl(RTCError);

const errorEventSlots = new WeakMap<object, RTCError>();

export class RTCErrorEvent extends Event {
  constructor(type: unknown, init: unknown) {
    if (arguments.length < 2)
      throw missingArguments("RTCErrorEvent", 2, arguments.length);
    const prefix = "Failed to construct 'RTCErrorEvent': ";
    const dict = dictionary(init, "RTCErrorEventInit", prefix);
    if (dict.error === undefined)
      throw new TypeError(
        `${member("RTCErrorEventInit", "error", prefix)}Required member is undefined.`,
      );
    if (!(dict.error instanceof RTCError))
      throw new TypeError(
        `${member("RTCErrorEventInit", "error", prefix)}Failed to convert value to 'RTCError'.`,
      );
    super(String(type), dict);
    errorEventSlots.set(this, dict.error);
  }

  get error(): RTCError {
    const found = errorEventSlots.get(this);
    if (found == null) throw new TypeError("Illegal invocation");
    return found;
  }
}
idl(RTCErrorEvent);

const channelEventSlots = new WeakMap<object, RTCDataChannel>();

export class RTCDataChannelEvent extends Event {
  constructor(type: unknown, init: unknown) {
    if (arguments.length < 2)
      throw missingArguments("RTCDataChannelEvent", 2, arguments.length);
    const prefix = "Failed to construct 'RTCDataChannelEvent': ";
    const dict = dictionary(init, "RTCDataChannelEventInit", prefix);
    if (dict.channel === undefined)
      throw new TypeError(
        `${member("RTCDataChannelEventInit", "channel", prefix)}Required member is undefined.`,
      );
    if (!(dict.channel instanceof RTCDataChannel))
      throw new TypeError(
        `${member("RTCDataChannelEventInit", "channel", prefix)}Failed to convert value to 'RTCDataChannel'.`,
      );
    super(String(type), dict);
    channelEventSlots.set(this, dict.channel);
  }

  get channel(): RTCDataChannel {
    const found = channelEventSlots.get(this);
    if (found == null) throw new TypeError("Illegal invocation");
    return found;
  }
}
idl(RTCDataChannelEvent);

type ChannelSlot = {
  id: number;
  label: string;
  protocol: string;
  channelId: number | null;
  ordered: boolean;
  maxPacketLifeTime: number | null;
  maxRetransmits: number | null;
  negotiated: boolean;
  priority: number;
  readyState: ChannelState;
  bufferedAmount: number;
  bufferedAmountLowThreshold: number;
  binaryType: (typeof BINARY_TYPES)[number];
  maxMessageSize: number;
  isClosedByOwner: boolean;
};

const channelSlots = new WeakMap<object, ChannelSlot>();

function channelSlot(self: object): ChannelSlot {
  const found = channelSlots.get(self);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

function readChannel(reader: Reader): RTCDataChannel {
  const id = reader.number();
  const label = reader.string();
  const protocol = reader.string();
  const channelId = reader.number();
  const isOrdered = reader.flag();
  const maxPacketLifeTime = reader.number();
  const maxRetransmits = reader.number();
  const isNegotiated = reader.flag();
  const priority = reader.number();
  const readyState = reader.string() as ChannelState;
  const channel = new RTCDataChannel(TOKEN, {
    id,
    label,
    protocol,
    channelId: channelId < 0 ? null : channelId,
    ordered: isOrdered,
    maxPacketLifeTime: maxPacketLifeTime < 0 ? null : maxPacketLifeTime,
    maxRetransmits: maxRetransmits < 0 ? null : maxRetransmits,
    negotiated: isNegotiated,
    priority,
    readyState: readyState === "closed" ? "closed" : "connecting",
    bufferedAmount: 0,
    bufferedAmountLowThreshold: 0,
    binaryType: "arraybuffer",
    maxMessageSize: Infinity,
    isClosedByOwner: false,
  });
  channels.set(id, channel);
  registry.register(channel, id);
  return channel;
}

function detailName(detail: number): string {
  const name = ERROR_DETAILS[detail];
  return name == null || name === "" ? "data-channel-failure" : name;
}

function changeChannelState(
  channel: RTCDataChannel,
  slot: ChannelSlot,
  state: ChannelState,
  error: NativeError | null,
): void {
  if (slot.readyState === "closed") return;
  if (state !== "closed" && slot.readyState === "closing") return;
  if (state === slot.readyState) return;
  slot.readyState = state;
  switch (state) {
    case "open": {
      fire(channel, new Event("open"));
      break;
    }
    case "closing": {
      if (!slot.isClosedByOwner) fire(channel, new Event("closing"));

      break;
    }
    case "closed": {
      channels.delete(slot.id);
      if (error != null && error.type !== 0) {
        const found = new RTCError(
          {
            errorDetail: detailName(error.detail),
            ...(error.sctpCause >= 0 && { sctpCauseCode: error.sctpCause }),
          },
          error.message,
        );
        fire(channel, new RTCErrorEvent("error", { error: found }));
      }
      fire(channel, new Event("close"));

      break;
    }
    // No default
  }
}

function channelEvent(
  channel: RTCDataChannel,
  kind: number,
  reader: Reader,
): void {
  const slot = channelSlot(channel);
  switch (kind) {
    case EVENT.channelState: {
      const state = reader.string() as ChannelState;
      const channelId = reader.number();
      if (channelId >= 0) slot.channelId = channelId;
      const error = readError(reader);
      changeChannelState(channel, slot, state, error);
      return;
    }
    case EVENT.channelMaxMessage: {
      slot.maxMessageSize = reader.number();
      return;
    }
    case EVENT.channelBuffered: {
      const previous = slot.bufferedAmount;
      slot.bufferedAmount = Math.max(0, previous - reader.number());
      if (
        previous > slot.bufferedAmountLowThreshold &&
        slot.bufferedAmount <= slot.bufferedAmountLowThreshold
      )
        fire(channel, new Event("bufferedamountlow"));
      return;
    }
    case EVENT.channelMessage: {
      const isBinary = reader.flag();
      const bytes = reader.bytes();
      let data: unknown;
      if (isBinary)
        data = slot.binaryType === "blob" ? new Blob([bytes]) : bytes.buffer;
      else {
        try {
          data = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        } catch {
          return;
        }
      }
      fire(channel, new MessageEvent("message", { data }));
      return;
    }
    case EVENT.channelSendFailed: {
      if (slot.readyState !== "open") return;
      const found = new RTCError(
        { errorDetail: "data-channel-failure" },
        "Failed to send data",
      );
      fire(channel, new RTCErrorEvent("error", { error: found }));
    }
  }
}

export class RTCDataChannel extends EventTarget {
  constructor(token?: symbol, slot?: ChannelSlot) {
    if (token !== TOKEN || slot == null)
      throw new TypeError("Illegal constructor");
    super();
    channelSlots.set(this, slot);
  }

  get label(): string {
    return channelSlot(this).label;
  }

  get ordered(): boolean {
    return channelSlot(this).ordered;
  }

  get maxPacketLifeTime(): number | null {
    return channelSlot(this).maxPacketLifeTime;
  }

  get maxRetransmits(): number | null {
    return channelSlot(this).maxRetransmits;
  }

  get protocol(): string {
    return channelSlot(this).protocol;
  }

  get negotiated(): boolean {
    return channelSlot(this).negotiated;
  }

  get id(): number | null {
    const slot = channelSlot(this);
    if (slot.channelId != null || slot.readyState === "closed")
      return slot.channelId;
    const target = host();
    if (target.number(slot.id).call(OP.channelInfo) === 0) return null;
    const reader = target.result();
    reader.number();
    reader.string();
    reader.string();
    const found = reader.number();
    if (found >= 0) slot.channelId = found;
    return slot.channelId;
  }

  get reliable(): boolean {
    const slot = channelSlot(this);
    return slot.maxPacketLifeTime == null && slot.maxRetransmits == null;
  }

  get readyState(): ChannelState {
    return channelSlot(this).readyState;
  }

  get bufferedAmount(): number {
    return channelSlot(this).bufferedAmount;
  }

  get bufferedAmountLowThreshold(): number {
    return channelSlot(this).bufferedAmountLowThreshold;
  }

  set bufferedAmountLowThreshold(value: unknown) {
    channelSlot(this).bufferedAmountLowThreshold = Number(value) >>> 0;
  }

  get binaryType(): string {
    return channelSlot(this).binaryType;
  }

  set binaryType(value: unknown) {
    const slot = channelSlot(this);
    const text = String(value);
    if (BINARY_TYPES.includes(text as ChannelSlot["binaryType"]))
      slot.binaryType = text as ChannelSlot["binaryType"];
  }

  send(...args: Array<unknown>): void {
    if (args.length === 0)
      throw missingArguments("RTCDataChannel", 1, 0, "send");
    const slot = channelSlot(this);
    const prefix = "Failed to execute 'send' on 'RTCDataChannel': ";
    const [data] = args;
    let bytes: Uint8Array;
    let isBinary = true;
    if (data instanceof ArrayBuffer) bytes = new Uint8Array(data);
    else if (ArrayBuffer.isView(data)) bytes = bytesOfView(data);
    else if (data instanceof Blob) bytes = blobBytes(data);
    else {
      bytes = new TextEncoder().encode(String(data));
      isBinary = false;
    }
    if (slot.readyState !== "open")
      throw new DOMException(
        `${prefix}RTCDataChannel.readyState is not 'open'`,
        "InvalidStateError",
      );
    if (bytes.byteLength > slot.maxMessageSize)
      throw new TypeError(
        `${prefix}Trying to send message larger than max-message-size`,
      );
    if (slot.bufferedAmount + bytes.byteLength > MAX_SEND_QUEUE)
      throw new DOMException(
        `${prefix}RTCDataChannel send queue is full`,
        "OperationError",
      );
    slot.bufferedAmount += bytes.byteLength;
    host().number(slot.id).flag(isBinary).call(OP.send, bytes);
  }

  close(): void {
    const slot = channelSlot(this);
    if (slot.readyState === "closing" || slot.readyState === "closed") return;
    slot.isClosedByOwner = true;
    changeChannelState(this, slot, "closing", null);
    host().number(slot.id).call(OP.closeChannel);
  }
}
withEventHandlers(RTCDataChannel, [
  "open",
  "bufferedamountlow",
  "error",
  "closing",
  "close",
  "message",
]);
idl(RTCDataChannel);
