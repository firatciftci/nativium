import type { EventTarget } from "#web/events";
import {
  dispatch,
  DOMException,
  Event,
  missingArguments,
  trust,
} from "#web/events";
import { idl } from "#web/idl";
import {
  addRemoteTrack,
  endRemoteTrack,
  MediaStream,
  MediaStreamTrack,
  remoteStream,
  removeRemoteTrack,
  trackFromHost,
} from "#web/parts/mediastream";
import type { RTCDTMFSender } from "./dtmf.ts";
import type { RTCRtpScriptTransform } from "./encoded.ts";
import type { RTCStatsReport } from "./stats.ts";
import type { RTCDtlsTransport, TransportSet } from "./transport.ts";
import type { Reader, Wire } from "./wire.ts";
import { dictionary, enumValue, member, unsignedShort } from "./convert.ts";
import { createDtmf, tonePlayed } from "./dtmf.ts";
import { assignTransform, transformOf } from "./encoded.ts";
import { emptyStats } from "./stats.ts";
import { readDtls } from "./transport.ts";
import { OP } from "./wire.ts";

const TOKEN = Symbol("rtp");

const DIRECTIONS = ["sendrecv", "sendonly", "recvonly", "inactive"] as const;

export type Direction = (typeof DIRECTIONS)[number] | "stopped";

export type TransceiverControl = {
  setDirection: (id: number, direction: Direction) => void;
  stop: (id: number) => void;
  replace: (id: number, track: MediaStreamTrack | null) => void;
  output: (id: number, volume: number) => void;
  stats: (id: number, selector: 1 | 2) => Promise<RTCStatsReport>;
  canInsertDtmf: (id: number) => boolean;
  insertDtmf: (
    id: number,
    tone: string,
    duration: number,
    gap: number,
  ) => boolean;
  rtp: (
    id: number,
    op: number,
    fill: (wire: Wire) => Wire,
    prefix: string,
  ) => Reader;
};

type Codec = {
  channels?: number;
  clockRate: number;
  mimeType: string;
  sdpFmtpLine?: string;
};

type HeaderExtension = { direction: Direction; uri: string };

const capabilitySource: {
  read: ((isSender: boolean, kind: string) => Reader) | null;
} = { read: null };

export function connectCapabilities(
  read: (isSender: boolean, kind: string) => Reader,
): void {
  capabilitySource.read = read;
}

function readCodecs(reader: Reader): Array<Codec> {
  const codecs: Array<Codec> = [];
  const count = reader.number();
  for (let index = 0; index < count; index += 1) {
    const mimeType = reader.string();
    const clockRate = reader.number();
    const channels = reader.number();
    const hasFmtp = reader.flag();
    const fmtp = reader.string();
    codecs.push({
      ...(channels >= 0 && { channels }),
      ...(clockRate >= 0 && { clockRate }),
      mimeType,
      ...(hasFmtp && { sdpFmtpLine: fmtp }),
    } as Codec);
  }
  return codecs;
}

function readExtensions(reader: Reader): Array<HeaderExtension> {
  const extensions: Array<HeaderExtension> = [];
  const count = reader.number();
  for (let index = 0; index < count; index += 1) {
    const uri = reader.string();
    extensions.push({ direction: reader.string() as Direction, uri });
  }
  return extensions;
}

type Capabilities = {
  codecs: Array<Codec>;
  headerExtensions: Array<HeaderExtension>;
};

function capabilities(
  isSender: boolean,
  kinds: Array<unknown>,
): Capabilities | null {
  const owner = isSender ? "RTCRtpSender" : "RTCRtpReceiver";
  if (kinds.length === 0)
    throw missingArguments(owner, 1, 0, "getCapabilities");
  const text = String(kinds[0]);
  if (capabilitySource.read == null || (text !== "audio" && text !== "video"))
    return null;
  const reader = capabilitySource.read(isSender, text);
  const codecs = readCodecs(reader);
  const headerExtensions: Array<HeaderExtension> = [];
  const count = reader.number();
  for (let index = 0; index < count; index += 1)
    headerExtensions.push({ direction: "sendrecv", uri: reader.string() });
  return { codecs, headerExtensions };
}

type NativeCodec = {
  kind: string;
  name: string;
  clockRate: number;
  channels: number;
  parameters: Array<[string, string]>;
};

function nativeCodec(
  codec: {
    mimeType: string;
    clockRate: number;
    channels: number;
    fmtp: string | null;
  },
  prefix: string,
): NativeCodec {
  const invalid = (): DOMException =>
    new DOMException(`${prefix}Invalid codec`, "InvalidModificationError");
  const slash = codec.mimeType.indexOf("/");
  if (slash === -1) throw invalid();
  const type = codec.mimeType.slice(0, slash).toLowerCase();
  if (type !== "audio" && type !== "video") throw invalid();
  const parameters: Array<[string, string]> = [];
  if (codec.fmtp != null && !codec.fmtp.includes("="))
    parameters.push(["", codec.fmtp]);
  else if (codec.fmtp != null)
    for (const parameter of codec.fmtp.split(";")) {
      if (parameter === "") continue;
      const equal = parameter.indexOf("=");
      if (equal === -1) throw invalid();
      parameters.push([parameter.slice(0, equal), parameter.slice(equal + 1)]);
    }
  return {
    kind: type,
    name: codec.mimeType.slice(slash + 1),
    clockRate: codec.clockRate,
    channels: codec.channels,
    parameters,
  };
}

function sequenceOf(value: unknown, prefix: string): Array<unknown> {
  if (
    value == null ||
    typeof value !== "object" ||
    typeof (value as Iterable<unknown>)[Symbol.iterator] !== "function"
  )
    throw new TypeError(
      `${prefix}The provided value cannot be converted to a sequence.`,
    );
  return [...(value as Iterable<unknown>)];
}

function required(
  dict: Record<string, unknown>,
  type: string,
  key: string,
  prefix: string,
): unknown {
  const value = dict[key];
  if (value === undefined)
    throw new TypeError(
      `${member(type, key, prefix)}Required member is undefined.`,
    );
  return value;
}

type TransceiverSlot = {
  id: number;
  kind: "audio" | "video";
  mid: string | null;
  direction: Direction;
  current: Direction | null;
  isStopped: boolean;
  isStopping: boolean;
  isReceiving: boolean;
  remoteStreams: Array<MediaStream>;
  sender: RTCRtpSender;
  receiver: RTCRtpReceiver;
  control: TransceiverControl;
};

type SenderSlot = {
  kind: string;
  dtmf: RTCDTMFSender | null;
  track: MediaStreamTrack | null;
  streams: Array<string>;
  transport: RTCDtlsTransport | null;
  transceiver: TransceiverSlot | null;
};

const transceiverSlots = new WeakMap<object, TransceiverSlot>();
const senderSlots = new WeakMap<object, SenderSlot>();
const receiverTracks = new WeakMap<object, MediaStreamTrack>();
const receiverOwners = new WeakMap<object, TransceiverSlot>();
const receiverTransports = new WeakMap<object, RTCDtlsTransport | null>();

function slotOf<T>(map: WeakMap<object, T>, self: object): T {
  const found = map.get(self);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

function fire(target: EventTarget, event: Event): void {
  trust(event);
  dispatch(target, event);
}

export class RTCRtpSender {
  static getCapabilities(...kinds: Array<unknown>): Capabilities | null {
    return capabilities(true, kinds);
  }

  constructor(token?: symbol, kind?: string) {
    if (token !== TOKEN || kind == null)
      throw new TypeError(
        "Failed to construct 'RTCRtpSender': Illegal constructor",
      );
    senderSlots.set(this, {
      kind,
      dtmf: null,
      track: null,
      streams: [],
      transport: null,
      transceiver: null,
    });
  }

  get track(): MediaStreamTrack | null {
    return slotOf(senderSlots, this).track;
  }

  get transport(): RTCDtlsTransport | null {
    return slotOf(senderSlots, this).transport;
  }

  get rtcpTransport(): RTCDtlsTransport | null {
    slotOf(senderSlots, this);
    return null;
  }

  get transform(): RTCRtpScriptTransform | null {
    slotOf(senderSlots, this);
    return transformOf(this);
  }

  set transform(value: unknown) {
    const owner = slotOf(senderSlots, this).transceiver;
    const prefix = "Failed to set the 'transform' property on 'RTCRtpSender': ";
    assignTransform(this, value, prefix, (id) =>
      owner?.control.rtp(
        owner.id,
        OP.attachTransform,
        (wire) => wire.flag(true).number(id),
        prefix,
      ),
    );
  }

  get dtmf(): RTCDTMFSender | null {
    const slot = slotOf(senderSlots, this);
    const owner = slot.transceiver;
    if (owner == null || slot.kind !== "audio") return null;
    slot.dtmf ??= createDtmf({
      canInsert: () => owner.control.canInsertDtmf(owner.id),
      insert: (tone, duration, gap) =>
        owner.control.insertDtmf(owner.id, tone, duration, gap),
    });
    return slot.dtmf;
  }

  async getStats(): Promise<RTCStatsReport> {
    const owner = slotOf(senderSlots, this).transceiver;
    return owner == null ? emptyStats() : owner.control.stats(owner.id, 1);
  }

  async replaceTrack(withTrack: unknown): Promise<undefined> {
    if (arguments.length === 0)
      throw missingArguments("RTCRtpSender", 1, 0, "replaceTrack");
    const slot = slotOf(senderSlots, this);
    const prefix = "Failed to execute 'replaceTrack' on 'RTCRtpSender': ";
    if (withTrack !== null && !(withTrack instanceof MediaStreamTrack))
      throw new TypeError(
        `${prefix}parameter 1 is not of type 'MediaStreamTrack'.`,
      );
    const transceiver = slot.transceiver;
    if (transceiver == null || transceiver.isStopping || transceiver.isStopped)
      throw new DOMException(
        `${prefix}The sender has been stopped.`,
        "InvalidStateError",
      );
    if (withTrack != null && withTrack.kind !== transceiver.kind)
      throw new TypeError(
        `${prefix}The track kind does not match the sender kind.`,
      );
    transceiver.control.replace(transceiver.id, withTrack);
    slot.track = withTrack;
    return undefined;
  }

  setStreams(...streams: Array<unknown>): void {
    const slot = slotOf(senderSlots, this);
    const ids: Array<string> = [];
    for (const stream of streams) {
      if (!(stream instanceof MediaStream))
        throw new TypeError(
          "Failed to execute 'setStreams' on 'RTCRtpSender': Failed to convert value to 'MediaStream'.",
        );
      ids.push(stream.id);
    }
    slot.streams = ids;
  }

  getParameters(): Record<string, unknown> {
    slotOf(senderSlots, this);
    return {
      transactionId: crypto.randomUUID(),
      encodings: [{ active: true }],
      headerExtensions: [],
      rtcp: { cname: "", reducedSize: true },
      codecs: [],
    };
  }

  async setParameters(parameters: unknown): Promise<undefined> {
    slotOf(senderSlots, this);
    dictionary(
      parameters,
      "RTCRtpSendParameters",
      "Failed to execute 'setParameters' on 'RTCRtpSender': ",
    );
    return undefined;
  }
}
idl(RTCRtpSender);

const receiverDelays = new WeakMap<
  object,
  { target: number | null; hint: number | null }
>();

function nullableDouble(value: unknown, prefix: string): number | null {
  if (value == null) return null;
  const number = Number(value);
  if (!Number.isFinite(number))
    throw new TypeError(`${prefix}The provided double value is non-finite.`);
  return number;
}

function setDelay(
  receiver: RTCRtpReceiver,
  change: { target?: number | null; hint?: number | null },
  seconds: number,
): void {
  slotOf(receiverTracks, receiver);
  const delays = receiverDelays.get(receiver) ?? { target: null, hint: null };
  receiverDelays.set(receiver, { ...delays, ...change });
  const owner = receiverOwners.get(receiver);
  owner?.control.rtp(
    owner.id,
    OP.setJitterTarget,
    (wire) => wire.number(seconds),
    "",
  );
}

export class RTCRtpReceiver {
  static getCapabilities(...kinds: Array<unknown>): Capabilities | null {
    return capabilities(false, kinds);
  }

  constructor(token?: symbol, track?: MediaStreamTrack) {
    if (token !== TOKEN || track == null)
      throw new TypeError(
        "Failed to construct 'RTCRtpReceiver': Illegal constructor",
      );
    receiverTracks.set(this, track);
  }

  get track(): MediaStreamTrack {
    return slotOf(receiverTracks, this);
  }

  get transport(): RTCDtlsTransport | null {
    slotOf(receiverTracks, this);
    return receiverTransports.get(this) ?? null;
  }

  get rtcpTransport(): RTCDtlsTransport | null {
    slotOf(receiverTracks, this);
    return null;
  }

  get transform(): RTCRtpScriptTransform | null {
    slotOf(receiverTracks, this);
    return transformOf(this);
  }

  set transform(value: unknown) {
    slotOf(receiverTracks, this);
    const owner = receiverOwners.get(this);
    const prefix =
      "Failed to set the 'transform' property on 'RTCRtpReceiver': ";
    assignTransform(this, value, prefix, (id) =>
      owner?.control.rtp(
        owner.id,
        OP.attachTransform,
        (wire) => wire.flag(false).number(id),
        prefix,
      ),
    );
  }

  get jitterBufferTarget(): number | null {
    slotOf(receiverTracks, this);
    return receiverDelays.get(this)?.target ?? null;
  }

  set jitterBufferTarget(value: unknown) {
    const prefix =
      "Failed to set the 'jitterBufferTarget' property on 'RTCRtpReceiver': ";
    const target = nullableDouble(value, prefix);
    if (target != null && (target < 0 || target > 4000))
      throw new RangeError(
        `${prefix}jitterBufferTarget is out of expected range 0 to 4000 ms`,
      );
    setDelay(this, { target }, target == null ? -1 : target / 1000);
  }

  get playoutDelayHint(): number | null {
    slotOf(receiverTracks, this);
    return receiverDelays.get(this)?.hint ?? null;
  }

  set playoutDelayHint(value: unknown) {
    const prefix =
      "Failed to set the 'playoutDelayHint' property on 'RTCRtpReceiver': ";
    const hint = nullableDouble(value, prefix);
    if (hint != null && hint < 0)
      throw new TypeError(`${prefix}playoutDelayHint can't be negative`);
    setDelay(this, { hint }, hint ?? -1);
  }

  async getStats(): Promise<RTCStatsReport> {
    slotOf(receiverTracks, this);
    const owner = receiverOwners.get(this);
    return owner == null ? emptyStats() : owner.control.stats(owner.id, 2);
  }

  getContributingSources(): Array<unknown> {
    slotOf(receiverTracks, this);
    return [];
  }

  getSynchronizationSources(): Array<unknown> {
    slotOf(receiverTracks, this);
    return [];
  }

  getParameters(): Record<string, unknown> {
    slotOf(receiverTracks, this);
    return {
      headerExtensions: [],
      rtcp: { cname: "", reducedSize: true },
      codecs: [],
    };
  }
}
idl(RTCRtpReceiver);

export class RTCRtpTransceiver {
  constructor(token?: symbol) {
    if (token !== TOKEN)
      throw new TypeError(
        "Failed to construct 'RTCRtpTransceiver': Illegal constructor",
      );
  }

  get mid(): string | null {
    return slotOf(transceiverSlots, this).mid;
  }

  get sender(): RTCRtpSender {
    return slotOf(transceiverSlots, this).sender;
  }

  get receiver(): RTCRtpReceiver {
    return slotOf(transceiverSlots, this).receiver;
  }

  get direction(): Direction {
    return slotOf(transceiverSlots, this).direction;
  }

  set direction(value: unknown) {
    if (!DIRECTIONS.includes(String(value) as (typeof DIRECTIONS)[number]))
      return;
    const slot = slotOf(transceiverSlots, this);
    const prefix =
      "Failed to set the 'direction' property on 'RTCRtpTransceiver': ";
    if (slot.isStopping || slot.isStopped)
      throw new DOMException(
        `${prefix}The transceiver is stopped.`,
        "InvalidStateError",
      );
    const direction = String(value) as Direction;
    if (direction === slot.direction) return;
    slot.control.setDirection(slot.id, direction);
    slot.direction = direction;
  }

  get currentDirection(): Direction | null {
    return slotOf(transceiverSlots, this).current;
  }

  get stopped(): boolean {
    return slotOf(transceiverSlots, this).direction === "stopped";
  }

  setCodecPreferences(...args: Array<unknown>): void {
    if (args.length === 0)
      throw missingArguments("RTCRtpTransceiver", 1, 0, "setCodecPreferences");
    const slot = slotOf(transceiverSlots, this);
    const prefix =
      "Failed to execute 'setCodecPreferences' on 'RTCRtpTransceiver': ";
    const codecs = sequenceOf(args[0], prefix).map((item) => {
      const dict = dictionary(item, "RTCRtpCodecCapability", prefix);
      const channels = dict.channels;
      const clockRate =
        Number(required(dict, "RTCRtpCodec", "clockRate", prefix)) >>> 0;
      const mimeType = String(
        required(dict, "RTCRtpCodec", "mimeType", prefix),
      );
      const fmtp = dict.sdpFmtpLine;
      return {
        mimeType,
        clockRate,
        channels: channels === undefined ? -1 : unsignedShort(channels),
        fmtp: fmtp === undefined ? null : String(fmtp),
      };
    });
    const natives = codecs.map((codec) => nativeCodec(codec, prefix));
    slot.control.rtp(
      slot.id,
      OP.setCodecPreferences,
      (wire) => {
        wire.number(natives.length);
        for (const codec of natives) {
          wire
            .string(codec.kind)
            .string(codec.name)
            .number(codec.clockRate)
            .number(codec.channels)
            .number(codec.parameters.length);
          for (const [key, value] of codec.parameters)
            wire.string(key).string(value);
        }
        return wire;
      },
      prefix,
    );
  }

  getHeaderExtensionsToNegotiate(): Array<HeaderExtension> {
    const slot = slotOf(transceiverSlots, this);
    return readExtensions(
      slot.control.rtp(
        slot.id,
        OP.headerExtensions,
        (wire) => wire.flag(false),
        "",
      ),
    );
  }

  getNegotiatedHeaderExtensions(): Array<HeaderExtension> {
    const slot = slotOf(transceiverSlots, this);
    return readExtensions(
      slot.control.rtp(
        slot.id,
        OP.headerExtensions,
        (wire) => wire.flag(true),
        "",
      ),
    );
  }

  setHeaderExtensionsToNegotiate(...args: Array<unknown>): void {
    if (args.length === 0)
      throw missingArguments(
        "RTCRtpTransceiver",
        1,
        0,
        "setHeaderExtensionsToNegotiate",
      );
    const slot = slotOf(transceiverSlots, this);
    const prefix =
      "Failed to execute 'setHeaderExtensionsToNegotiate' on 'RTCRtpTransceiver': ";
    const type = "RTCRtpHeaderExtensionCapability";
    const extensions = sequenceOf(args[0], prefix).map((item) => {
      if (item == null || typeof item !== "object")
        throw new TypeError(
          `${prefix}The provided value is not of type '${type}'.`,
        );
      const dict = item as Record<string, unknown>;
      const direction = enumValue(
        required(dict, type, "direction", prefix),
        [...DIRECTIONS, "stopped"] as const,
        "RTCRtpTransceiverDirection",
        member(type, "direction", prefix),
      );
      return { direction, uri: String(required(dict, type, "uri", prefix)) };
    });
    for (const { uri } of extensions)
      if (uri === "")
        throw new TypeError(`${prefix}The extension URL cannot be empty.`);
    slot.control.rtp(
      slot.id,
      OP.setHeaderExtensions,
      (wire) => {
        wire.number(extensions.length);
        for (const { uri, direction } of extensions)
          wire.string(uri).string(direction);
        return wire;
      },
      prefix,
    );
  }

  stop(): void {
    const slot = slotOf(transceiverSlots, this);
    if (slot.isStopping || slot.isStopped) return;
    slot.control.stop(slot.id);
    slot.isStopping = true;
    slot.direction = "stopped";
    endRemoteTrack(slot.receiver.track);
  }
}
idl(RTCRtpTransceiver);

const trackEventSlots = new WeakMap<
  object,
  {
    receiver: RTCRtpReceiver;
    track: MediaStreamTrack;
    streams: ReadonlyArray<MediaStream>;
    transceiver: RTCRtpTransceiver;
  }
>();

export class RTCTrackEvent extends Event {
  constructor(type: unknown, init: unknown) {
    if (arguments.length < 2)
      throw missingArguments("RTCTrackEvent", 2, arguments.length);
    const prefix = "Failed to construct 'RTCTrackEvent': ";
    const dict = dictionary(init, "RTCTrackEventInit", prefix);
    const required = (key: string): never => {
      throw new TypeError(
        `${member("RTCTrackEventInit", key, prefix)}Required member is undefined.`,
      );
    };
    const receiver = dict.receiver ?? required("receiver");
    if (!(receiver instanceof RTCRtpReceiver))
      throw new TypeError(
        `${member("RTCTrackEventInit", "receiver", prefix)}Failed to convert value to 'RTCRtpReceiver'.`,
      );
    const track = dict.track ?? required("track");
    if (!(track instanceof MediaStreamTrack))
      throw new TypeError(
        `${member("RTCTrackEventInit", "track", prefix)}Failed to convert value to 'MediaStreamTrack'.`,
      );
    const transceiver = dict.transceiver ?? required("transceiver");
    if (!(transceiver instanceof RTCRtpTransceiver))
      throw new TypeError(
        `${member("RTCTrackEventInit", "transceiver", prefix)}Failed to convert value to 'RTCRtpTransceiver'.`,
      );
    const streams: Array<MediaStream> = [];
    const given = (dict.streams ?? []) as Iterable<unknown>;
    for (const stream of given) {
      if (!(stream instanceof MediaStream))
        throw new TypeError(
          `${member("RTCTrackEventInit", "streams", prefix)}Failed to convert value to 'MediaStream'.`,
        );
      streams.push(stream);
    }
    super(String(type), dict);
    trackEventSlots.set(this, {
      receiver,
      track,
      streams: Object.freeze(streams),
      transceiver,
    });
  }

  get receiver(): RTCRtpReceiver {
    return slotOf(trackEventSlots, this).receiver;
  }

  get track(): MediaStreamTrack {
    return slotOf(trackEventSlots, this).track;
  }

  get streams(): ReadonlyArray<MediaStream> {
    return slotOf(trackEventSlots, this).streams;
  }

  get transceiver(): RTCRtpTransceiver {
    return slotOf(trackEventSlots, this).transceiver;
  }
}
idl(RTCTrackEvent);

export type TransceiverSet = {
  list: Array<RTCRtpTransceiver>;
  streams: Map<string, MediaStream>;
  transports: TransportSet;
  control: TransceiverControl;
};

function readStrings(reader: Reader): Array<string> {
  const strings: Array<string> = [];
  const count = reader.number();
  for (let index = 0; index < count; index += 1) strings.push(reader.string());
  return strings;
}

function isReceivingIn(direction: string): boolean {
  return direction === "sendrecv" || direction === "recvonly";
}

export function transceiverOf(
  set: TransceiverSet,
  id: number,
): RTCRtpTransceiver | null {
  return (
    set.list.find((item) => slotOf(transceiverSlots, item).id === id) ?? null
  );
}

export function dtmfToneChanged(
  set: TransceiverSet,
  id: number,
  tone: string,
): void {
  const found = transceiverOf(set, id);
  const dtmf = found == null ? null : slotOf(senderSlots, found.sender).dtmf;
  if (dtmf != null) tonePlayed(dtmf, tone);
}

export function transceiverId(transceiver: RTCRtpTransceiver): number {
  return slotOf(transceiverSlots, transceiver).id;
}

export function senderTransceiver(
  set: TransceiverSet,
  sender: RTCRtpSender,
): RTCRtpTransceiver | null {
  return set.list.find((item) => item.sender === sender) ?? null;
}

export function setSenderTrack(
  transceiver: RTCRtpTransceiver,
  track: MediaStreamTrack | null,
): void {
  slotOf(senderSlots, transceiver.sender).track = track;
}

export function closeTransceivers(set: TransceiverSet): void {
  for (const transceiver of set.list) {
    const slot = slotOf(transceiverSlots, transceiver);
    slot.isStopped = true;
    slot.isStopping = false;
    slot.direction = "stopped";
    slot.current = "stopped";
    endRemoteTrack(slot.receiver.track);
  }
}

function adopt(
  set: TransceiverSet,
  id: number,
  kind: "audio" | "video",
  track: number,
  trackId: string,
): RTCRtpTransceiver {
  const found = transceiverOf(set, id);
  if (found != null) return found;
  const transceiver = new RTCRtpTransceiver(TOKEN);
  const sender = new RTCRtpSender(TOKEN, kind);
  const receiver = new RTCRtpReceiver(
    TOKEN,
    trackFromHost(
      track,
      kind === "audio"
        ? { id: trackId, output: (volume) => set.control.output(id, volume) }
        : { id: trackId },
    ),
  );
  const slot: TransceiverSlot = {
    id,
    kind,
    mid: null,
    direction: "sendrecv",
    current: null,
    isStopped: false,
    isStopping: false,
    isReceiving: false,
    remoteStreams: [],
    sender,
    receiver,
    control: set.control,
  };
  transceiverSlots.set(transceiver, slot);
  slotOf(senderSlots, sender).transceiver = slot;
  receiverOwners.set(receiver, slot);
  set.list.push(transceiver);
  return transceiver;
}

export function syncTransceivers(
  set: TransceiverSet,
  reader: Reader,
  target: EventTarget | null,
): () => void {
  const count = reader.number();
  const changed: Array<[RTCRtpTransceiver, boolean, Array<string>]> = [];
  const present: Array<RTCRtpTransceiver> = [];
  for (let index = 0; index < count; index += 1) {
    const id = reader.number();
    const mid = reader.string();
    const kind = reader.string() === "video" ? "video" : "audio";
    const direction = reader.string() as Direction;
    const current = reader.string();
    const fired = reader.string();
    const isStopped = reader.flag();
    const isStopping = reader.flag();
    const track = reader.number();
    const trackId = reader.string();
    const streams = readStrings(reader);
    reader.number();
    readStrings(reader);
    const senderTransport = readDtls(set.transports, reader);
    const receiverTransport = readDtls(set.transports, reader);
    const transceiver = adopt(set, id, kind, track, trackId);
    present.push(transceiver);
    const slot = slotOf(transceiverSlots, transceiver);
    slotOf(senderSlots, slot.sender).transport = senderTransport;
    receiverTransports.set(slot.receiver, receiverTransport);
    slot.mid = mid === "" ? null : mid;
    slot.direction = direction;
    slot.current = current === "" ? null : (current as Direction);
    slot.isStopped = isStopped;
    slot.isStopping = isStopping;
    const isReceiving = isReceivingIn(fired);
    if (target != null && fired !== "" && isReceiving !== slot.isReceiving)
      changed.push([transceiver, isReceiving, streams]);
  }
  set.list.splice(0, set.list.length, ...present);
  return () => {
    for (const [transceiver, isReceiving, ids] of changed)
      applyReceiving(set, target, transceiver, isReceiving, ids);
  };
}

function applyReceiving(
  set: TransceiverSet,
  target: EventTarget | null,
  transceiver: RTCRtpTransceiver,
  isReceiving: boolean,
  ids: Array<string>,
): void {
  const slot = slotOf(transceiverSlots, transceiver);
  slot.isReceiving = isReceiving;
  const track = slot.receiver.track;
  if (!isReceiving) {
    for (const stream of slot.remoteStreams) removeRemoteTrack(stream, track);
    slot.remoteStreams = [];
    return;
  }
  const streams: Array<MediaStream> = [];
  for (const id of ids) {
    const known = set.streams.get(id);
    const stream = known ?? remoteStream(id);
    set.streams.set(id, stream);
    addRemoteTrack(stream, track, known != null);
    streams.push(stream);
  }
  slot.remoteStreams = streams;
  if (target != null)
    fire(
      target,
      new RTCTrackEvent("track", {
        receiver: slot.receiver,
        track,
        streams,
        transceiver,
      }),
    );
}

export function readKind(value: unknown, prefix: string): "audio" | "video" {
  const text = String(value);
  if (text !== "audio" && text !== "video")
    throw new TypeError(
      `${prefix}The argument provided as parameter 1 is not a valid MediaStreamTrack kind ('audio' or 'video').`,
    );
  return text;
}

export function readDirection(value: unknown, prefix: string): Direction {
  return enumValue(
    value,
    DIRECTIONS,
    "RTCRtpTransceiverDirection",
    member("RTCRtpTransceiverInit", "direction", prefix),
  );
}
