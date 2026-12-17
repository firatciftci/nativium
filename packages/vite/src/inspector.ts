import type { Device, Message } from "@nativium/core/internal/build";
import type { Buffer } from "node:buffer";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import type { WebSocket } from "ws";
import { INSPECTOR_PATH } from "@nativium/core/internal/build";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";

export const DISCOVERY_PORT = 9222;

type Target = { device: Device; socket: WebSocket };
type Session = { devtools: WebSocket; device: WebSocket };

export type Targets = {
  list: () => Array<Target>;
  post: (socket: WebSocket, message: Message) => void;
};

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
      const socket = `${host}${INSPECTOR_PATH}/${device.id ?? ""}`;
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
  ): boolean {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    const host = request.headers.host ?? "localhost";
    let body: unknown;
    if (pathname === "/json" || pathname === "/json/list")
      body = this.describe(host, origin);
    else if (pathname === "/json/version")
      body = { Browser: "Nativium", "Protocol-Version": "1.3" };
    else return false;
    response.setHeader("Content-Type", "application/json; charset=UTF-8");
    response.end(JSON.stringify(body));
    return true;
  }

  upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    if (!pathname.startsWith(`${INSPECTOR_PATH}/`)) return false;
    const id = decodeURIComponent(pathname.slice(INSPECTOR_PATH.length + 1));
    const target = this.targets.list().find(({ device }) => device.id === id);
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

  listen(origin: () => string): void {
    if (this.discovery != null) return;
    const discovery = createServer((request, response) => {
      if (this.serve(request, response, origin())) {
        return;
      }

      response.statusCode = 404;
      response.end();
    });
    discovery.on("upgrade", (request, socket: Duplex, head: Buffer) => {
      if (!this.upgrade(request, socket, head)) socket.destroy();
    });
    discovery.on("error", () => {
      this.discovery = null;
    });
    discovery.listen(DISCOVERY_PORT, "127.0.0.1");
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
