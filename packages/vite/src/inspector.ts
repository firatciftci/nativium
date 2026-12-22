import type { Device, Message } from "@nativium/core/internal/build";
import type { Buffer } from "node:buffer";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import type { WebSocket } from "ws";
import { INSPECTOR_PATH } from "@nativium/core/internal/build";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import type { Guard } from "./guard.ts";
import { addressOf, DEVTOOLS_ORIGIN, refuse } from "./guard.ts";

export const DISCOVERY_PORT = 9222;
const DISCOVERY_PORTS = 10;

type Target = { device: Device; socket: WebSocket };
type Session = { devtools: WebSocket; device: WebSocket };

export type Targets = {
  list: () => Array<Target>;
  post: (socket: WebSocket, message: Message) => void;
  guard: Guard;
  announce: (text: string) => void;
};

const LISTINGS = new Set(["/json", "/json/list", "/json/version"]);

function title(device: Device): string {
  return `${device.app ?? "Nativium"} on ${device.name}`;
}

export class Inspectors {
  private readonly sessions = new Map<number, Session>();
  private readonly server = new WebSocketServer({ noServer: true });
  private readonly targets: Targets;
  private discovery: Server | null = null;
  private nextSession = 0;

  constructor(targets: Targets) {
    this.targets = targets;
  }

  private open(devtools: WebSocket, device: WebSocket): void {
    const session = ++this.nextSession;
    this.sessions.set(session, { devtools, device });
    devtools.on("message", (data: Buffer) => {
      this.targets.post(device, {
        channel: "inspect",
        session,
        message: data.toString("utf8"),
      });
    });
    devtools.on("close", () => {
      if (!this.sessions.delete(session)) return;
      this.targets.post(device, { channel: "inspect", session });
    });
  }

  describe(host: string, origin: string): Array<Record<string, string>> {
    const shown = this.targets
      .list()
      .filter(({ device }) => device.isPrerendering !== true);
    return shown.map(({ device }) => {
      const socket = this.targets.guard.signed(
        `${host}${INSPECTOR_PATH}/${device.id ?? ""}`,
      );
      return {
        description: `${device.platform} ${device.name}`,
        devtoolsFrontendUrl: `devtools://devtools/bundled/inspector.html?ws=${socket}`,
        id: device.id ?? "",
        title: title(device),
        type: "page",
        url: origin,
        webSocketDebuggerUrl: `ws://${socket}`,
      };
    });
  }

  serve(
    request: IncomingMessage,
    response: ServerResponse,
    origin: string,
    isDiscovery = false,
  ): boolean {
    const pathname = addressOf(request)?.pathname ?? "";
    if (!LISTINGS.has(pathname)) return false;
    const { guard } = this.targets;
    const what = "a request for the DevTools targets";
    const why = isDiscovery
      ? guard.localRefusal(request, what)
      : guard.refusal(request, what);
    if (why != null) {
      response.statusCode = 403;
      response.end(`Refused: ${why}\n`);
      return true;
    }
    const body =
      pathname === "/json/version"
        ? { Browser: "Nativium", "Protocol-Version": "1.3" }
        : this.describe(request.headers.host ?? "localhost", origin);
    response.setHeader("Content-Type", "application/json; charset=UTF-8");
    response.end(JSON.stringify(body));
    return true;
  }

  upgrade(
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    isDiscovery = false,
  ): boolean {
    const pathname = addressOf(request)?.pathname;
    if (pathname?.startsWith(`${INSPECTOR_PATH}/`) !== true) return false;
    const why = this.targets.guard.refusal(
      request,
      "a DevTools connection",
      [DEVTOOLS_ORIGIN],
      isDiscovery,
    );
    if (why != null) {
      refuse(socket, why);
      return true;
    }
    const target = this.targets
      .list()
      .find(({ device }) => pathname === `${INSPECTOR_PATH}/${device.id}`);
    if (target == null) {
      socket.destroy();
      return true;
    }
    this.server.handleUpgrade(request, socket, head, (devtools) => {
      this.open(devtools, target.socket);
    });
    return true;
  }

  receive(message: Extract<Message, { channel: "inspect" }>): void {
    const session = this.sessions.get(message.session);
    if (session == null) return;
    if (message.message == null) {
      this.sessions.delete(message.session);
      session.devtools.close();
      return;
    }
    session.devtools.send(message.message);
  }

  disconnect(device: WebSocket): void {
    for (const [id, session] of this.sessions) {
      if (session.device !== device) continue;
      this.sessions.delete(id);
      session.devtools.close();
    }
  }

  listen(origin: () => string, first = DISCOVERY_PORT, taken = 0): void {
    if (this.discovery != null) return;
    const port = first + taken;
    const discovery = createServer((request, response) => {
      if (this.serve(request, response, origin(), true)) {
        return;
      }

      response.statusCode = 404;
      response.end();
    });
    discovery.on("upgrade", (request, socket: Duplex, head: Buffer) => {
      if (!this.upgrade(request, socket, head, true)) socket.destroy();
    });
    discovery.on("error", (error: NodeJS.ErrnoException) => {
      if (this.discovery !== discovery) return;
      this.discovery = null;
      if (error.code === "EADDRINUSE" && taken + 1 < DISCOVERY_PORTS)
        this.listen(origin, first, taken + 1);
    });
    discovery.on("listening", () => {
      if (taken > 0)
        this.targets.announce(
          `port ${first} is in use, so Chrome DevTools finds this server's devices at localhost:${port}; to add that address, click Configure in chrome://inspect`,
        );
    });
    discovery.listen(port, "127.0.0.1");
    discovery.unref();
    this.discovery = discovery;
  }

  close(): void {
    for (const session of this.sessions.values()) session.devtools.close();
    this.sessions.clear();
    this.discovery?.close();
    this.discovery = null;
    this.server.close();
  }
}
