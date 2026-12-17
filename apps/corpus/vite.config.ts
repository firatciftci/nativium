import type { Server as HttpServer } from "node:http";
import type { Connect, Plugin } from "vite";
import { nativium } from "@nativium/vite";
import { Buffer } from "node:buffer";
import { Server } from "socket.io";
import { defineConfig } from "vite";

function attach(server: HttpServer | null, middlewares: Connect.Server): void {
  if (server != null) {
    const io = new Server(server, { cors: { origin: true } });
    io.on("connection", (socket) => {
      socket.emit("welcome", { id: socket.id });
      socket.on("echo", (value: unknown, reply: (value: unknown) => void) => {
        reply({ echoed: value });
      });
    });
  }
  middlewares.use("/api/echo", (request, response) => {
    const chunks: Array<Uint8Array> = [];
    request.on("data", (chunk: Uint8Array) => {
      chunks.push(chunk);
    });
    request.on("end", () => {
      response.setHeader("content-type", "application/json");
      response.setHeader("access-control-allow-origin", "*");
      response.end(
        JSON.stringify({
          method: request.method,
          type: request.headers["content-type"] ?? null,
          body: Buffer.concat(chunks).toString("utf8"),
        }),
      );
    });
  });
}

function servers(): Plugin {
  return {
    name: "corpus-servers",
    configureServer(server) {
      attach(server.httpServer as HttpServer | null, server.middlewares);
    },
    configurePreviewServer(server) {
      attach(server.httpServer as HttpServer, server.middlewares);
    },
  };
}

export default defineConfig({
  plugins: [
    nativium({
      app: { name: "Corpus" },
      permissions: { geolocation: "The map can center on where you are." },
    }),
    servers(),
  ],
});
