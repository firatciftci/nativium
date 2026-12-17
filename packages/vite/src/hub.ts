import type { Device, Message } from "@nativium/core/internal/build";
import type { Buffer } from "node:buffer";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type {
  HotChannel,
  HotChannelClient,
  HotChannelListener,
  HotPayload,
  Logger,
  ViteDevServer,
} from "vite";
import type { WebSocket } from "ws";
import { HUB_PATH } from "@nativium/core/internal/build";
import { createHash } from "node:crypto";
import { WebSocketServer } from "ws";

type Listener = (data: unknown, client: HotChannelClient) => void;
type Invoke = { name?: unknown; id?: unknown; data?: unknown };
type Fetched = {
  result?: { code?: unknown; id?: unknown; invalidate?: boolean };
};

export function moduleKey(id: string, code: string): string {
  return createHash("sha256")
    .update(id)
    .update("\0")
    .update(code)
    .digest("base64url");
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
  private readonly keys: Map<string, { code: string; key: string }>;
  readonly device: Device;
  readonly client: HotChannelClient;

  constructor(
    device: Device,
    held: Array<string> | undefined,
    keys: Map<string, { code: string; key: string }>,
    send: (payload: HotPayload) => void,
  ) {
    this.device = device;
    this.held = held == null ? null : new Set(held);
    this.keys = keys;
    this.client = { send: (payload) => send(this.answer(payload)) };
  }

  private key(id: string, code: string): string {
    const known = this.keys.get(id);
    if (known?.code === code) return known.key;
    const key = moduleKey(id, code);
    this.keys.set(id, { code, key });
    return key;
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
    const key =
      wasUpdated || this.held == null || typeof result.id !== "string"
        ? null
        : this.key(result.id, result.code);
    const isHeld = key != null && this.held?.has(key) === true;
    if (key != null) this.held?.add(key);
    const answer =
      isSame && fetch.isCached
        ? { cache: true }
        : {
            ...result,
            invalidate: !isSame,
            ...(key != null && { key }),
            ...(isHeld && { code: undefined }),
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
    return {
      ...(data as object),
      data: [url, importer, { ...options, cached: false }],
    };
  }
}

export class Hub {
  private readonly connections = new Map<WebSocket, Connection>();
  private readonly controllers = new Set<WebSocket>();
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly pending = new Map<
    number,
    { socket: WebSocket; id: number; device: WebSocket }
  >();
  private readonly server = new WebSocketServer({ noServer: true });
  private nextId = 0;
  private nextClient = 0;
  private readonly start: () => Message;
  private readonly logger: () => Logger;
  private readonly detected: () => ReadonlySet<string>;
  private readonly missed = new Set<string>();
  private readonly keys = new Map<string, { code: string; key: string }>();
  readonly channel: HotChannel;

  constructor(
    start: () => Message,
    logger: () => Logger,
    detected: () => ReadonlySet<string>,
  ) {
    this.start = start;
    this.logger = logger;
    this.detected = detected;
    this.channel = {
      send: (payload: HotPayload) => {
        for (const [socket, connection] of this.connections) {
          connection.update(payload);
          this.post(socket, { channel: "vite", payload });
        }
      },
      on: (event: string, listener: HotChannelListener) => {
        const set = this.listeners.get(event) ?? new Set<Listener>();
        set.add(listener as Listener);
        this.listeners.set(event, set);
      },
      off: (event: string, listener: unknown) => {
        this.listeners.get(event)?.delete(listener as Listener);
      },
      close: () => {
        const sockets = [...this.connections.keys(), ...this.controllers];
        for (const socket of sockets) socket.close();
        this.server.close();
      },
    };
  }

  private connect(socket: WebSocket): void {
    socket.on("message", (data: Buffer) => {
      this.receive(socket, JSON.parse(data.toString("utf8")) as Message);
    });
    socket.on("close", () => {
      const connection = this.connections.get(socket);
      this.connections.delete(socket);
      this.controllers.delete(socket);
      if (connection == null) return;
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
      this.emit("vite:client:disconnect", undefined, connection.client);
    });
  }

  private greet(
    socket: WebSocket,
    message: Extract<Message, { channel: "hello" }>,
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
      (payload) => {
        this.post(socket, { channel: "vite", payload });
      },
    );
    this.connections.set(socket, connection);
    this.logger().info(`${message.device.name} connected`);
    this.emit("vite:client:connect", undefined, connection.client);
    this.post(socket, this.start());
  }

  private receive(socket: WebSocket, message: Message): void {
    switch (message.channel) {
      case "start": {
        return;
      }
      case "activated": {
        const connection = this.connections.get(socket);
        if (connection != null) delete connection.device.isPrerendering;
        return;
      }
      case "hello": {
        this.greet(socket, message);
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
      case "devices": {
        const devices = Array.from(
          this.connections.values(),
          (connection) => connection.device,
        );
        this.post(socket, { channel: "devices", devices });
        return;
      }
      case "drive": {
        const target = this.target(message.target);
        if (typeof target === "string") {
          this.post(socket, {
            channel: "result",
            id: message.id,
            error: target,
          });
          return;
        }
        const id = ++this.nextId;
        this.pending.set(id, { socket, id: message.id, device: target });
        this.post(target, { ...message, id });
        return;
      }
      case "result": {
        const pending = this.pending.get(message.id);
        if (pending == null) return;
        this.pending.delete(message.id);
        this.post(pending.socket, { ...message, id: pending.id });
        return;
      }
      case "log": {
        const name = this.connections.get(socket)?.device.name ?? "device";
        const line = `[${name}] ${message.log.text}`;
        if (message.log.level === "error") this.logger().error(line);
        else if (message.log.level === "warn") this.logger().warn(line);
        else this.logger().info(line);
        return;
      }
      case "family": {
        this.family(message.name);
      }
    }
  }

  private family(name: string): void {
    if (this.missed.has(name) || this.detected().has(name)) return;
    this.missed.add(name);
    this.logger().warn(
      `the app uses ${name}, but the build can't see where, so a release build won't link it; add "${name}" to capabilities.include in nativium()`,
    );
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
    const matching =
      named.length > 0
        ? named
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
    const listeners = this.listeners.get(event) ?? new Set<Listener>();
    for (const listener of listeners) listener(data, client);
  }

  private post(socket: WebSocket, message: Message): void {
    socket.send(JSON.stringify(message));
  }

  attach(http: NonNullable<ViteDevServer["httpServer"]>): void {
    http.on(
      "upgrade",
      (request: IncomingMessage, socket: Duplex, head: Buffer) => {
        if (
          new URL(request.url ?? "/", "http://localhost").pathname !== HUB_PATH
        )
          return;
        this.server.handleUpgrade(request, socket, head, (ws) => {
          this.connect(ws);
        });
      },
    );
  }
}
