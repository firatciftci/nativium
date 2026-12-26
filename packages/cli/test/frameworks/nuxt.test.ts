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
  testNetwork,
  testRestart,
  walkRoutes,
  webServer,
} from "./harness.ts";
import { testRedirects } from "./redirects.ts";
import { testOnVm } from "./vm.ts";

const root = fileURLToPath(
  new URL("../../../../frameworks/nuxt", import.meta.url),
);

it("runs Nuxt in development, with server routes on the dev server", async () => {
  const { child, output, started } = devServer(root, ["headless"]);
  let controller: Connected | null = null;
  try {
    const url = await started;
    const connected = await Controller.connect(url);
    controller = connected;
    await walkRoutes(
      "Nuxt",
      async (code) => connected.drive("eval", [code], "headless"),
      async (selector) => connected.drive("tap", [selector], "headless"),
    );
    const page = await fetch(url);
    expect(await page.text()).toContain("<h1>Nuxt</h1>");
  } catch (error) {
    throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
  } finally {
    controller?.close();
    await stop(child);
  }
}, 300_000);

it("runs Nuxt in a release build, with its first route in the bundle and server routes on the app's origin", async () => {
  const out = mkdtempSync(path.join(tmpdir(), "nativium-nuxt-"));
  const { app, bundle } = await releaseBundle(root, out);
  await rendersWithoutOrigin(bundle, "Nuxt");
  const { child, output, started } = webServer(app, [], {
    script: path.join(app, ".output/server/index.mjs"),
    variables: { PORT: "0", HOST: "127.0.0.1" },
  });
  let host: HeadlessHost | null = null;
  try {
    const created = new HeadlessHost(await started, {
      script: path.join(bundle, "main.js"),
    });
    host = created;
    await created.start();
    await walkRoutes(
      "Nuxt",
      (code) => created.evaluate(code),
      (selector) => created.evaluate(tap(selector)),
    );
    expect(
      created.evaluate('getComputedStyle(document.querySelector("h1")).color'),
      "the CSS that a Nuxt module adds as a template",
    ).toBe("rgb(20, 83, 45)");
  } catch (error) {
    throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
  } finally {
    host?.close();
    await stop(child);
    rmSync(out, { recursive: true, force: true });
  }
}, 300_000);

testNetwork("nuxt", "Nuxt");

testRestart("nuxt", "Nuxt", "app/.env");

testOnVm("frameworks/nuxt");

testRedirects("nuxt", "Nuxt", true, (app) =>
  webServer(app, [], {
    script: path.join(app, ".output/server/index.mjs"),
    variables: { PORT: "0", HOST: "127.0.0.1" },
  }),
);
