import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { expect, it } from "vitest";
import { HeadlessHost } from "@nativium/core/internal/dev";

it("ignores rejections from a context that a reload replaced", async () => {
  const script = path.join(tmpdir(), "nativium-reload.js");
  writeFileSync(script, "globalThis.pending = Promise.resolve();\n");
  const host = new HeadlessHost("http://localhost:1/", { script });
  const before = process.listeners("unhandledRejection").length;
  await host.start();
  const stale = host.evaluate("pending");
  host.evaluate("__nativium.reload()");
  await new Promise((resolve) => setTimeout(resolve, 20));
  const listeners = process.listeners("unhandledRejection");
  expect(listeners).toHaveLength(before + 1);
  const listener = listeners.at(-1);
  try {
    expect(() =>
      listener?.(new Error("stale"), stale as Promise<unknown>),
    ).not.toThrow();
    expect(() => listener?.(new Error("server"), Promise.resolve())).toThrow(
      "server",
    );
  } finally {
    host.close();
  }
});
