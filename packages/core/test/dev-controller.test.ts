import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { expect, it } from "vitest";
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
    "the dev server closed the connection before answering",
  );
  const started = Date.now();
  await expect(controller.drive("tree", [], "sn-android")).rejects.toThrow(
    "the dev server closed the connection before answering",
  );
  expect(Date.now() - started).toBeLessThan(1000);
  sockets.close();
  server.close();
});
