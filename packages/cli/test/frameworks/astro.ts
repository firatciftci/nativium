import type { Controller as Connected } from "@nativium/core/internal/dev";
import { Controller, HeadlessHost } from "@nativium/core/internal/dev";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { expect, inject, it, vi } from "vitest";
import {
  devServer,
  releaseBundle,
  rendersWithoutOrigin,
  stop,
  tap,
  walkRoutes,
  webServer,
} from "./harness.ts";
import { testOnVm } from "./vm.ts";

const HYDRATED = 'document.querySelectorAll("astro-island[ssr]").length';

async function hydrated(run: (code: string) => unknown): Promise<void> {
  await vi.waitFor(
    async () => {
      expect(
        await run('document.querySelectorAll("astro-island").length'),
      ).toBe(1);
      expect(await run(HYDRATED)).toBe(0);
    },
    { timeout: 120_000, interval: 50 },
  );
}

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  probe.close();
  await once(probe, "close");
  return typeof address === "object" && address != null ? address.port : 0;
}

export type AstroOrigin = {
  script: string;
  args: (port: number) => Array<string>;
};

export function testAstro(name: string, origin: AstroOrigin): void {
  const root = fileURLToPath(
    new URL(`../../../../frameworks/${name}`, import.meta.url),
  );

  it("runs Astro in development, with pages on the dev server", async () => {
    const { child, output, started } = devServer(root, ["headless"]);
    let controller: Connected | null = null;
    try {
      const url = await started;
      const connected = await Controller.connect(url);
      controller = connected;
      await hydrated(async (code) =>
        connected.drive("eval", [code], "headless"),
      );
      await walkRoutes(
        "Astro",
        async (code) => connected.drive("eval", [code], "headless"),
        async (selector) => {
          try {
            await connected.drive("tap", [selector], "headless");
          } catch (error) {
            if (!(
              error instanceof Error &&
              error.message === "headless disconnected"
            ))
              throw error;
          }
        },
      );
    } catch (error) {
      throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
    } finally {
      controller?.close();
      await stop(child);
    }
  }, 300_000);

  it("runs Astro in a release build, with its first page in the bundle and the others on the app's origin", async () => {
    const out = mkdtempSync(path.join(tmpdir(), "nativium-astro-"));
    const { app, bundle } = await releaseBundle(root, out);
    await rendersWithoutOrigin(bundle, "Astro");
    const port = await freePort();
    const { child, output } = webServer(app, origin.args(port), {
      script: path.join(app, origin.script),
      variables: { PORT: String(port), HOST: "127.0.0.1" },
    });
    const url = `http://127.0.0.1:${port}/`;
    let host: HeadlessHost | null = null;
    try {
      await vi.waitFor(
        async () => {
          const response = await fetch(url);
          expect(response.ok).toBe(true);
        },
        { timeout: 60_000, interval: 100 },
      );
      const created = new HeadlessHost(url, {
        script: path.join(bundle, "main.js"),
      });
      host = created;
      await created.start();
      await hydrated((code) => created.evaluate(code));
      await walkRoutes(
        "Astro",
        (code) => created.evaluate(code),
        (selector) => created.evaluate(tap(selector)),
      );
      const browser = await chromium.connect(inject("chromium"));
      try {
        const page = await browser.newPage(inject("phone").context);
        await page.goto(url);
        const run = async (code: string): Promise<unknown> => {
          try {
            return await page.evaluate(code);
          } catch {
            return null;
          }
        };
        await hydrated(run);
        await walkRoutes("Astro", run, async (selector) => run(tap(selector)));
      } finally {
        await browser.close();
      }
    } catch (error) {
      throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
    } finally {
      host?.close();
      await stop(child);
      rmSync(out, { recursive: true, force: true });
    }
  }, 300_000);

  testOnVm(`frameworks/${name}`);
}
