import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { bundleApp } from "nativium/internal/build";

const root = fileURLToPath(new URL("fixtures/out-dir", import.meta.url));

it("writes the web and native builds into the outDir it's given", async () => {
  const out = mkdtempSync(path.join(tmpdir(), "nativium-out-dir-"));
  try {
    const app = await bundleApp(root, { outDir: out, hasBytecode: false });
    expect(app.bundle).toBe(path.join(out, "native"));
    expect(existsSync(path.join(out, "web", "index.html"))).toBe(true);
    expect(existsSync(path.join(out, "native", "main.js"))).toBe(true);
    expect(existsSync(path.join(root, "dist"))).toBe(false);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}, 120_000);
