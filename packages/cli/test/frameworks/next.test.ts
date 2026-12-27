import type { Controller as Connected } from "@nativium/core/internal/dev";
import { Controller, HeadlessHost } from "@nativium/core/internal/dev";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import {
  devServer,
  HEADING_COLOR,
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
import {
  overHttp,
  refuseServedPages,
  showServedPages,
  signIn,
  staysOffline,
} from "./served-pages.ts";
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
  await showServedPages(run);
}

it("runs Next.js through vinext in development, with Server Components on the dev server", async () => {
  const { child, output, started } = devServer(root, ["headless"]);
  let controller: Connected | null = null;
  try {
    const url = await started;
    const connected = await Controller.connect(url);
    controller = connected;
    await vi.waitFor(async () => {
      expect(await connected.drive("eval", [HEADING_COLOR], "headless")).toBe(
        "rgb(1, 2, 3)",
      );
    }, SETTLE);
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

async function inRelease(
  use: (bundle: string, origin: string) => Promise<void>,
): Promise<void> {
  const out = mkdtempSync(path.join(tmpdir(), "nativium-next-"));
  const { app, bundle } = await releaseBundle(root, out);
  const { child, output, started } = webServer(app, ["start", "--port", "0"], {
    script: path.join(app, "node_modules/vinext/dist/cli.js"),
  });
  try {
    const url = await started;
    await use(bundle, url.replace("0.0.0.0", "localhost"));
  } catch (error) {
    throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
  } finally {
    await stop(child);
    rmSync(out, { recursive: true, force: true });
  }
}

async function open(
  bundle: string,
  origin: string,
  use: (host: HeadlessHost) => Promise<void>,
): Promise<void> {
  const host = new HeadlessHost(origin, {
    script: path.join(bundle, "main.js"),
  });
  try {
    await host.start();
    await vi.waitFor(() => {
      expect(host.evaluate(text("h1"))).toBe("Next.js");
    }, SETTLE);
    await use(host);
  } finally {
    host.close();
  }
}

it("runs Next.js through vinext in a release build, with its first route in the bundle and Server Components on the app's origin", async () => {
  await inRelease(async (bundle, origin) => {
    await rendersWithoutOrigin(bundle, "Next.js", "rgb(1, 2, 3)");
    await open(bundle, origin, async (host) => {
      expect(host.evaluate(HEADING_COLOR)).toBe("rgb(1, 2, 3)");
      await walk(
        (code) => host.evaluate(code),
        (selector) => host.evaluate(tap(selector)),
      );
    });
  });
}, 300_000);

it("signs in where a route handler redirects to another origin", async () => {
  await inRelease(async (bundle, origin) =>
    open(bundle, origin, async (host) => signIn(host, "/elsewhere")),
  );
}, 300_000);

it("stays in the app when a page can't be asked for without a connection", async () => {
  await inRelease(async (bundle) => staysOffline(bundle, null));
}, 300_000);

it("runs no answer that isn't a Next.js page when http could have changed it", async () => {
  await inRelease(async (bundle, origin) =>
    open(bundle, overHttp(origin), async (host) =>
      refuseServedPages((code) => host.evaluate(code)),
    ),
  );
}, 300_000);

testOnVm("frameworks/next");

testRedirects("next", "Next.js", false, (app) =>
  webServer(app, ["start", "--port", "0"], {
    script: path.join(app, "node_modules/vinext/dist/cli.js"),
  }),
);
