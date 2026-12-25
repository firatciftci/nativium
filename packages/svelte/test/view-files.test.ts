import type { AddressInfo } from "node:net";
import { nativium } from "@nativium/vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { copyFileSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { expect, it } from "vitest";

const SPEC = fileURLToPath(
  new URL("fixtures/native/dial.native.ts", import.meta.url),
);

it("reads a view only from a file that the dev server may serve", async () => {
  const outside = realpathSync(
    mkdtempSync(path.join(tmpdir(), "nativium-view-files-")),
  );
  copyFileSync(SPEC, path.join(outside, "dial.native.ts"));
  const server = await createServer({
    root: fileURLToPath(new URL("fixtures/inline", import.meta.url)),
    configFile: false,
    logLevel: "silent",
    plugins: [svelte(), nativium()],
  });
  try {
    await server.listen(0);
    const { port } = server.httpServer?.address() as AddressInfo;
    const ask = async (id: string): Promise<string> => {
      const response = await fetch(`http://localhost:${port}/@id/${id}`);
      return `${response.status} ${await response.text()}`;
    };
    const module = async (file: string): Promise<string> =>
      ask(`__x00__nativium-svelte-view:${file.replaceAll("\\", "/")}.js`);

    expect(await module(SPEC)).toContain("connectView");
    const missing = await module(path.join(outside, "missing.native.ts"));
    expect(await module(path.join(outside, "dial.native.ts"))).toBe(missing);
    expect(await module(fileURLToPath(import.meta.url))).toBe(missing);
    const view = path.posix.join(
      "/",
      outside.replaceAll("\\", "/"),
      "dial.native.ts.view.svelte",
    );
    expect(await ask(view)).not.toContain("DialContent");
  } finally {
    await server.close();
    rmSync(outside, { recursive: true, force: true });
  }
}, 60_000);
