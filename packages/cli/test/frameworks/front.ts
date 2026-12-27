import type {
  IncomingHttpHeaders,
  IncomingMessage,
  ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { createServer, request } from "node:http";

export type Seen = { key: string; headers: IncomingHttpHeaders };
export type Front = { origin: string; log: Array<Seen>; close: () => void };

export function passOn(
  incoming: IncomingMessage,
  response: ServerResponse,
  origin: string,
  address = incoming.url ?? "/",
): void {
  incoming.pipe(
    request(
      new URL(address, origin),
      { method: incoming.method, headers: incoming.headers },
      (answer) => {
        response.writeHead(answer.statusCode ?? 200, answer.headers);
        answer.pipe(response);
      },
    ),
  );
}

export async function inFrontOf(
  origin: string,
  didAnswer: (
    key: string,
    incoming: IncomingMessage,
    response: ServerResponse,
  ) => boolean,
): Promise<Front> {
  const log: Array<Seen> = [];
  const server = createServer((incoming, response) => {
    const { method = "GET", url = "/", headers } = incoming;
    const key = `${method} ${url}`;
    log.push({ key, headers });
    if (!didAnswer(key, incoming, response)) passOn(incoming, response, origin);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    log,
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}
