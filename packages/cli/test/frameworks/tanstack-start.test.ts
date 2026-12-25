import type { Controller as Connected } from "@nativium/core/internal/dev";
import { Controller, HeadlessHost } from "@nativium/core/internal/dev";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import {
  devServer,
  releaseBundle,
  rendersWithoutOrigin,
  stop,
  tap,
  walkRoutes,
  webServer,
} from "./harness.ts";
import { testRedirects } from "./redirects.ts";
import { testOnVm } from "./vm.ts";

const root = fileURLToPath(
  new URL("../../../../frameworks/tanstack-start", import.meta.url),
);

it("runs TanStack Start in development, with server functions on the dev server", async () => {
  const { child, output, started } = devServer(root, ["headless"]);
  let controller: Connected | null = null;
  try {
    const url = await started;
    const connected = await Controller.connect(url);
    controller = connected;
    await walkRoutes(
      "TanStack Start",
      async (code) => connected.drive("eval", [code], "headless"),
      async (selector) => connected.drive("tap", [selector], "headless"),
    );
    const page = await fetch(url);
    expect(await page.text()).toContain("<h1>TanStack Start</h1>");
  } catch (error) {
    throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
  } finally {
    controller?.close();
    await stop(child);
  }
}, 300_000);

it("runs TanStack Start in a release build, with its first route in the bundle and server functions on the app's origin", async () => {
  const out = mkdtempSync(path.join(tmpdir(), "nativium-tanstack-start-"));
  const { app, bundle } = await releaseBundle(root, out);
  await rendersWithoutOrigin(bundle, "TanStack Start");
  const { child, output, started } = webServer(app, ["preview", "--port", "0"]);
  let host: HeadlessHost | null = null;
  try {
    const created = new HeadlessHost(await started, {
      script: path.join(bundle, "main.js"),
    });
    host = created;
    await created.start();
    await walkRoutes(
      "TanStack Start",
      (code) => created.evaluate(code),
      (selector) => created.evaluate(tap(selector)),
    );
  } catch (error) {
    throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
  } finally {
    host?.close();
    await stop(child);
    rmSync(out, { recursive: true, force: true });
  }
}, 300_000);

testOnVm("frameworks/tanstack-start");

testRedirects("tanstack-start", "TanStack Start", true, (app) =>
  webServer(app, ["preview", "--port", "0"]),
);
