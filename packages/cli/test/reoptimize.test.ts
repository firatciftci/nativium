import { HeadlessHost } from "@nativium/core/internal/dev";
import { nativium } from "@nativium/vite";
import { rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createLogger, createServer } from "vite";
import { expect, it } from "vitest";

const root = fileURLToPath(new URL("fixtures/reoptimize", import.meta.url));

it("reloads the native app when Vite pre-bundles a dependency it finds at runtime", async () => {
  rmSync(path.join(root, "node_modules"), { recursive: true, force: true });
  const reloaded = Promise.withResolvers<void>();
  const rendered = Promise.withResolvers<string>();
  const logger = createLogger("info");
  const info = logger.info.bind(logger);
  logger.info = (message, options) => {
    if (message.includes("optimized dependencies changed. reloading"))
      reloaded.resolve();
    info(message, options);
  };
  const server = await createServer({
    root,
    configFile: false,
    mode: "development",
    customLogger: logger,
    plugins: [
      nativium({ entry: "/main.js" }),
      {
        name: "ready",
        configureServer(dev) {
          dev.middlewares.use("/__ready", (request, response) => {
            rendered.resolve(
              new URL(request.url ?? "", "http://localhost").searchParams.get(
                "text",
              ) ?? "",
            );
            response.end();
          });
        },
      },
    ],
    server: { port: 0 },
  });
  await server.listen();
  const host = new HeadlessHost(server.resolvedUrls?.local[0] ?? "");
  try {
    await host.start();
    await reloaded.promise;
    expect(await rendered.promise).toBe("function function");
  } finally {
    host.close();
    await server.close();
    rmSync(path.join(root, "node_modules"), { recursive: true, force: true });
  }
}, 600_000);
