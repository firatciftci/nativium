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
} from "./harness.ts";
import { testRedirects } from "./redirects.ts";
import { testOnVm } from "./vm.ts";

const root = fileURLToPath(
  new URL("../../../../frameworks/react-router", import.meta.url),
);

it("runs React Router in development, with loaders on the dev server", async () => {
  const { child, output, started } = devServer(root, ["headless"]);
  let controller: Connected | null = null;
  try {
    const url = await started;
    const connected = await Controller.connect(url);
    controller = connected;
    await walkRoutes(
      "React Router",
      async (code) => connected.drive("eval", [code], "headless"),
      async (selector) => connected.drive("tap", [selector], "headless"),
    );
    const page = await fetch(url);
    expect(await page.text()).toContain("<h1>React Router</h1>");
  } catch (error) {
    throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
  } finally {
    controller?.close();
    await stop(child);
  }
}, 300_000);

it("runs React Router in a release build, with its first route in the bundle and loaders on the app's origin", async () => {
  const out = mkdtempSync(path.join(tmpdir(), "nativium-react-router-"));
  const { child, output, started } = devServer(root, []);
  let host: HeadlessHost | null = null;
  try {
    const { bundle } = await releaseBundle(root, out);
    await rendersWithoutOrigin(bundle, "React Router");
    const created = new HeadlessHost(await started, {
      script: path.join(bundle, "main.js"),
    });
    host = created;
    await created.start();
    await walkRoutes(
      "React Router",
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

testOnVm("frameworks/react-router");

testRedirects("react-router", "React Router", true, (_, root) =>
  devServer(root, []),
);
