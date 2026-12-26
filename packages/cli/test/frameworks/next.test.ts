import type { Controller as Connected } from "@nativium/core/internal/dev";
import { Controller, HeadlessHost } from "@nativium/core/internal/dev";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import {
  devServer,
  releaseBundle,
  rendersWithoutOrigin,
  SETTLE,
  stop,
  tap,
  text,
  walkRoutes,
  webServer,
} from "./harness.ts";
import { testRedirects } from "./redirects.ts";
import { testOnVm } from "./vm.ts";

const root = fileURLToPath(
  new URL("../../../../frameworks/next", import.meta.url),
);

async function walk(
  run: (code: string) => unknown,
  act: (selector: string) => unknown,
): Promise<void> {
  await walkRoutes("Next.js", run, act);
  await act(".greet");
  await vi.waitFor(async () => {
    expect(await run(text(".greeting"))).toBe("Hello from the server, Ada");
  }, SETTLE);
  await act(".leave");
  await vi.waitFor(async () => {
    expect(await run("location.pathname")).toBe("/about");
  }, SETTLE);
  await run("history.back()");
  await vi.waitFor(async () => {
    expect(await run(text("h1"))).toBe("Next.js");
  }, SETTLE);
  for (const [selector, shown] of [
    [".about", "/about About"],
    [".to-missing", "/missing Not found"],
    [".home", "/ Next.js"],
    [".about", "/about About"],
    [".to-broken", "/broken Failed"],
  ] as const) {
    await act(selector);
    await vi.waitFor(async () => {
      expect(
        `${String(await run("location.pathname"))} ${String(await run(text("h1")))}`,
      ).toBe(shown);
    }, SETTLE);
  }
}

it("runs Next.js through vinext in development, with Server Components on the dev server", async () => {
  const { child, output, started } = devServer(root, ["headless"]);
  let controller: Connected | null = null;
  try {
    const url = await started;
    const connected = await Controller.connect(url);
    controller = connected;
    await walk(
      async (code) => connected.drive("eval", [code], "headless"),
      async (selector) => connected.drive("tap", [selector], "headless"),
    );
    const page = await fetch(url);
    expect(await page.text()).toContain("<h1>Next.js</h1>");
  } catch (error) {
    throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
  } finally {
    controller?.close();
    await stop(child);
  }
}, 300_000);

it("runs Next.js through vinext in a release build, with its first route in the bundle and Server Components on the app's origin", async () => {
  const out = mkdtempSync(path.join(tmpdir(), "nativium-next-"));
  const { app, bundle } = await releaseBundle(root, out);
  await rendersWithoutOrigin(bundle, "Next.js");
  const { child, output, started } = webServer(app, ["start", "--port", "0"], {
    script: path.join(app, "node_modules/vinext/dist/cli.js"),
  });
  let host: HeadlessHost | null = null;
  try {
    const url = await started;
    const origin = url.replace("0.0.0.0", "localhost");
    const created = new HeadlessHost(origin, {
      script: path.join(bundle, "main.js"),
    });
    host = created;
    await created.start();
    await walk(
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

testOnVm("frameworks/next");

testRedirects("next", "Next.js", false, (app) =>
  webServer(app, ["start", "--port", "0"], {
    script: path.join(app, "node_modules/vinext/dist/cli.js"),
  }),
);
