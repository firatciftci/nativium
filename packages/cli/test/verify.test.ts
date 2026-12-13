import { Controller, HeadlessHost } from "@nativium/core/internal/dev";
import { nativium } from "@nativium/vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { afterAll, expect, it } from "vitest";
import { verify } from "#verify";

const server = await createServer({
  root: fileURLToPath(new URL("fixtures/verify", import.meta.url)),
  configFile: false,
  mode: "development",
  logLevel: "error",
  plugins: [svelte(), nativium({ entry: "/main.js" })],
  server: { port: 0 },
});
await server.listen();
const url = server.resolvedUrls?.local[0] ?? "";
const device = new HeadlessHost(url);
await device.start();
const controller = await Controller.connect(url);
for (let attempt = 0; ; attempt++) {
  try {
    await controller.drive("tree", ["h1"], "headless");
    break;
  } catch (error) {
    if (attempt === 100) throw error;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
const out = mkdtempSync(path.join(tmpdir(), "sn-verify-"));

afterAll(async () => {
  controller.close();
  device.close();
  await server.close();
  rmSync(out, { recursive: true, force: true });
});

it("leaves text overflow to the devices, since the headless host measures text with fixed metrics", async () => {
  expect(await verify(controller, out, ["headless"])).toBe(0);
});
