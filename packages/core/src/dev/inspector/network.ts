import type { ResourceRecord, ResourceWatcher } from "#web/performance";
import { resources } from "#web/performance";
import type { Emit } from "./dom.ts";

type Tracked = {
  id: string;
  type: string;
  isAnnounced: boolean;
  chunks: Array<Uint8Array>;
  size: number;
  mimeType: string;
};

const TYPES = new Map([
  ["fetch", "Fetch"],
  ["xmlhttprequest", "XHR"],
  ["beacon", "Ping"],
  ["img", "Image"],
  ["image", "Image"],
  ["css", "Stylesheet"],
  ["link", "Stylesheet"],
  ["script", "Script"],
  ["font", "Font"],
]);
const BODY_LIMIT = 10 * 1024 * 1024;
const RETAINED = 200;
const TEXT =
  /^(?:text\/|application\/(?:json|javascript|xml|[\w.+-]+\+(?:json|xml)))|image\/svg\+xml/;

const listeners = new Set<Network>();
const tracked = new WeakMap<ResourceRecord, Tracked>();
const bodies = new Map<string, Tracked>();
const counter = { next: 0 };

function timestamp(): number {
  return performance.now() / 1000;
}

function headerObject(
  headers: Array<[string, string]>,
): Record<string, string> {
  const object = new Map<string, string>();
  for (const [name, value] of headers) {
    const previous = object.get(name);
    object.set(name, previous == null ? value : `${previous}\n${value}`);
  }
  return Object.fromEntries(object);
}

function broadcast(method: string, params: object): void {
  for (const listener of listeners) listener.emit(method, params);
}

function announce(
  record: ResourceRecord,
  entry: Tracked,
  method = "GET",
  headers: Array<[string, string]> = [],
): void {
  if (entry.isAnnounced) return;
  entry.isAnnounced = true;
  broadcast("Network.requestWillBeSent", {
    requestId: entry.id,
    loaderId: "main",
    documentURL: location.href,
    request: {
      url: record.name,
      method,
      headers: headerObject(headers),
      initialPriority: "High",
      referrerPolicy: "strict-origin-when-cross-origin",
    },
    timestamp: timestamp(),
    wallTime: Date.now() / 1000,
    initiator: { type: "other" },
    redirectHasExtraInfo: false,
    type: entry.type,
    frameId: "main",
    hasUserGesture: false,
  });
}

function entryOf(record: ResourceRecord): Tracked {
  const found = tracked.get(record);
  if (found != null) return found;
  const entry: Tracked = {
    id: `nativium.${++counter.next}`,
    type: TYPES.get(record.initiatorType) ?? "Other",
    isAnnounced: false,
    chunks: [],
    size: 0,
    mimeType: "",
  };
  tracked.set(record, entry);
  bodies.set(entry.id, entry);
  for (const id of bodies.keys()) {
    if (bodies.size <= RETAINED) break;
    bodies.delete(id);
  }
  return entry;
}

const watcher: ResourceWatcher = {
  started: (record) => {
    entryOf(record);
  },
  sent: (record, method, _url, headers) => {
    announce(record, entryOf(record), method, headers);
  },
  responded: (record, url, headers) => {
    const entry = entryOf(record);
    announce(record, entry);
    entry.mimeType = record.contentType;
    broadcast("Network.responseReceived", {
      requestId: entry.id,
      loaderId: "main",
      timestamp: timestamp(),
      type: entry.type,
      response: {
        url,
        status: record.status,
        statusText: "",
        headers: headerObject(headers),
        mimeType: record.contentType,
        charset: "",
        connectionReused: false,
        connectionId: 0,
        encodedDataLength: 0,
        securityState: url.startsWith("https:") ? "secure" : "neutral",
      },
      hasExtraInfo: false,
      frameId: "main",
    });
  },
  received: (record, chunk) => {
    const entry = entryOf(record);
    if (entry.size + chunk.byteLength <= BODY_LIMIT)
      entry.chunks.push(Uint8Array.from(new Uint8Array(chunk)));
    entry.size += chunk.byteLength;
    broadcast("Network.dataReceived", {
      requestId: entry.id,
      timestamp: timestamp(),
      dataLength: chunk.byteLength,
      encodedDataLength: chunk.byteLength,
    });
  },
  finished: (record) => {
    const entry = entryOf(record);
    announce(record, entry);
    broadcast("Network.loadingFinished", {
      requestId: entry.id,
      timestamp: timestamp(),
      encodedDataLength: record.size,
    });
  },
  failed: (record, error) => {
    const entry = entryOf(record);
    announce(record, entry);
    broadcast("Network.loadingFailed", {
      requestId: entry.id,
      timestamp: timestamp(),
      type: entry.type,
      errorText: error,
      canceled: false,
    });
  },
};

function responseBody(requestId: unknown): object {
  const entry = typeof requestId === "string" ? bodies.get(requestId) : null;
  if (entry == null) throw new Error("no resource with given identifier found");
  let length = 0;
  for (const chunk of entry.chunks) length += chunk.byteLength;
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of entry.chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  if (TEXT.test(entry.mimeType))
    return { body: new TextDecoder().decode(bytes), base64Encoded: false };
  let binary = "";
  for (const byte of bytes) binary += String.fromCodePoint(byte);
  return { body: btoa(binary), base64Encoded: true };
}

export class Network {
  readonly emit: Emit;

  constructor(emit: Emit) {
    this.emit = emit;
  }

  command(method: string, params: Record<string, unknown>): object | undefined {
    switch (method) {
      case "enable": {
        listeners.add(this);
        resources.watcher = watcher;
        return {};
      }
      case "disable": {
        this.close();
        return {};
      }
      case "getResponseBody": {
        return responseBody(params.requestId);
      }
      default: {
        return undefined;
      }
    }
  }

  close(): void {
    listeners.delete(this);
    if (listeners.size > 0) return;
    resources.watcher = null;
    bodies.clear();
  }
}
