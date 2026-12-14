import { Event, missingArguments } from "#web/events";
import { idl } from "#web/idl";
import type { Dict } from "./convert.ts";
import { dictionary, member } from "./convert.ts";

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

export function nativeCandidate(
  candidate: string,
  usernameFragment: string,
  url: string,
): RTCIceCandidate {
  const made = new RTCIceCandidate({
    candidate,
    sdpMid: "",
    sdpMLineIndex: 0,
    usernameFragment,
  });
  candidateSlot(made).url = url;
  return made;
}
