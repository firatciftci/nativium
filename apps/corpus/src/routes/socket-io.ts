import { io } from "socket.io-client";
import type { Route } from "#probe";

const route: Route = async (_root, probe) => {
  const server =
    (globalThis as { corpusServer?: string }).corpusServer ?? location.origin;
  for (const transports of [["websocket"], ["polling"]]) {
    const socket = io(server, {
      transports,
      reconnection: false,
      timeout: 5000,
    });
    const label = transports.join(",");
    const welcome = await new Promise<{ id: string }>((resolve, reject) => {
      socket.once("welcome", resolve);
      socket.once("connect_error", reject);
    });
    probe.equal(`${label} welcome id`, welcome.id, socket.id);
    const reply: unknown = await socket
      .timeout(5000)
      .emitWithAck("echo", { text: "héllo", list: [1, 2] });
    probe.equal(`${label} ack`, reply, {
      echoed: { text: "héllo", list: [1, 2] },
    });
    probe.equal(
      `${label} transport`,
      socket.io.engine.transport.name,
      transports[0],
    );
    socket.disconnect();
    probe.equal(`${label} disconnected`, socket.connected, false);
  }
};

export default route;
