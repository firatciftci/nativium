import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { afterEach, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { Controller } from "#dev/index";

it("ends a drive nothing answers with the op, the device, and the wait, ends pending drives when the server goes away, and ends a drive sent after that at once", async () => {
  const server = createServer();
  const sockets = new WebSocketServer({ server });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  const controller = await Controller.connect(`http://127.0.0.1:${port}/`);
  await expect(controller.drive("eval", ["1"], "sn-ios", 300)).rejects.toThrow(
    "drive eval on sn-ios got no answer in 0.3 s",
  );
  const pending = controller.drive("tree", [], "sn-android");
  for (const socket of sockets.clients) socket.terminate();
  await expect(pending).rejects.toThrow(
    `the dev server at http://127.0.0.1:${port}/ closed the connection before answering`,
  );
  const started = Date.now();
  await expect(controller.drive("tree", [], "sn-android")).rejects.toThrow(
    `the dev server at http://127.0.0.1:${port}/ closed the connection before answering`,
  );
  expect(Date.now() - started).toBeLessThan(1000);
  sockets.close();
  server.close();
});

const open: Array<() => void> = [];

afterEach(() => {
  for (const close of open.splice(0)) close();
});

async function silent(
  hub: "refuses" | "accepts",
): Promise<{ url: string; sockets: WebSocketServer }> {
  const server = createServer();
  const sockets = new WebSocketServer({ noServer: true });
  server.on("upgrade", (request, socket, head) => {
    open.push(() => socket.destroy());
    if (hub === "accepts")
      sockets.handleUpgrade(request, socket, head, () => {});
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  open.push(() => server.close());
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/`, sockets };
}

it("gives up connecting to a server that never completes the handshake, naming the server", async () => {
  const { url } = await silent("refuses");
  await expect(Controller.connect(url, 300)).rejects.toThrow(
    `the dev server at ${url} didn't open a connection in 0.3 s`,
  );
}, 10_000);

it("gives up on a device list the server never sends, naming the server", async () => {
  const { url } = await silent("accepts");
  const controller = await Controller.connect(url);
  await expect(controller.devices(300)).rejects.toThrow(
    `the dev server at ${url} didn't list its devices in 0.3 s`,
  );
}, 10_000);

it("ends a device list at once, naming the server, when the server closes the connection", async () => {
  const { url, sockets } = await silent("accepts");
  const controller = await Controller.connect(url);
  const [first, second] = [controller.devices(), controller.devices()];
  for (const socket of sockets.clients) socket.terminate();
  const message = `the dev server at ${url} closed the connection before answering`;
  await expect(first).rejects.toThrow(message);
  await expect(second).rejects.toThrow(message);
}, 10_000);
