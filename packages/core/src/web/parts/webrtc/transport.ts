import {
  dispatch,
  Event,
  EventTarget,
  trust,
  withEventHandlers,
} from "#web/events";
import { idl } from "#web/idl";
import type { RTCIceCandidate } from "./candidate.ts";
import type { Reader } from "./wire.ts";
import { nativeCandidate, RTCPeerConnectionIceEvent } from "./candidate.ts";
import { EVENT } from "./wire.ts";

const TOKEN = Symbol("transport");

type DtlsState = "new" | "connecting" | "connected" | "closed" | "failed";
export type IceState =
  | "new"
  | "checking"
  | "connected"
  | "completed"
  | "disconnected"
  | "failed"
  | "closed";
type GatheringState = "new" | "gathering" | "complete";
type Pair = { local: RTCIceCandidate; remote: RTCIceCandidate };

type IceSlot = {
  seq: number;
  stateSeq: number;
  state: IceState;
  gatheringState: GatheringState;
  candidates: Array<RTCIceCandidate>;
  pair: Pair | null;
  isStopped: boolean;
  changed: () => void;
};

type DtlsSlot = {
  seq: number;
  state: DtlsState;
  certificates: Array<ArrayBuffer>;
  iceTransport: RTCIceTransport;
  isClosedByOwner: boolean;
};

type Pending = { id: number; seq: number; apply: () => void };

export type TransportSet = {
  dtls: Map<number, RTCDtlsTransport>;
  ice: Map<number, RTCIceTransport>;
  pending: Array<Pending>;
  changed: () => void;
};

const iceSlots = new WeakMap<object, IceSlot>();
const dtlsSlots = new WeakMap<object, DtlsSlot>();

function slotOf<T>(map: WeakMap<object, T>, self: object): T {
  const found = map.get(self);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

function fire(target: EventTarget, event: Event): void {
  trust(event);
  dispatch(target, event);
}

export class RTCIceTransport extends EventTarget {
  constructor(token?: symbol) {
    if (token !== TOKEN)
      throw new TypeError(
        "Failed to construct 'RTCIceTransport': Illegal constructor",
      );
    super();
  }

  get role(): null {
    slotOf(iceSlots, this);
    return null;
  }

  get state(): IceState {
    return slotOf(iceSlots, this).state;
  }

  get gatheringState(): GatheringState {
    return slotOf(iceSlots, this).gatheringState;
  }

  getLocalCandidates(): Array<RTCIceCandidate> {
    return [...slotOf(iceSlots, this).candidates];
  }

  getRemoteCandidates(): Array<RTCIceCandidate> {
    slotOf(iceSlots, this);
    return [];
  }

  getSelectedCandidatePair(): Pair | null {
    const pair = slotOf(iceSlots, this).pair;
    return pair == null ? null : { local: pair.local, remote: pair.remote };
  }

  getLocalParameters(): null {
    slotOf(iceSlots, this);
    return null;
  }

  getRemoteParameters(): null {
    slotOf(iceSlots, this);
    return null;
  }
}
withEventHandlers(RTCIceTransport, [
  "statechange",
  "gatheringstatechange",
  "selectedcandidatepairchange",
]);
idl(RTCIceTransport);

export class RTCDtlsTransport extends EventTarget {
  constructor(token?: symbol) {
    if (token !== TOKEN)
      throw new TypeError(
        "Failed to construct 'RTCDtlsTransport': Illegal constructor",
      );
    super();
  }

  get iceTransport(): RTCIceTransport {
    return slotOf(dtlsSlots, this).iceTransport;
  }

  get state(): DtlsState {
    const slot = slotOf(dtlsSlots, this);
    return slot.isClosedByOwner ? "closed" : slot.state;
  }

  getRemoteCertificates(): Array<ArrayBuffer> {
    return [...slotOf(dtlsSlots, this).certificates];
  }
}
withEventHandlers(RTCDtlsTransport, ["statechange", "error"]);
idl(RTCDtlsTransport);

export function transportSet(changed: () => void): TransportSet {
  return { dtls: new Map(), ice: new Map(), pending: [], changed };
}

export function iceStateOf(transport: RTCIceTransport): IceState {
  return slotOf(iceSlots, transport).state;
}

function readCandidate(reader: Reader): RTCIceCandidate {
  const candidate = reader.string();
  const usernameFragment = reader.string();
  return nativeCandidate(candidate, usernameFragment, reader.string());
}

function readPair(reader: Reader): Pair | null {
  if (!reader.flag()) return null;
  const local = readCandidate(reader);
  return { local, remote: readCandidate(reader) };
}

function readIceState(reader: Reader): IceState {
  const state = reader.string() as IceState;
  return state === "failed" ? "disconnected" : state;
}

function readCertificates(reader: Reader): Array<Uint8Array<ArrayBuffer>> {
  const certificates: Array<Uint8Array<ArrayBuffer>> = [];
  const count = reader.number();
  for (let index = 0; index < count; index += 1)
    certificates.push(reader.bytes());
  return certificates;
}

function keepSame(
  known: Array<ArrayBuffer>,
  certificates: Array<Uint8Array<ArrayBuffer>>,
): Array<ArrayBuffer> {
  return certificates.map((bytes, index) => {
    const same = known[index];
    if (same?.byteLength !== bytes.byteLength) return bytes.buffer;
    return new Uint8Array(same).every((byte, at) => byte === bytes[at])
      ? same
      : bytes.buffer;
  });
}

function replay(set: TransportSet, id: number): void {
  const found = set.pending.filter((pending) => pending.id === id);
  set.pending = set.pending.filter((pending) => pending.id !== id);
  for (const pending of found) pending.apply();
}

export function readDtls(
  set: TransportSet,
  reader: Reader,
): RTCDtlsTransport | null {
  const id = reader.number();
  if (id === 0) return null;
  const seq = reader.number();
  const state = reader.string() as DtlsState;
  const certificates = keepSame([], readCertificates(reader));
  const iceId = reader.number();
  const iceState = readIceState(reader);
  const gatheringState = reader.string() as GatheringState;
  const candidates: Array<RTCIceCandidate> = [];
  const count = reader.number();
  for (let index = 0; index < count; index += 1)
    candidates.push(readCandidate(reader));
  const pair = readPair(reader);
  const known = set.dtls.get(id);
  if (known != null) return known;
  let iceTransport = set.ice.get(iceId);
  if (iceTransport == null) {
    iceTransport = new RTCIceTransport(TOKEN);
    iceSlots.set(iceTransport, {
      seq,
      stateSeq: seq,
      state: iceState,
      gatheringState,
      candidates,
      pair,
      isStopped: false,
      changed: set.changed,
    });
    set.ice.set(iceId, iceTransport);
    replay(set, iceId);
  }
  const transport = new RTCDtlsTransport(TOKEN);
  dtlsSlots.set(transport, {
    seq,
    state,
    certificates,
    iceTransport,
    isClosedByOwner: false,
  });
  set.dtls.set(id, transport);
  replay(set, id);
  return transport;
}

function iceChange(
  set: TransportSet,
  id: number,
  seq: number,
  change: (transport: RTCIceTransport, slot: IceSlot) => void,
): () => void {
  return () => {
    const transport = set.ice.get(id);
    if (transport == null) return;
    const slot = slotOf(iceSlots, transport);
    if (seq <= slot.seq || slot.isStopped) return;
    slot.seq = seq;
    change(transport, slot);
  };
}

function iceStateChange(
  set: TransportSet,
  id: number,
  seq: number,
  state: IceState,
): void {
  const transport = set.ice.get(id);
  if (transport == null) return;
  const slot = slotOf(iceSlots, transport);
  if (seq <= slot.stateSeq || slot.isStopped) return;
  slot.stateSeq = seq;
  iceStateChanged(transport, slot, state);
}

function stopIce(slot: IceSlot): void {
  slot.isStopped = true;
  slot.state = "closed";
  slot.pair = null;
}

function iceStateChanged(
  transport: RTCIceTransport,
  slot: IceSlot,
  state: IceState,
): void {
  if (state === slot.state) return;
  slot.state = state;
  slot.changed();
  fire(transport, new Event("statechange"));
  if (state === "closed") stopIce(slot);
}

function gatheringChanged(
  transport: RTCIceTransport,
  slot: IceSlot,
  state: GatheringState,
): void {
  if (state === slot.gatheringState) return;
  if (state === "complete")
    fire(
      transport,
      new RTCPeerConnectionIceEvent("icecandidate", { candidate: null }),
    );
  slot.gatheringState = state;
  fire(transport, new Event("gatheringstatechange"));
}

function dtlsChange(
  set: TransportSet,
  id: number,
  seq: number,
  state: DtlsState,
  reader: Reader,
): () => void {
  const certificates = readCertificates(reader);
  return () => {
    const transport = set.dtls.get(id);
    if (transport == null) return;
    const slot = slotOf(dtlsSlots, transport);
    if (seq <= slot.seq) return;
    slot.seq = seq;
    const isChanged = slot.state !== state;
    slot.state = state;
    slot.certificates = keepSame(slot.certificates, certificates);
    if (isChanged && !slot.isClosedByOwner)
      fire(transport, new Event("statechange"));
  };
}

export function transportStates(set: TransportSet, reader: Reader): void {
  const seq = reader.number();
  const dtlsCount = reader.number();
  for (let index = 0; index < dtlsCount; index += 1) {
    const id = reader.number();
    dtlsChange(set, id, seq, reader.string() as DtlsState, reader)();
  }
  const iceCount = reader.number();
  for (let index = 0; index < iceCount; index += 1) {
    const id = reader.number();
    iceStateChange(set, id, seq, readIceState(reader));
  }
}

export function transportEvent(
  set: TransportSet,
  kind: number,
  reader: Reader,
): void {
  const id = reader.number();
  const seq = reader.number();
  let apply: () => void;
  switch (kind) {
    case EVENT.dtlsState: {
      apply = dtlsChange(set, id, seq, reader.string() as DtlsState, reader);
      break;
    }
    case EVENT.iceState: {
      const state = readIceState(reader);
      apply = () => iceStateChange(set, id, seq, state);
      break;
    }
    case EVENT.iceGathering: {
      const state = reader.string() as GatheringState;
      apply = iceChange(set, id, seq, (transport, slot) =>
        gatheringChanged(transport, slot, state),
      );
      break;
    }
    case EVENT.iceCandidate: {
      const candidate = readCandidate(reader);
      apply = iceChange(set, id, seq, (_, slot) => {
        slot.candidates.push(candidate);
      });
      break;
    }
    case EVENT.icePair: {
      const pair = readPair(reader);
      apply = iceChange(set, id, seq, (transport, slot) => {
        slot.pair = pair;
        fire(transport, new Event("selectedcandidatepairchange"));
      });
      break;
    }
    default: {
      return;
    }
  }
  if (set.dtls.has(id) || set.ice.has(id)) apply();
  else set.pending.push({ id, seq, apply });
}

export function closeTransports(set: TransportSet): void {
  for (const transport of set.dtls.values()) {
    const slot = slotOf(dtlsSlots, transport);
    slot.isClosedByOwner = true;
    stopIce(slotOf(iceSlots, slot.iceTransport));
  }
  set.pending = [];
}
