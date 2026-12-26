import type { AddressInfo } from "node:net";
import { HeadlessHost } from "@nativium/core/internal/dev";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { expect, inject, it, vi } from "vitest";
import { releaseBundle, SETTLE, stop, text, webServer } from "./harness.ts";

const STATE = `JSON.stringify([${text("h1")}, globalThis.didRun === true, document.querySelectorAll("astro-island[ssr]").length])`;
const EXTRA = "<script>globalThis.didRun = true</script>";
const OWN = /<meta http-equiv="content-security-policy"[^>]*>/u;
const CASES: Array<
  [policy: string | null, isMeta: boolean, didRun: boolean, waiting: number]
> = [
  [null, true, false, 0],
  ["", false, true, 0],
  ["script-src 'none'", false, false, 1],
  ["script-src 'self'", false, false, 1],
  ["script-src 'self'", true, false, 1],
  ["script-src 'unsafe-inline'", false, true, 1],
  ["script-src 'nonce-own'", false, false, 0],
  ["script-src 'nonce-own'", true, false, 0],
  ["script-src 'nonce-own' 'strict-dynamic'", false, false, 0],
  ["sandbox allow-same-origin", false, false, 1],
  [
    "script-src 'self' 'unsafe-inline'; require-trusted-types-for 'script'",
    false,
    true,
    0,
  ],
];

it("holds an Astro page's scripts and islands to the policy sent with the page, as Chromium does", async () => {
  const root = fileURLToPath(
    new URL("../../../../frameworks/astro", import.meta.url),
  );
  const out = mkdtempSync(path.join(tmpdir(), "nativium-astro-policy-"));
  const { app, bundle } = await releaseBundle(root, out);
  const { child, output, started } = webServer(app, [], {
    script: path.join(app, "dist/server/entry.mjs"),
    variables: { PORT: "0", HOST: "127.0.0.1" },
    isAnnounced: true,
  });
  const sent: { policy: string | null; isMeta: boolean } = {
    policy: "",
    isMeta: false,
  };
  const address = await started;
  const upstream = address.replace("0.0.0.0", "127.0.0.1");
  const server = createServer((request, response) => {
    void (async () => {
      const answer = await fetch(new URL(request.url ?? "/", upstream));
      const type = answer.headers.get("content-type") ?? "";
      response.statusCode = answer.status;
      response.setHeader("content-type", type);
      if (!type.includes("html")) {
        response.end(new Uint8Array(await answer.arrayBuffer()));
        return;
      }
      const { policy, isMeta } = sent;
      if (policy != null && policy !== "" && !isMeta)
        response.setHeader("content-security-policy", policy);
      const meta = `<meta http-equiv="content-security-policy" content="${policy}">`;
      const page = await answer.text();
      const edited =
        policy == null
          ? page
          : page
              .replace(OWN, () => (isMeta ? meta : ""))
              .replaceAll("<script", '<script nonce="own"');
      response.end(edited.replace("</body>", () => `${EXTRA}</body>`));
    })();
  });
  const browser = await chromium.connect(inject("chromium"));
  try {
    await vi.waitFor(async () => {
      const { ok } = await fetch(upstream);
      expect(ok).toBe(true);
    }, SETTLE);
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    for (const [index, [policy, isMeta, didRun, waiting]] of CASES.entries()) {
      Object.assign(sent, { policy, isMeta });
      const expected = JSON.stringify(["Astro", didRun, waiting]);
      const page = await browser.newPage(inject("phone").context);
      await page.goto(origin);
      await wait(1000);
      expect([policy, await page.evaluate(STATE)]).toEqual([policy, expected]);
      await page.close();
      const host = new HeadlessHost(origin, {
        script: path.join(bundle, "main.js"),
        cache: path.join(out, `cache-${index}.db`),
      });
      try {
        await host.start();
        await wait(3000);
        await vi.waitFor(() => {
          expect([policy, host.evaluate(STATE)]).toEqual([policy, expected]);
        }, SETTLE);
      } finally {
        host.close();
      }
    }
  } catch (error) {
    throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
  } finally {
    await browser.close();
    server.closeAllConnections();
    server.close();
    await stop(child);
    rmSync(out, { recursive: true, force: true });
  }
}, 300_000);
