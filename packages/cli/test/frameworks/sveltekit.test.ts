import type { Controller as Connected } from "@nativium/core/internal/dev";
import { Controller, HeadlessHost } from "@nativium/core/internal/dev";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import {
  bundleApp,
  devServer,
  rendersWithoutOrigin,
  stop,
  tap,
  walkRoutes,
  webServer,
} from "./harness.ts";

const root = fileURLToPath(
  new URL("../../../../frameworks/sveltekit", import.meta.url),
);

it("runs SvelteKit in development, with server loads on the dev server", async () => {
  const { child, output, started } = devServer(root, ["headless"]);
  let controller: Connected | null = null;
  try {
    const connected = await Controller.connect(await started);
    controller = connected;
    await walkRoutes(
      "SvelteKit",
      async (code) => connected.drive("eval", [code], "headless"),
      async (selector) => connected.drive("tap", [selector], "headless"),
    );
  } catch (error) {
    throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
  } finally {
    controller?.close();
    await stop(child);
  }
}, 300_000);

it("runs SvelteKit in a release build, with its first route in the bundle and server loads on the app's origin", async () => {
  const out = mkdtempSync(path.join(tmpdir(), "nativium-sveltekit-"));
  const bundle = await bundleApp(root, out);
  await rendersWithoutOrigin(bundle, "SvelteKit");
  const { child, output, started } = webServer(root, [
    "preview",
    "--port",
    "0",
  ]);
  let host: HeadlessHost | null = null;
  try {
    expect(existsSync(path.join(bundle, "main.hbc"))).toBe(true);
    const created = new HeadlessHost(await started, {
      script: path.join(bundle, "main.js"),
    });
    host = created;
    await created.start();
    await walkRoutes(
      "SvelteKit",
      (code) => created.evaluate(code),
      (selector) => created.evaluate(tap(selector)),
    );
  } catch (error) {
    throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
  } finally {
    host?.close();
    await stop(child);
    rmSync(out, { recursive: true, force: true });
    rmSync(path.join(root, "build"), { recursive: true, force: true });
  }
}, 300_000);
