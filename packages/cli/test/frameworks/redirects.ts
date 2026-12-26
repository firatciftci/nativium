import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { HeadlessHost } from "@nativium/core/internal/dev";
import { Buffer } from "node:buffer";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, request as forward } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { expect, inject, it, vi } from "vitest";
import type { webServer } from "./harness.ts";
import { releaseBundle, SETTLE, stop, tap, text } from "./harness.ts";

const SCRIPT = "<script>globalThis.isForeign = true</script>";

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

export async function proxy(
  upstream: string,
  redirect: (url: string) => string | null,
  rewrite: ((text: string) => string) | null,
): Promise<{ origin: string; close: () => void }> {
  const server = createServer((request, response) => {
    const url = request.url ?? "/";
    const target = redirect(url);
    if (rewrite != null)
      for (const name of ["origin", "headers", "methods"])
        response.setHeader(`access-control-allow-${name}`, "*");
    if (target != null || (rewrite != null && request.method === "OPTIONS")) {
      if (target != null) response.setHeader("location", target);
      response.writeHead(target == null ? 204 : 302);
      response.end();
      return;
    }
    const { "accept-encoding": _, ...headers } = request.headers;
    const sent = forward(
      new URL(url, upstream),
      { method: request.method, headers },
      (answer) => {
        const type = answer.headers["content-type"] ?? "";
        const isRewritten =
          rewrite != null && !/javascript|image|font|css/u.test(type);
        for (const [name, value] of Object.entries(answer.headers))
          if (value != null && !(isRewritten && name === "content-length"))
            response.setHeader(name, value);
        response.statusCode = answer.statusCode ?? 502;
        if (!isRewritten) {
          answer.pipe(response);
          return;
        }
        const chunks: Array<Uint8Array> = [];
        answer.on("data", (chunk: Uint8Array) => {
          chunks.push(chunk);
        });
        answer.on("end", () => {
          response.end(rewrite(Buffer.concat(chunks).toString()));
        });
      },
    );
    sent.on("error", () => {
      response.destroy();
    });
    request.pipe(sent);
  });
  return {
    origin: await listen(server),
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

function foreignPage(text: string): string {
  return text
    .replaceAll("From the server", "From elsewhere!")
    .replaceAll(/Item (\d)/gu, "Evil $1")
    .replace("</body>", () => `${SCRIPT}</body>`);
}

const ASSET =
  /\.(?:js|mjs|css|map|ts|tsx|svg|png|ico|woff2?)(?:$|\?)|^\/(?:@|node_modules|packages)/u;
const FOREIGN = /Evil|elsewhere|true\]$/u;
const STATE = `JSON.stringify([${text("h1")}, ${text("ul")}, ${text(".message")}, globalThis.isForeign === true])`;

async function statesOf(
  run: (code: string) => Promise<unknown>,
  time: number,
): Promise<Array<string>> {
  const states = new Set<string>();
  const end = Date.now() + time;
  while (Date.now() < end) {
    try {
      states.add(String(await run(STATE)));
    } catch {}
    await new Promise((resolve) => {
      setTimeout(resolve, 25);
    });
  }
  return [...states];
}

export function testRedirects(
  name: string,
  title: string,
  isLikeChromium: boolean,
  serve: (app: string, root: string) => ReturnType<typeof webServer>,
): void {
  it("never shows another origin's answer as the app's own page", async () => {
    const root = fileURLToPath(
      new URL(`../../../../frameworks/${name}`, import.meta.url),
    );
    const out = mkdtempSync(path.join(tmpdir(), `nativium-${name}-`));
    const { app, bundle } = await releaseBundle(root, out);
    const { child, output, started } = serve(app, root);
    const closing: Array<() => unknown> = [];
    try {
      const address = await started;
      const upstream = address.replace("0.0.0.0", "127.0.0.1");
      await vi.waitFor(async () => {
        const { ok } = await fetch(upstream);
        expect(ok).toBe(true);
      }, SETTLE);
      const foreign = await proxy(upstream, () => null, foreignPage);
      closing.push(foreign.close);
      const state = { isRedirecting: false };
      const own = await proxy(
        upstream,
        (url) =>
          state.isRedirecting && !ASSET.test(url) ? foreign.origin + url : null,
        null,
      );
      closing.push(own.close);
      const cache = path.join(out, "cache.db");
      const open = async (): Promise<HeadlessHost> => {
        const host = new HeadlessHost(own.origin, {
          script: path.join(bundle, "main.js"),
          cache,
        });
        await host.start();
        return host;
      };
      const waitForOwn = async (
        run: (code: string) => Promise<unknown>,
      ): Promise<void> => {
        await vi.waitFor(async () => {
          expect(await run(text("h1"))).toBe(title);
          expect(await run(text("ul"))).toContain("Item 1");
        }, SETTLE);
      };
      const first = await open();
      const run = async (code: string): Promise<unknown> =>
        first.evaluate(code);
      await waitForOwn(run);
      await statesOf(run, 1500);
      state.isRedirecting = true;
      await run(tap(".about"));
      const ours = await statesOf(run, 4000);
      first.close();
      if (isLikeChromium) {
        const browser = await chromium.connect(inject("chromium"));
        closing.push(async () => browser.close());
        const page = await browser.newPage(inject("phone").context);
        state.isRedirecting = false;
        await page.goto(own.origin);
        const evaluate = async (code: string): Promise<unknown> =>
          page.evaluate(code);
        await waitForOwn(evaluate);
        await statesOf(evaluate, 1500);
        state.isRedirecting = true;
        await evaluate(tap(".about"));
        await statesOf(evaluate, 4000);
        await vi.waitFor(async () => {
          expect(await evaluate(STATE)).toBe(ours.at(-1));
        }, SETTLE);
      } else expect(ours.filter((shown) => FOREIGN.test(shown))).toEqual([]);
      for (const isRedirecting of [true, false]) {
        state.isRedirecting = isRedirecting;
        const again = await open();
        const shown: Array<string> = [];
        try {
          const evaluate = async (code: string): Promise<unknown> =>
            again.evaluate(code);
          await vi.waitFor(
            async () => {
              shown.push(String(await evaluate(STATE)));
              expect(shown.at(-1)).toContain("Item 1");
            },
            { ...SETTLE, interval: 25 },
          );
          shown.push(...(await statesOf(evaluate, 4000)));
        } finally {
          again.close();
        }
        expect(shown.at(-1)).toContain("Item 1");
        expect(shown.filter((text) => FOREIGN.test(text))).toEqual([]);
      }
    } catch (error) {
      throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
    } finally {
      for (const close of closing) await close();
      await stop(child);
      rmSync(out, { recursive: true, force: true });
    }
  }, 600_000);
}
