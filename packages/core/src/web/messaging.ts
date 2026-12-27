import type { Host } from "#host";
import { watchPermissions } from "#native/permissions";
import type { Sharing } from "./clone.ts";
import {
  deserialize,
  serializeMessage,
  setPortHooks,
  setSharedHooks,
  transferList,
} from "./clone.ts";
import { policyState, serializedPolicies } from "./csp.ts";
import { workerDevice } from "./device.ts";
import {
  dispatch,
  DOMException,
  ErrorEvent,
  Event,
  EventTarget,
  getHandler,
  MessageEvent,
  registerMessagePort,
  setHandler,
  trust,
  withEventHandlers,
} from "./events.ts";
import { workerTransform } from "./host-types.ts";
import { idl, slotted } from "./idl.ts";
import { isCrossOriginIsolated } from "./isolation.ts";
import { canRunWorker, canStartWorker } from "./load.ts";
import { notificationPermission } from "./notifications.ts";
import { permissionAnswer } from "./permissions.ts";
import { whenActivated } from "./prerender.ts";
import { RUNTIME_PATH } from "./runtime-path.ts";
import Sockets from "./sockets.native.ts";
import { trustedString } from "./trusted-types.ts";
import Uploads from "./uploads.native.ts";
import { currentIdentity, deviceMemory } from "./user-agent.ts";
import { WORKLET } from "./worklet-option.ts";

export const SERVICE_WORKER = Symbol("service-worker");
export const SHARED_WORKER = Symbol("shared-worker");

type Receiver = (
  kind: number,
  data: ArrayBuffer | null,
  ports: Array<number>,
) => void;
type Proxied = { worker: Worker; local: number };
type WorkerOptions = {
  type?: string;
  name?: string;
  credentials?: string;
  [SERVICE_WORKER]?: {
    scope: string;
    id: number;
    client: unknown;
    worker: unknown;
    permission: NotificationPermission;
  };
  [SHARED_WORKER]?: string;
  [WORKLET]?: Record<string, unknown>;
};
type RelayHandler = {
  receive: (worker: Worker, message: Array<unknown>) => void;
  drop: (worker: Worker) => void;
};

export const MESSAGE = 0;
export const ERROR = 1;
export const FAILED = 2;
export const NETWORK = 3;
export const STORAGE = 4;
const DISENTANGLED = 5;
export const LOCKS = 6;
export const SERVICE = 7;
export const CONNECT = 8;
export const TRANSFORM = 9;

type ServiceReceiver = (opened: {
  data: unknown;
  ports: Array<MessagePort>;
}) => void;
const serviceReceivers = new WeakMap<object, ServiceReceiver>();

const TOKEN = Symbol("MessagePort");
const PROXY_BASE = 0x40_00_00_00;
const RELAYED = new Map<string, object>([
  ["sn.sockets", Sockets],
  ["sn.uploads", Uploads],
]);
const receivers = new Map<number, Receiver>();
const portIds = new WeakMap<object, number>();
const proxied = new Map<number, Proxied>();
const started = new Map<number, MessagePort>();
const state: {
  host: Host | null;
  runtime: string | null;
  relayed: Host | null;
  storage: RelayHandler | null;
  locks: RelayHandler | null;
  nextProxy: number;
} = {
  host: null,
  runtime: null,
  relayed: null,
  storage: null,
  locks: null,
  nextProxy: PROXY_BASE,
};

const collected = new FinalizationRegistry<number>((id) => {
  receivers.delete(id);
  state.host?.portClose?.(id);
});

export function joinGroup(
  name: string,
  receive: (value: unknown) => void,
): ((value: unknown) => void) | null {
  const id = state.host?.portJoin?.(name) ?? 0;
  if (id === 0) return null;
  listen(id, (kind, data, ports) => {
    const opened = kind === MESSAGE ? open(data, ports) : null;
    if (opened != null) receive(opened.data);
  });
  return (value) => {
    post(id, MESSAGE, value, "");
  };
}

export function serveStorage(handler: RelayHandler): void {
  state.storage = handler;
}

export function serveLocks(handler: RelayHandler): void {
  state.locks = handler;
}

function host(): Host {
  if (state.host?.portChannel == null)
    throw new DOMException(
      "Messaging needs a native host with ports.",
      "NotSupportedError",
    );
  return state.host;
}

function envelope(
  kind: number,
  value: unknown,
  prefix: string,
  transfer: Array<unknown> = [],
  source: object | null = null,
  sharing?: Sharing,
): { json: string; data: ArrayBuffer | null; ports: Array<number> } {
  const { bytes, ports } = serializeMessage(
    value,
    transfer,
    prefix,
    source,
    sharing,
  );
  return { json: String(kind), data: bytes.buffer, ports };
}

export function post(
  port: number,
  kind: number,
  value: unknown,
  prefix: string,
  transfer: Array<unknown> = [],
  source: object | null = null,
  sharing?: Sharing,
): void {
  const { json, data, ports } = envelope(
    kind,
    value,
    prefix,
    transfer,
    source,
    sharing,
  );
  host().portPost?.(port, json, data, ports);
}

function receive(
  port: number,
  json: string,
  data: ArrayBuffer | null,
  ports: Array<number>,
): void {
  const receiver = receivers.get(port);
  if (receiver == null) {
    for (const id of ports) state.host?.portClose?.(id);
    return;
  }
  receiver(Number(json), data, ports);
}

export function listen(port: number, receiver: Receiver): void {
  receivers.set(port, receiver);
  host().portStart?.(port);
}

function forget(port: MessagePort, id: number): void {
  portIds.delete(port);
  receivers.delete(id);
  started.delete(id);
  collected.unregister(port);
}

function createPort(id: number): MessagePort {
  return new MessagePort(TOKEN, id);
}

export function open(
  data: ArrayBuffer | null,
  ids: Array<number>,
): { data: unknown; ports: Array<MessagePort> } | null {
  const ports = ids.map((id) => createPort(id));
  try {
    return {
      data: deserialize(new Uint8Array(data ?? new ArrayBuffer(0)), ports),
      ports,
    };
  } catch {
    return null;
  }
}

export function deliver(
  target: EventTarget,
  data: ArrayBuffer | null,
  ids: Array<number>,
  source: unknown = null,
): Event {
  const opened = open(data, ids);
  const event =
    opened == null
      ? new MessageEvent("messageerror", { source })
      : new MessageEvent("message", {
          data: opened.data,
          ports: opened.ports,
          source,
        });
  dispatch(target, event);
  return event;
}

export class MessagePort extends EventTarget {
  declare onmessageerror: ((event: MessageEvent) => void) | null;

  constructor(token?: symbol, id?: number) {
    super();
    if (token !== TOKEN || id == null)
      throw new TypeError(
        "Failed to construct 'MessagePort': Illegal constructor",
      );
    portIds.set(this, id);
    registerMessagePort(this);
    const port = new WeakRef(this);
    receivers.set(id, (kind, data, ports) => {
      const target = started.get(id) ?? port.deref();
      if (target == null) {
        for (const transferred of ports) state.host?.portClose?.(transferred);
      } else if (kind === MESSAGE) deliver(target, data, ports);
      else if (kind === DISENTANGLED) started.delete(id);
    });
    collected.register(this, id, this);
  }

  get onmessage(): unknown {
    return getHandler(this, "onmessage");
  }

  set onmessage(handler: unknown) {
    setHandler(this, "onmessage", handler);
    this.start();
  }

  postMessage(message: unknown, options?: unknown): void {
    const prefix = "Failed to execute 'postMessage' on 'MessagePort': ";
    const transfer = transferList(options, prefix);
    const id = portIds.get(this);
    const { json, data, ports } = envelope(
      MESSAGE,
      message,
      prefix,
      transfer,
      this,
    );
    if (id != null) host().portPost?.(id, json, data, ports);
    else for (const port of ports) host().portClose?.(port);
  }

  start(): void {
    const id = portIds.get(this);
    if (id == null) return;
    started.set(id, this);
    host().portStart?.(id);
  }

  close(): void {
    const id = portIds.get(this);
    if (id == null) return;
    forget(this, id);
    host().portClose?.(id);
  }
}
withEventHandlers(MessagePort, ["messageerror"]);
idl(MessagePort);

setPortHooks({
  idOf: (value) =>
    value instanceof MessagePort ? (portIds.get(value) ?? -1) : null,
  detach: (value) => {
    const id = portIds.get(value);
    if (id != null && value instanceof MessagePort) forget(value, id);
  },
  create: (id) => createPort(id),
});

setSharedHooks({
  share: (buffer) => state.host?.shareBuffer?.(buffer) ?? null,
  take: (id) => state.host?.sharedBuffer?.(id) ?? null,
  isDetachable: (buffer) => state.host?.isDetachable?.(buffer) ?? true,
});

const channels = slotted<{ port1: MessagePort; port2: MessagePort }>();

export class MessageChannel {
  constructor() {
    const [first = 0, second = 0] = host().portChannel?.() ?? [];
    channels.slots.set(this, {
      port1: createPort(first),
      port2: createPort(second),
    });
  }

  get port1(): MessagePort {
    return channels.slot(this).port1;
  }

  get port2(): MessagePort {
    return channels.slot(this).port2;
  }
}
idl(MessageChannel);

const broadcasts = slotted<{ id: number | null; name: string }>();

export class BroadcastChannel extends EventTarget {
  declare onmessage: ((event: MessageEvent) => void) | null;
  declare onmessageerror: ((event: MessageEvent) => void) | null;

  constructor(name: unknown) {
    super();
    if (arguments.length === 0)
      throw new TypeError(
        "Failed to construct 'BroadcastChannel': 1 argument required, but only 0 present.",
      );
    const named = String(name);
    const id = host().portJoin?.(`channel ${named}`) ?? 0;
    broadcasts.slots.set(this, { id, name: named });
    listen(id, (kind, data, ports) => {
      if (kind !== MESSAGE) return;
      whenActivated(() => {
        if (broadcasts.slot(this).id != null) deliver(this, data, ports);
      });
    });
  }

  get name(): string {
    return broadcasts.slot(this).name;
  }

  postMessage(message: unknown): void {
    const { id } = broadcasts.slot(this);
    const prefix = "Failed to execute 'postMessage' on 'BroadcastChannel': ";
    if (id == null)
      throw new DOMException(`${prefix}Channel is closed`, "InvalidStateError");
    post(id, MESSAGE, message, prefix, [], null, "unshared");
  }

  close(): void {
    const slot = broadcasts.slot(this);
    if (slot.id == null) return;
    receivers.delete(slot.id);
    host().portClose?.(slot.id);
    slot.id = null;
  }
}
withEventHandlers(BroadcastChannel, ["message", "messageerror"]);
idl(BroadcastChannel);

function isForwarded(id: number, event: Array<unknown>): boolean {
  const target = proxied.get(id);
  if (target == null) return false;
  workerNetwork(target.worker, [event[0], target.local, ...event.slice(1)]);
  return true;
}

export function logError(message: string): void {
  const log: unknown = Reflect.get(console, "error");
  if (typeof log === "function") Reflect.apply(log, console, [message]);
}

function relay(): void {
  const native = host();
  if (state.relayed === native) return;
  state.relayed = native;
  const { responded, received, completed } = native;
  native.responded = (id, ...rest) => {
    if (!isForwarded(id, ["responded", ...rest])) responded?.(id, ...rest);
  };
  native.received = (id, chunk) => {
    if (!isForwarded(id, ["received", chunk])) received?.(id, chunk);
  };
  native.completed = (id, error) => {
    if (isForwarded(id, ["completed", error])) proxied.delete(id);
    else completed?.(id, error);
  };
  if (!Sockets.supported) return;
  for (const event of [
    "opened",
    "received",
    "sent",
    "failed",
    "closed",
  ] as const)
    Sockets.on(event, (detail) => {
      const { id, ...rest } = detail as { id: number };
      const isSent = isForwarded(id, ["spec", "sn.sockets", event, rest]);
      if (isSent && event === "closed") proxied.delete(id);
    });
}

function scriptURL(url: unknown, prefix: string): string {
  try {
    const base = (Reflect.get(globalThis, "location") as Location | undefined)
      ?.href;
    return new URL(String(url), base).href;
  } catch {
    throw new DOMException(
      `${prefix}The URL '${String(url)}' is invalid.`,
      "SyntaxError",
    );
  }
}

function checkOrigin(href: string, prefix: string): void {
  const location = Reflect.get(globalThis, "location") as Location | undefined;
  if (location == null) return;
  const here = new URL(location.href);
  if (canStartWorker(new URL(href), here)) return;
  throw new DOMException(
    `${prefix}Script at '${href}' cannot be accessed from origin '${here.origin}'.`,
    "SecurityError",
  );
}

export function workerScriptURL(
  url: unknown,
  name: string,
  prefix: string,
): string {
  const href = scriptURL(
    trustedString(
      "TrustedScriptURL",
      url,
      String(url),
      `${name} constructor`,
      prefix,
    ),
    prefix,
  );
  checkOrigin(href, prefix);
  return href;
}

export function setRuntimeURL(url: string): void {
  state.runtime = url;
}

function runtimeURL(): string {
  if (state.runtime != null) return state.runtime;
  const location = Reflect.get(globalThis, "location") as Location | undefined;
  for (const base of [state.host?.baseURL, location?.href]) {
    if (base == null || !URL.canParse(RUNTIME_PATH, base)) continue;
    return new URL(RUNTIME_PATH, base).href;
  }
  return RUNTIME_PATH;
}

type WorkerSlot = {
  port: number | null;
  id: number;
  requests: Map<number, number>;
};

const workers = slotted<WorkerSlot>();
const running = new Set<WorkerSlot>();
const sharedClosers = new WeakMap<object, () => void>();
watchPermissions((key) => {
  tellWorkers("permissions", [key, notificationPermission()]);
});

export function tellWorkers(
  kind: "languages" | "network" | "online" | "permissions",
  value: unknown,
): void {
  for (const slot of running)
    if (slot.port != null)
      post(slot.port, NETWORK, ["system", 0, kind, value], "");
}

function proxy(worker: Worker, slot: WorkerSlot, local: number): number {
  const known = slot.requests.get(local);
  if (known != null) return known;
  state.nextProxy += 1;
  slot.requests.set(local, state.nextProxy);
  proxied.set(state.nextProxy, { worker, local });
  return state.nextProxy;
}

async function answerPermission(
  worker: Worker,
  local: unknown,
  descriptor: unknown,
): Promise<void> {
  const answer = await permissionAnswer(descriptor);
  workerNetwork(worker, ["permission", local, ...answer]);
}

function forward(worker: Worker, request: Array<unknown>): void {
  const slot = workers.slot(worker);
  const native = host();
  const [op, local, ...rest] = request;
  switch (op) {
    case "request": {
      const [method, url, headers, body, hasCredentials] = rest;
      native.request?.(
        proxy(worker, slot, Number(local)),
        String(method),
        String(url),
        headers as Array<[string, string]>,
        (body as ArrayBuffer | null) ?? null,
        hasCredentials === true,
        null,
      );
      break;
    }
    case "permission": {
      void answerPermission(worker, local, rest[0]);
      break;
    }
    case "cancel": {
      const id = slot.requests.get(Number(local));
      if (id != null) native.cancelRequest?.(id);
      break;
    }
    case "spec": {
      const [name, member, ...args] = rest;
      const module = RELAYED.get(String(name));
      const body: unknown =
        module == null ? undefined : Reflect.get(module, String(member));
      if (typeof body === "function")
        Reflect.apply(body, module, [
          proxy(worker, slot, Number(local)),
          ...args,
        ]);
      break;
    }
    default:
  }
}

function receiveFromWorker(
  worker: Worker,
  kind: number,
  data: ArrayBuffer | null,
  ports: Array<number>,
): void {
  if (kind === MESSAGE) {
    deliver(worker, data, ports);
    return;
  }
  const opened = open(data, ports);
  if (kind === SERVICE) {
    if (opened != null) serviceReceivers.get(worker)?.(opened);
  } else if (kind === NETWORK && Array.isArray(opened?.data)) {
    forward(worker, opened.data as Array<unknown>);
  } else if (kind === STORAGE && Array.isArray(opened?.data)) {
    state.storage?.receive(worker, opened.data as Array<unknown>);
  } else if (kind === LOCKS && Array.isArray(opened?.data)) {
    state.locks?.receive(worker, opened.data as Array<unknown>);
  } else
    switch (kind) {
      case CONNECT: {
        sharedClosers.get(worker)?.();

        break;
      }
      case FAILED: {
        dispatch(worker, new Event("error", { cancelable: true }));

        break;
      }
      case ERROR: {
        reportWorkerError(
          worker,
          (opened?.data ?? {}) as Record<string, unknown>,
        );

        break;
      }
      // No default
    }
}

function reportWorkerError(
  worker: Worker,
  detail: Record<string, unknown>,
): void {
  const event = new ErrorEvent("error", {
    cancelable: true,
    message: String(detail.message ?? ""),
    filename: String(detail.filename ?? ""),
    lineno: Number(detail.lineno ?? 0),
    colno: Number(detail.colno ?? 0),
  });
  dispatch(worker, event);
  if (!event.defaultPrevented) logError(event.message);
}

export function connectShared(worker: Worker, port: MessagePort): void {
  const { port: id } = workers.slot(worker);
  if (id != null) post(id, CONNECT, null, "", [port]);
}

export function whenSharedCloses(worker: Worker, closed: () => void): void {
  sharedClosers.set(worker, closed);
}

export function workerStorage(worker: Worker, message: Array<unknown>): void {
  const { port } = workers.slot(worker);
  if (port != null) post(port, STORAGE, message, "");
}

export function workerLocks(worker: Worker, message: Array<unknown>): void {
  const { port } = workers.slot(worker);
  if (port != null) post(port, LOCKS, message, "");
}

export function serviceChannel(
  worker: Worker,
  receiver: ServiceReceiver,
): void {
  serviceReceivers.set(worker, receiver);
}

export function postService(
  worker: Worker,
  value: unknown,
  prefix = "",
  transfer: Array<unknown> = [],
): void {
  const { port } = workers.slot(worker);
  if (port != null) post(port, SERVICE, value, prefix, transfer);
}

function postTransform(
  worker: Worker,
  value: unknown,
  prefix: string,
  transfer: Array<unknown>,
): void {
  const { port } = workers.slot(worker);
  const { json, data, ports } = envelope(TRANSFORM, value, prefix, transfer);
  if (port != null) host().portPost?.(port, json, data, ports);
  else for (const transferred of ports) host().portClose?.(transferred);
}

function workerNetwork(worker: Worker, event: Array<unknown>): void {
  const { port } = workers.slot(worker);
  if (port == null) return;
  const transfer = event.filter((item) => item instanceof ArrayBuffer);
  post(port, NETWORK, event, "", transfer);
}

export class Worker extends EventTarget {
  declare onmessage: ((event: MessageEvent) => void) | null;
  declare onerror: ((event: Event) => void) | null;

  constructor(url: unknown, options: WorkerOptions = {}) {
    super();
    const prefix = "Failed to construct 'Worker': ";
    if (arguments.length === 0)
      throw new TypeError(`${prefix}1 argument required, but only 0 present.`);
    const type = options.type ?? "classic";
    if (type !== "classic" && type !== "module")
      throw new TypeError(
        `${prefix}Failed to read the 'type' property from 'WorkerOptions': The provided value '${type}' is not a valid enum value of type WorkerType.`,
      );
    const shared = options[SHARED_WORKER];
    const worklet = options[WORKLET];
    const href =
      worklet == null
        ? (shared ?? workerScriptURL(url, "Worker", prefix))
        : String(url);
    const policies = policyState.current();
    if (
      worklet == null &&
      options[SERVICE_WORKER] == null &&
      !canRunWorker(policies, href)
    ) {
      workers.slots.set(this, { port: null, id: 0, requests: new Map() });
      setTimeout(() => {
        const event = new Event("error", { cancelable: true });
        trust(event);
        dispatch(this, event);
      }, 0);
      return;
    }
    const native = host();
    if (native.workerStart == null)
      throw new DOMException(
        `${prefix}This host cannot start workers.`,
        "NotSupportedError",
      );
    relay();
    const [mine = 0, theirs = 0] = native.portChannel?.() ?? [];
    const slot: WorkerSlot = { port: mine, id: 0, requests: new Map() };
    workers.slots.set(this, slot);
    running.add(slot);
    listen(mine, (kind, data, ports) => {
      receiveFromWorker(this, kind, data, ports);
    });
    const navigator = globalThis.navigator as Navigator | undefined;
    const config = JSON.stringify({
      url: href,
      name: options.name ?? "",
      type,
      port: theirs,
      runtime: runtimeURL(),
      languages: navigator?.languages ?? [],
      onLine: navigator?.onLine ?? true,
      intl: native.intl === true,
      identity: currentIdentity(),
      platform: native.platform ?? "",
      crossOriginIsolated: isCrossOriginIsolated(),
      webrtc:
        typeof Reflect.get(globalThis, "RTCPeerConnection") === "function",
      policies:
        worklet != null || /^(?:blob|data):/u.test(href)
          ? serializedPolicies(policies)
          : policyState.response,
      responsePolicies: policyState.response,
      creator: serializedPolicies(policies),
      self: policies?.self(),
      service: options[SERVICE_WORKER],
      shared: shared != null,
      worklet,
      ...workerDevice((reading) => {
        tellWorkers("network", reading);
      }),
      hardwareConcurrency: native.hardwareConcurrency ?? 1,
      notificationPermission: notificationPermission(),
      deviceMemory: deviceMemory(native.physicalMemory),
    });
    whenActivated(() => {
      if (slot.port != null)
        slot.id = native.workerStart?.(theirs, config) ?? 0;
    });
  }

  postMessage(message: unknown, options?: unknown): void {
    const { port } = workers.slot(this);
    const prefix = "Failed to execute 'postMessage' on 'Worker': ";
    const transfer = transferList(options, prefix);
    const { json, data, ports } = envelope(MESSAGE, message, prefix, transfer);
    if (port != null) host().portPost?.(port, json, data, ports);
    else for (const transferred of ports) host().portClose?.(transferred);
  }

  terminate(): void {
    const slot = workers.slot(this);
    if (slot.port == null) return;
    const native = host();
    native.workerTerminate?.(slot.id);
    state.storage?.drop(this);
    state.locks?.drop(this);
    receivers.delete(slot.port);
    native.portClose?.(slot.port);
    slot.port = null;
    running.delete(slot);
    for (const id of slot.requests.values()) {
      if (!proxied.delete(id)) continue;
      native.cancelRequest?.(id);
      if (Sockets.supported) Sockets.close(id, null, "");
    }
    slot.requests.clear();
  }
}
withEventHandlers(Worker, ["message", "error"]);
idl(Worker);
workerTransform.isWorker = (value) => value instanceof Worker;
workerTransform.post = (worker, value, prefix, transfer) => {
  if (worker instanceof Worker) postTransform(worker, value, prefix, transfer);
};

export function connectMessaging(native: Host): void {
  state.host = native;
  native.portMessage = receive;
}

export const messagingGlobals = {
  MessagePort,
  MessageChannel,
  BroadcastChannel,
  Worker,
};
