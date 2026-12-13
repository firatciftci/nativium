import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { bundleApp } from "nativium/internal/build";

const counter = fileURLToPath(
  new URL("../../../apps/counter", import.meta.url),
);

async function hasHello(hasDriver: boolean): Promise<boolean> {
  const app = await bundleApp(counter, { hasDriver, hasBytecode: false });
  return /channel:\s*["'`]hello["'`]/.test(
    readFileSync(path.join(app.bundle, "main.js"), "utf8"),
  );
}

it("includes the driver in a release bundle only when asked", async () => {
  expect(await hasHello(true)).toBe(true);
  expect(await hasHello(false)).toBe(false);
}, 60_000);
