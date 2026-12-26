import { isAllowedURL, policyState } from "./csp.ts";
import {
  CloseEvent,
  DOMException,
  Event,
  EventTarget,
  MessageEvent,
  withEventHandlers,
} from "./events.ts";
import { Blob, blobBytes, bytesOfView, isBufferSource } from "./form-data.ts";
import { idl, slotted } from "./idl.ts";
import { explainLocalFailure, noteLocalURL } from "./local-network.ts";
import { whenActivated } from "./prerender.ts";
import Sockets from "./sockets.native.ts";

const CONNECTING = 0;
const OPEN = 1;
const CLOSING = 2;
const CLOSED = 3;
const TOKEN = /^[!#$%&'*+\-.^`|~\w]+$/;
const encoder = new TextEncoder();
const sockets = new Map<number, SocketSlot>();
const state = { nextId: 1 };

function baseURL(): string | undefined {
  const location = Reflect.get(globalThis, "location") as
    | { href?: string }
    | undefined;
  return location?.href;
}

function parse(input: string): URL {
  let url: URL;
  try {
    url = new URL(input, baseURL());
  } catch {
    throw new DOMException(
      `Failed to construct 'WebSocket': The URL '${input}' is invalid.`,
      "SyntaxError",
    );
  }
  if (url.protocol === "http:") url.protocol = "ws:";
  else if (url.protocol === "https:") url.protocol = "wss:";
  if (url.protocol !== "ws:" && url.protocol !== "wss:")
    throw new DOMException(
      `Failed to construct 'WebSocket': The URL's scheme must be either 'http', 'https', 'ws', or 'wss'. '${url.protocol.slice(0, -1)}' is not allowed.`,
      "SyntaxError",
    );
  if (url.hash !== "" || input.endsWith("#"))
    throw new DOMException(
      `Failed to construct 'WebSocket': The URL contains a fragment identifier ('${url.hash.slice(1)}'). Fragment identifiers are not allowed in WebSocket URLs.`,
      "SyntaxError",
    );
  noteLocalURL(url.href, baseURL());
  return url;
}

function subprotocols(protocols: unknown): Array<string> {
  const list =
    typeof protocols === "string"
      ? [protocols]
      : Array.from(protocols as Iterable<unknown>, String);
  const seen = new Set<string>();
  for (const protocol of list) {
    if (!TOKEN.test(protocol))
      throw new DOMException(
        `Failed to construct 'WebSocket': The subprotocol '${protocol}' is invalid.`,
        "SyntaxError",
      );
    if (seen.has(protocol))
      throw new DOMException(
        `Failed to construct 'WebSocket': The subprotocol '${protocol}' is duplicated.`,
        "SyntaxError",
      );
    seen.add(protocol);
  }
  return [...seen];
}

function payload(data: unknown): { text?: string; bytes?: Uint8Array } {
  if (data instanceof Blob) return { bytes: blobBytes(data) };
  if (isBufferSource(data)) return { bytes: bytesOfView(data) };
  return { text: String(data) };
}

type SocketSlot = {
  socket: WebSocket;
  id: number;
  url: string;
  binaryType: "blob" | "arraybuffer";
  readyState: number;
  bufferedAmount: number;
  protocol: string;
  extensions: string;
};

const slots = slotted<SocketSlot>();

export class WebSocket extends EventTarget {
  declare static readonly CONNECTING: number;
  declare static readonly OPEN: number;
  declare static readonly CLOSING: number;
  declare static readonly CLOSED: number;
  declare readonly CONNECTING: number;
  declare readonly OPEN: number;
  declare readonly CLOSING: number;
  declare readonly CLOSED: number;
  declare onopen: ((event: Event) => void) | null;
  declare onmessage: ((event: MessageEvent) => void) | null;
  declare onerror: ((event: Event) => void) | null;
  declare onclose: ((event: CloseEvent) => void) | null;

  constructor(url: unknown, protocols: unknown = []) {
    super();
    if (arguments.length === 0)
      throw new TypeError(
        "Failed to construct 'WebSocket': 1 argument required, but only 0 present.",
      );
    const parsed = parse(String(url));
    const list = subprotocols(protocols);
    const slot: SocketSlot = {
      socket: this,
      id: state.nextId++,
      url: parsed.href,
      binaryType: "blob",
      readyState: CONNECTING,
      bufferedAmount: 0,
      protocol: "",
      extensions: "",
    };
    slots.slots.set(this, slot);
    if (!isAllowedURL(policyState.current(), "connect-src", slot.url)) {
      slot.readyState = CLOSED;
      setTimeout(() => {
        this.dispatchEvent(new Event("error"));
      }, 0);
      setTimeout(() => {
        this.dispatchEvent(
          new CloseEvent("close", { code: 1006, reason: "", wasClean: false }),
        );
      }, 0);
      return;
    }
    sockets.set(slot.id, slot);
    whenActivated(() => {
      if (slot.readyState === CONNECTING) host()?.open(slot.id, slot.url, list);
    });
  }

  get url(): string {
    return slots.slot(this).url;
  }

  get readyState(): number {
    return slots.slot(this).readyState;
  }

  get bufferedAmount(): number {
    return slots.slot(this).bufferedAmount;
  }

  get extensions(): string {
    return slots.slot(this).extensions;
  }

  get protocol(): string {
    return slots.slot(this).protocol;
  }

  get binaryType(): "blob" | "arraybuffer" {
    return slots.slot(this).binaryType;
  }

  set binaryType(value: string) {
    const slot = slots.slot(this);
    if (value === "blob" || value === "arraybuffer") slot.binaryType = value;
  }

  close(code?: unknown, reason?: unknown): void {
    const slot = slots.slot(this);
    const value =
      code === undefined
        ? null
        : Math.trunc(Math.min(Math.max(Number(code) || 0, 0), 0xff_ff));
    if (value != null && value !== 1000 && (value < 3000 || value > 4999))
      throw new DOMException(
        `Failed to execute 'close' on 'WebSocket': The close code must be either 1000, or between 3000 and 4999. ${value} is neither.`,
        "InvalidAccessError",
      );
    const text = reason === undefined ? "" : String(reason);
    if (encoder.encode(text).byteLength > 123)
      throw new DOMException(
        "Failed to execute 'close' on 'WebSocket': The close reason must not be greater than 123 UTF-8 bytes.",
        "SyntaxError",
      );
    if (slot.readyState === CLOSING || slot.readyState === CLOSED) return;
    slot.readyState = CLOSING;
    host()?.close(slot.id, value, text);
  }

  send(data: unknown): void {
    if (arguments.length === 0)
      throw new TypeError(
        "Failed to execute 'send' on 'WebSocket': 1 argument required, but only 0 present.",
      );
    const slot = slots.slot(this);
    if (slot.readyState === CONNECTING)
      throw new DOMException(
        "Failed to execute 'send' on 'WebSocket': Still in CONNECTING state.",
        "InvalidStateError",
      );
    const { text, bytes } = payload(data);
    slot.bufferedAmount += bytes?.byteLength ?? encoder.encode(text).byteLength;
    if (slot.readyState !== OPEN) return;
    if (text != null) host()?.sendText(slot.id, text);
    else if (bytes != null)
      host()?.sendBytes(slot.id, new Uint8Array(bytes).buffer);
  }
}

withEventHandlers(WebSocket, ["open", "error", "close", "message"]);
idl(WebSocket, { CONNECTING, OPEN, CLOSING, CLOSED });

function listen(module: typeof Sockets): void {
  module.on("opened", ({ id, protocol, extensions }) => {
    const slot = sockets.get(id);
    if (slot?.readyState !== CONNECTING) return;
    slot.readyState = OPEN;
    slot.protocol = protocol;
    slot.extensions = extensions;
    slot.socket.dispatchEvent(new Event("open"));
  });
  module.on("received", ({ id, text, data }) => {
    const slot = sockets.get(id);
    if (slot?.readyState !== OPEN) return;
    const value =
      text ??
      (slot.binaryType === "blob"
        ? new Blob([data ?? new ArrayBuffer(0)])
        : (data ?? new ArrayBuffer(0)));
    slot.socket.dispatchEvent(
      new MessageEvent("message", {
        data: value,
        origin: new URL(slot.url).origin,
      }),
    );
  });
  module.on("sent", ({ id, size }) => {
    const slot = sockets.get(id);
    if (slot == null) return;
    slot.bufferedAmount = Math.max(0, slot.bufferedAmount - size);
  });
  module.on("failed", ({ id }) => {
    const slot = sockets.get(id);
    if (slot == null) return;
    explainLocalFailure(slot.url);
    slot.socket.dispatchEvent(new Event("error"));
  });
  module.on("closed", ({ id, code, reason, wasClean }) => {
    const slot = sockets.get(id);
    if (slot == null) return;
    sockets.delete(id);
    slot.readyState = CLOSED;
    slot.socket.dispatchEvent(
      new CloseEvent("close", { code, reason, wasClean }),
    );
  });
}

const backend = { isListening: false };

function host(): typeof Sockets | null {
  if (!Sockets.supported) return null;
  if (!backend.isListening) listen(Sockets);
  backend.isListening = true;
  return Sockets;
}
