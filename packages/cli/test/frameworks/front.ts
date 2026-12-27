import type {
  IncomingHttpHeaders,
  IncomingMessage,
  OutgoingHttpHeaders,
  ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { createServer, request } from "node:http";
import { pipeline } from "node:stream";
import { text } from "node:stream/consumers";

export type Seen = { key: string; headers: IncomingHttpHeaders };
export type Front = { origin: string; log: Array<Seen>; close: () => void };

export function passOn(
  incoming: IncomingMessage,
  response: ServerResponse,
  origin: string,
  {
    address = incoming.url ?? "/",
    added = () => ({}),
    meta = "",
  }: {
    address?: string;
    added?: (type: string) => OutgoingHttpHeaders;
    meta?: string;
  } = {},
): void {
  const asked = request(
    new URL(address, origin),
    {
      method: incoming.method,
      headers: {
        ...incoming.headers,
        ...(meta !== "" && { "accept-encoding": "identity" }),
      },
    },
    (answer) => {
      const type = answer.headers["content-type"] ?? "";
      const isEdited = meta !== "" && type.includes("html");
      const { "content-length": length, ...headers } = answer.headers;
      response.writeHead(answer.statusCode ?? 200, {
        ...headers,
        ...(length != null && !isEdited && { "content-length": length }),
        ...added(type),
      });
      if (!isEdited) {
        pipeline(answer, response, () => {});
        return;
      }
      void (async () => {
        const page = await text(answer);
        response.end(page.replace(/<head[^>]*>/u, (head) => head + meta));
      })();
    },
  );
  asked.on("error", () => response.destroy());
  response.on("close", () => asked.destroy());
  incoming.pipe(asked);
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
