import type {
  DevEvent,
  Device,
  Log,
  Message,
} from "@nativium/core/internal/build";
import type { Buffer } from "node:buffer";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import type {
  HotChannel,
  HotChannelClient,
  HotChannelListener,
  HotPayload,
  HttpServer,
  Logger,
} from "vite";
import type { WebSocket } from "ws";
import {
  APP_NOT_STARTED,
  DEV_AUTH_SCHEME,
  HUB_PATH,
  projectToken,
} from "@nativium/core/internal/build";
import { createHash } from "node:crypto";
import path from "node:path";
import { WebSocketServer } from "ws";
import type { AllowedHosts } from "./guard.ts";
import type { Mapped } from "./stack.ts";
import { WARM } from "./dev-prefetch.ts";
import { addressOf, Guard, isLoopback, peerOf, refuse } from "./guard.ts";
import { Inspectors } from "./inspector.ts";

type Listener = (data: unknown, client: HotChannelClient) => void;
type Invoke = { name?: unknown; id?: unknown; data?: unknown };
type Fetched = {
  result?: { code?: unknown; id?: unknown; invalidate?: boolean };
};

const DEVICE_WAIT = 20_000;
const VERSION = /([?&]v=)[\da-f]+\b/g;
const IMPORT_CALL = /(__vite_ssr_(?:dynamic_)?import__\()"([^"]+)"/g;

export type Keyed = {
  key: string;
  code: string;
  urls: Record<string, string> | null;
};

export type Folders = { root: string; cacheDir: string };

const servedFolder = (folder: string): string =>
  path.posix.join("/@fs", folder);

function canonicalURL(url: string, { root, cacheDir }: Folders): string {
  const unversioned = url.replaceAll(VERSION, "$1");
  const absolute =
    unversioned.startsWith("/") && !unversioned.startsWith("/@")
      ? `${servedFolder(root)}${unversioned}`
      : unversioned;
  const cache = servedFolder(cacheDir);
  return absolute.startsWith(`${cache}/`)
    ? `/@nativium-cache${absolute.slice(cache.length)}`
    : absolute;
}

export function keyed(id: string, code: string, folders: Folders): Keyed {
  const urls: Record<string, string> = {};
  const canonical = code.replaceAll(
    IMPORT_CALL,
    (_match, call: string, url: string) => {
      const replaced = canonicalURL(url, folders);
      if (replaced !== url) urls[replaced] = url;
      return `${call}${JSON.stringify(replaced)}`;
    },
  );
  const key = createHash("sha256")
    .update(id.replaceAll(VERSION, "$1"))
    .update("\0")
    .update(canonical)
    .digest("base64url");
  return {
    key,
    code: canonical,
    urls: Object.keys(urls).length > 0 ? urls : null,
  };
}

function fetchModule(
  data: unknown,
  prefix: string,
): { key: string; data: unknown } | null {
  const invoke = data as Invoke | null | undefined;
  if (
    invoke?.name !== "fetchModule" ||
    typeof invoke.id !== "string" ||
    !invoke.id.startsWith(prefix)
  )
    return null;
  return { key: invoke.id.slice(prefix.length), data: invoke.data };
}

class Connection {
  private readonly fetches = new Map<
    string,
    { url: string; isCached: boolean }
  >();
  private readonly served = new Map<string, string>();
  private readonly updated = new Set<string>();
  private readonly held: Set<string> | null;
  private readonly keys: Map<string, { code: string; keyed: Keyed }>;
  private readonly folders: Folders;
  readonly requested = new Map<string, string>();
  readonly device: Device;
  readonly client: HotChannelClient;

  constructor(
    device: Device,
    held: Array<string> | undefined,
    keys: Map<string, { code: string; keyed: Keyed }>,
    folders: Folders,
    send: (payload: HotPayload) => void,
  ) {
    this.device = device;
    this.held = held == null ? null : new Set(held);
    this.keys = keys;
    this.folders = folders;
    this.client = { send: (payload) => send(this.answer(payload)) };
  }

  private keyed(id: string, code: string): Keyed {
    const known = this.keys.get(id);
    if (known?.code === code) return known.keyed;
    const result = keyed(id, code, this.folders);
    this.keys.set(id, { code, keyed: result });
    return result;
  }

  private answer(payload: HotPayload): HotPayload {
    if (payload.type !== "custom") return payload;
    const response = fetchModule(payload.data, "response:");
    const fetch = response == null ? null : this.fetches.get(response.key);
    if (response == null || fetch == null) return payload;
    this.fetches.delete(response.key);
    const result = (response.data as Fetched | null | undefined)?.result;
    if (typeof result?.code !== "string") return payload;
    const previous = this.served.get(fetch.url);
    this.served.set(fetch.url, result.code);
    const wasUpdated = this.updated.delete(fetch.url);
    const isSame = previous === result.code && !wasUpdated;
    const known =
      wasUpdated || this.held == null || typeof result.id !== "string"
        ? null
        : this.keyed(result.id, result.code);
    const isHeld = known != null && this.held?.has(known.key) === true;
    if (known != null) this.held?.add(known.key);
    const answer =
      isSame && fetch.isCached
        ? { cache: true }
        : {
            ...result,
            invalidate: !isSame,
            ...(known != null && {
              key: known.key,
              code: isHeld ? undefined : known.code,
              ...(known.urls != null && { urls: known.urls }),
            }),
          };
    return {
      ...payload,
      data: { ...(payload.data as object), data: { result: answer } },
    };
  }

  update(payload: HotPayload): void {
    if (payload.type !== "update") return;
    for (const update of payload.updates) this.updated.add(update.acceptedPath);
  }

  request(data: unknown): unknown {
    const request = fetchModule(data, "send:");
    if (request == null || !Array.isArray(request.data)) return data;
    const [url, importer, options] = request.data as [
      unknown,
      unknown,
      { cached?: unknown },
    ];
    this.fetches.set(request.key, {
      url: String(url),
      isCached: options.cached === true,
    });
    if (typeof url === "string" && url.startsWith("/"))
      this.requested.set(url, String(importer));
    return {
      ...(data as object),
      data: [url, importer, { ...options, cached: false }],
    };
  }
}

type Listeners = Map<string, Set<Listener>>;

export class Hub {
  private readonly connections = new Map<WebSocket, Connection>();
  private readonly controllers = new Set<WebSocket>();
  private readonly subscribers = new Set<WebSocket>();
  private readonly recent = new Map<string, Map<string, string>>();
  private listeners: Listeners | null = null;
  private http: HttpServer | null = null;
  private readonly pending = new Map<
    number,
    { socket: WebSocket; id: number; device: WebSocket; retry: () => boolean }
  >();
  private readonly server = new WebSocketServer({ noServer: true });
  private nextId = 0;
  private nextClient = 0;
  private readonly start: () => Message;
  private readonly logger: () => Logger;
  private readonly detected: () => ReadonlySet<string>;
  private readonly missed = new Set<string>();
  private readonly signIns = new Set<string>();
  private readonly keys = new Map<string, { code: string; keyed: Keyed }>();
  private readonly folders: () => Folders;
  private readonly mapped: (text: string) => Promise<Mapped>;
  private readonly guard: Guard;
  private token: string | null = null;
  private readonly upgrade = (
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ): void => {
    if (
      this.inspectors.upgrade(request, socket, head) ||
      addressOf(request)?.pathname !== HUB_PATH
    )
      return;
    const why = this.guard.refusal(request, "a dev server connection");
    if (why != null) {
      refuse(socket, why);
      return;
    }
    if (this.listeners == null) {
      socket.destroy();
      return;
    }
    this.server.handleUpgrade(request, socket, head, (ws) => {
      this.connect(ws, peerOf(request));
    });
  };

  readonly channel: HotChannel;
  readonly inspectors: Inspectors;

  constructor(
    start: () => Message,
    logger: () => Logger,
    detected: () => ReadonlySet<string>,
    folders: () => Folders,
    mapped: (text: string) => Promise<Mapped> = async (text) => ({ text }),
    allowedHosts: () => AllowedHosts = () => [],
  ) {
    this.start = start;
    this.mapped = mapped;
    this.folders = folders;
    this.logger = logger;
    this.detected = detected;
    this.guard = new Guard(
      () => (this.token ??= projectToken(this.folders().root)),
      allowedHosts,
      logger,
    );
    this.inspectors = new Inspectors({
      list: () =>
        Array.from(this.connections, ([socket, { device }]) => ({
          socket,
          device,
        })),
      post: (socket, message) => {
        this.post(socket, message);
      },
      guard: this.guard,
      announce: (text) => this.logger().warn(text),
    });
    this.channel = this.open();
    void this.channel.listen?.();
  }

  private connect(socket: WebSocket, address: string): void {
    const from = isLoopback(address) ? "" : ` from ${address}`;
    socket.on("message", (data: Buffer) => {
      this.receive(socket, JSON.parse(data.toString("utf8")) as Message, from);
    });
    socket.on("close", () => {
      const connection = this.connections.get(socket);
      this.connections.delete(socket);
      this.controllers.delete(socket);
      this.subscribers.delete(socket);
      if (connection == null) return;
      this.inspectors.disconnect(socket);
      for (const [id, pending] of this.pending) {
        if (pending.device !== socket) continue;
        this.pending.delete(id);
        this.post(pending.socket, {
          channel: "result",
          id: pending.id,
          error: `${connection.device.name} disconnected`,
        });
      }
      this.logger().info(`${connection.device.name} disconnected`);
      this.notify({
        type: "disconnect",
        time: Date.now(),
        device: connection.device,
      });
      this.emit("vite:client:disconnect", undefined, connection.client);
    });
  }

  private greet(
    socket: WebSocket,
    message: Extract<Message, { channel: "hello" }>,
    from: string,
  ): void {
    if (message.role === "controller") {
      this.controllers.add(socket);
      return;
    }
    const device = { ...message.device, id: String(++this.nextClient) };
    const connection = new Connection(
      device,
      message.modules,
      this.keys,
      this.folders(),
      (payload) => {
        this.post(socket, { channel: "vite", payload });
      },
    );
    this.connections.set(socket, connection);
    const previous = this.recent.get(device.platform);
    this.recent.set(device.platform, connection.requested);
    if (previous != null && previous.size > 0)
      this.post(socket, {
        channel: "vite",
        payload: { type: "custom", event: WARM, data: [...previous] },
      });
    const connected = `${message.device.name} connected${from}`;
    if (from === "") this.logger().info(connected);
    else this.logger().warn(connected);
    this.notify({ type: "connect", time: Date.now(), device });
    this.emit("vite:client:connect", undefined, connection.client);
    this.post(socket, this.start());
  }

  private receive(socket: WebSocket, message: Message, from: string): void {
    switch (message.channel) {
      case "start":
      case "overlay": {
        return;
      }
      case "activated": {
        const connection = this.connections.get(socket);
        if (connection != null) delete connection.device.isPrerendering;
        return;
      }
      case "hello": {
        this.greet(socket, message, from);
        return;
      }
      case "vite": {
        const payload = message.payload as {
          type?: unknown;
          event?: unknown;
          data?: unknown;
        };
        if (payload.type !== "custom" || typeof payload.event !== "string")
          return;
        const connection = this.connections.get(socket);
        if (connection != null)
          this.emit(
            payload.event,
            connection.request(payload.data),
            connection.client,
          );
        return;
      }
      case "subscribe": {
        this.subscribers.add(socket);
        return;
      }
      case "event": {
        return;
      }
      case "devices": {
        const devices = Array.from(
          this.connections.values(),
          (connection) => connection.device,
        );
        this.post(socket, { channel: "devices", devices });
        return;
      }
      case "drive": {
        this.drive(socket, message, Date.now() + DEVICE_WAIT);
        return;
      }
      case "result": {
        const pending = this.pending.get(message.id);
        if (pending == null) return;
        this.pending.delete(message.id);
        if (
          "error" in message &&
          message.error === APP_NOT_STARTED &&
          pending.retry()
        )
          return;
        this.post(pending.socket, { ...message, id: pending.id });
        return;
      }
      case "log": {
        this.log(socket, message.log);
        return;
      }
      case "family": {
        this.family(message.name);
        return;
      }
      case "auth": {
        this.signIns.add(new URL(message.callback).pathname);
        return;
      }
      case "inspect": {
        this.inspectors.receive(message);
      }
    }
  }

  private notify(event: DevEvent): void {
    for (const socket of this.subscribers)
      this.post(socket, { channel: "event", event });
  }

  private log(socket: WebSocket, log: Log): void {
    const device = this.connections.get(socket)?.device;
    const name = device?.name ?? "device";
    if (log.level === "error") {
      void this.reportError(socket, name, log);
      return;
    }
    if (device != null)
      this.notify({
        type: "log",
        time: log.time,
        device,
        level: log.level,
        text: log.text,
      });
    const line = `[${name}] ${log.text}`;
    if (log.level === "warn") this.logger().warn(line);
    else this.logger().info(line);
  }

  private async reportError(
    socket: WebSocket,
    name: string,
    log: Log,
  ): Promise<void> {
    let mapped: Mapped = { text: log.text };
    try {
      mapped = await this.mapped(log.text);
    } catch {}
    const { text, frame } = mapped;
    const device = this.connections.get(socket)?.device;
    if (device != null)
      this.notify({
        type: "log",
        time: log.time,
        device,
        level: log.level,
        text,
        ...(frame != null && { frame }),
      });
    this.logger().error(
      [`[${name}] ${text}`, frame].filter((part) => part != null).join("\n"),
    );
    if (log.isUncaught === true)
      this.post(socket, { channel: "overlay", text, frame });
  }

  private family(name: string): void {
    if (this.missed.has(name) || this.detected().has(name)) return;
    this.missed.add(name);
    this.logger().warn(
      `the app uses ${name}, but the build can't see where, so a release build won't link it; add "${name}" to capabilities.include in nativium()`,
    );
  }

  private drive(
    socket: WebSocket,
    message: Extract<Message, { channel: "drive" }>,
    deadline: number,
  ): void {
    const target = this.target(message.target);
    if (typeof target !== "string") {
      const id = ++this.nextId;
      this.pending.set(id, {
        socket,
        id: message.id,
        device: target,
        retry: () => {
          if (Date.now() >= deadline) return false;
          setTimeout(() => {
            this.drive(socket, message, deadline);
          }, 100);
          return true;
        },
      });
      this.post(target, { ...message, id });
      return;
    }
    if (
      !target.startsWith("more than one") &&
      Date.now() < deadline &&
      socket.readyState === socket.OPEN
    ) {
      setTimeout(() => {
        this.drive(socket, message, deadline);
      }, 100);
      return;
    }
    this.post(socket, { channel: "result", id: message.id, error: target });
  }

  private target(name: string | undefined): WebSocket | string {
    const devices = Array.from(this.connections, ([socket, { device }]) => ({
      socket,
      device,
    }));
    const exact = devices.filter(
      ({ device }) => device.id === name && device.isPrerendering !== true,
    );
    const named =
      exact.length > 0
        ? exact
        : devices.filter(
            ({ device }) =>
              device.name === name && device.isPrerendering !== true,
          );
    const windows =
      name == null || named.length > 0
        ? named
        : devices.filter(
            ({ device }) =>
              device.isPrerendering !== true &&
              device.name.startsWith(`${name} `),
          );
    const matching =
      windows.length > 0
        ? windows
        : devices.filter(
            ({ device }) =>
              (name == null || device.platform === name) &&
              device.isPrerendering !== true,
          );
    const [first] = matching;
    if (first != null && matching.length === 1) return first.socket;
    const names = devices.map(
      ({ device }) => `${device.name} (${device.platform})`,
    );
    if (names.length === 0) return "no device is connected";
    return matching.length === 0
      ? `no connected device matches ${name}; connected: ${names.join(", ")}`
      : `more than one device; pick one with --on: ${names.join(", ")}`;
  }

  private emit(event: string, data: unknown, client: HotChannelClient): void {
    const listeners = this.listeners?.get(event) ?? new Set<Listener>();
    for (const listener of listeners) listener(data, client);
  }

  private post(socket: WebSocket, message: Message): void {
    socket.send(JSON.stringify(message));
  }

  bounceSignIn(request: IncomingMessage, response: ServerResponse): boolean {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (request.method !== "GET" || !this.signIns.delete(url.pathname))
      return false;
    const target = `${url.pathname}${url.search}`;
    response.writeHead(302, {
      location: `${DEV_AUTH_SCHEME}://callback?url=${encodeURIComponent(target)}`,
    });
    response.end();
    return true;
  }

  attach(http: HttpServer): void {
    this.http?.off("upgrade", this.upgrade);
    this.http = http;
    http.on("upgrade", this.upgrade);
  }

  open(onListen: () => void = () => {}): HotChannel {
    const listeners: Listeners = new Map();
    return {
      send: (payload: HotPayload) => {
        for (const [socket, connection] of this.connections) {
          connection.update(payload);
          this.post(socket, { channel: "vite", payload });
          if (payload.type === "update" || payload.type === "full-reload")
            this.notify({
              type: "update",
              time: Date.now(),
              device: connection.device,
              kind: payload.type,
              paths:
                payload.type === "update"
                  ? payload.updates.map((update) => update.path)
                  : payload.path == null
                    ? []
                    : [payload.path],
            });
        }
      },
      on: (event: string, listener: HotChannelListener) => {
        const set = listeners.get(event) ?? new Set<Listener>();
        set.add(listener as Listener);
        listeners.set(event, set);
      },
      off: (event: string, listener: unknown) => {
        listeners.get(event)?.delete(listener as Listener);
      },
      listen: () => {
        this.listeners = listeners;
        onListen();
      },
      close: () => {
        if (this.listeners !== listeners) return;
        this.listeners = null;
        const sockets = [...this.connections.keys(), ...this.controllers];
        for (const socket of sockets) socket.terminate();
        this.inspectors.close();
      },
    };
  }
}
