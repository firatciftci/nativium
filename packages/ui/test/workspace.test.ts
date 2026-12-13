import { nativium } from "@nativium/vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, normalizePath } from "vite";
import { expect, it } from "vitest";

it("maps bits-ui to the native components for a workspace package that does not depend on the ui package", async () => {
  const ui = fileURLToPath(new URL("..", import.meta.url));
  const root = mkdtempSync(path.join(tmpdir(), "sn-ui-"));
  const app = path.join(root, "app");
  const library = path.join(root, "library");
  mkdirSync(path.join(app, "node_modules", "@nativium"), { recursive: true });
  mkdirSync(library);
  writeFileSync(path.join(app, "package.json"), '{ "name": "app" }');
  symlinkSync(
    ui,
    path.join(app, "node_modules", "@nativium", "ui"),
    "junction",
  );
  const importer = path.join(library, "menu.ts");
  writeFileSync(importer, 'export * from "bits-ui";');
  const server = await createServer({
    root: app,
    configFile: false,
    logLevel: "silent",
    plugins: [svelte(), nativium()],
    server: { middlewareMode: true, hmr: false, ws: false },
  });
  try {
    const resolved =
      await server.environments.native?.pluginContainer.resolveId(
        "bits-ui",
        normalizePath(importer),
      );
    expect(resolved?.id).toBe(
      normalizePath(path.join(ui, "src", "native", "bits.ts")),
    );
  } finally {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
});
