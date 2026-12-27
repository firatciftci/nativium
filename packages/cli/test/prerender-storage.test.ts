import { HeadlessHost } from "@nativium/core/internal/dev";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { bundleApp } from "nativium/internal/build";

const root = fileURLToPath(
  new URL("fixtures/prerender-storage", import.meta.url),
);
const out = mkdtempSync(path.join(tmpdir(), "sn-prerender-storage-"));
const built = { script: "" };

beforeAll(async () => {
  const { bundle } = await bundleApp(root, { outDir: out, hasBytecode: false });
  built.script = path.join(bundle, "main.js");
}, 120_000);

afterAll(() => {
  rmSync(out, { recursive: true, force: true });
});

async function becomes(
  host: HeadlessHost,
  code: string,
  value: unknown,
): Promise<void> {
  await vi.waitFor(
    () => {
      expect(host.evaluate(code)).toEqual(value);
    },
    { timeout: 20_000, interval: 5 },
  );
}

it.each(["/?next", "/?itself"])(
  "keeps what a prerendered page (%s) wrote in the task before it was dropped, as Chromium 159 does",
  async (url) => {
    const host = new HeadlessHost("https://localhost/", built);
    try {
      await host.start();
      await becomes(host, "globalThis.isReady", true);
      host.evaluate(`prerender(${JSON.stringify(url)})`);
      await becomes(host, "globalThis.isDropped", true);
      await new Promise((resolve) => setTimeout(resolve, 500));
      host.evaluate("void read()");
      await becomes(
        host,
        "globalThis.found",
        JSON.stringify({
          local: "1",
          cookie: "last=1",
          keys: ["last", "last, with commit()"],
          cached: ["/last"],
        }),
      );
    } finally {
      host.close();
    }
  },
  60_000,
);
