import { HeadlessHost } from "@nativium/core/internal/dev";
import { nativium } from "@nativium/vite";
import { rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createLogger, createServer } from "vite";
import { expect, it, vi } from "vitest";

const root = fileURLToPath(new URL("fixtures/reoptimize", import.meta.url));

it("reloads the native app when Vite pre-bundles a dependency it finds at runtime", async () => {
  rmSync(path.join(root, "node_modules"), { recursive: true, force: true });
  const logger = createLogger("info");
  const messages: Array<string> = [];
  const info = logger.info.bind(logger);
  logger.info = (message, options) => {
    messages.push(message);
    info(message, options);
  };
  const server = await createServer({
    root,
    configFile: false,
    mode: "development",
    customLogger: logger,
    plugins: [nativium({ entry: "/main.js" })],
    server: { port: 0 },
  });
  await server.listen();
  const host = new HeadlessHost(server.resolvedUrls?.local[0] ?? "");
  try {
    await host.start();
    await vi.waitFor(
      () => {
        expect(host.evaluate("globalThis.ready === true")).toBe(true);
      },
      { timeout: 60_000, interval: 50 },
    );
    expect(host.evaluate("document.body.textContent")).toBe(
      "function function",
    );
    expect(messages.join("\n")).toContain(
      "optimized dependencies changed. reloading",
    );
  } finally {
    host.close();
    await server.close();
    rmSync(path.join(root, "node_modules"), { recursive: true, force: true });
  }
}, 120_000);
