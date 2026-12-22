import type { AddressInfo, Socket } from "node:net";
import type { HttpServer, ViteDevServer } from "vite";
import net from "node:net";
import { httpServerOf } from "./plugins.ts";

const OTHER = new Map([
  ["::1", "127.0.0.1"],
  ["127.0.0.1", "::1"],
]);

function join(left: Socket, right: Socket): void {
  left.pipe(right).pipe(left);
  for (const [from, to] of [
    [left, right],
    [right, left],
  ] as const) {
    from.on("error", () => to.destroy());
    from.on("close", () => to.destroy());
  }
}

export function whenListening(http: HttpServer, run: () => void): void {
  if (http.listening) run();
  else http.once("listening", run);
}

export function mirrorLoopback(server: ViteDevServer): void {
  const http = httpServerOf(server);
  const { host } = server.config.server;
  if (
    http == null ||
    (host !== undefined && host !== false && host !== "localhost")
  )
    return;
  whenListening(http, () => {
    const { address, port } = http.address() as AddressInfo;
    const other = OTHER.get(address);
    if (other == null) return;
    const mirror = net.createServer((socket) => {
      join(socket, net.connect(port, address));
    });
    mirror.on("error", () => mirror.close());
    mirror.on("listening", () => http.once("close", () => mirror.close()));
    mirror.listen(port, other);
  });
}
