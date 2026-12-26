import { HeadlessHost } from "@nativium/core/internal/dev";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import { bundleApp } from "nativium/internal/build";

const root = fileURLToPath(new URL("fixtures/own-chunks", import.meta.url));

it("runs the head's scripts before the modules that an app's config puts in a chunk of their own", async () => {
  const out = mkdtempSync(path.join(tmpdir(), "sn-own-chunks-"));
  const { bundle } = await bundleApp(root, { outDir: out, hasBytecode: false });
  const host = new HeadlessHost("http://localhost/", {
    script: path.join(bundle, "main.js"),
  });
  try {
    await host.start();
    await vi.waitFor(
      () => {
        expect(host.evaluate("globalThis.greeting")).toBe("Hello, Ada");
      },
      { timeout: 20_000, interval: 25 },
    );
  } finally {
    host.close();
    rmSync(out, { recursive: true, force: true });
  }
}, 120_000);
