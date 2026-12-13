import type { AddressInfo, Socket } from "node:net";
import type { ViteDevServer } from "vite";
import net from "node:net";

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

export function mirrorLoopback(server: ViteDevServer): void {
  const http = server.httpServer;
  const { host } = server.config.server;
  if (
    http == null ||
    (host !== undefined && host !== false && host !== "localhost")
  )
    return;
  http.once("listening", () => {
    const { address, port } = http.address() as AddressInfo;
    const other = OTHER.get(address);
    if (other == null) return;
    const mirror = net.createServer((socket) => {
      join(socket, net.connect(port, address));
    });
    mirror.on("error", () => mirror.close());
    mirror.listen(port, other);
    http.once("close", () => mirror.close());
  });
}
