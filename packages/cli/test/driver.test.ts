import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it } from "vitest";
import { bundleApp } from "nativium/internal/build";

const counter = fileURLToPath(
  new URL("../../../apps/counter", import.meta.url),
);

const out = mkdtempSync(path.join(tmpdir(), "sn-driver-"));

afterAll(() => {
  rmSync(out, { recursive: true, force: true });
});

async function hasHello(hasDriver: boolean): Promise<boolean> {
  const app = await bundleApp(counter, {
    hasDriver,
    hasBytecode: false,
    outDir: path.join(out, String(hasDriver)),
  });
  return /channel:\s*["'`]hello["'`]/.test(
    readFileSync(path.join(app.bundle, "main.js"), "utf8"),
  );
}

it("includes the driver in a release bundle only when asked", async () => {
  expect(await hasHello(true)).toBe(true);
  expect(await hasHello(false)).toBe(false);
}, 60_000);
