import { nativium } from "@nativium/vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { expect, it } from "vitest";

it("prebundles Svelte libraries for the native environment as for the browser, through a cold optimize of every Svelte runtime entry that takes 0.3 s alone and seconds on a loaded machine", async () => {
  mkdirSync(fileURLToPath(new URL(".scratch", import.meta.url)), {
    recursive: true,
  });
  const root = mkdtempSync(
    fileURLToPath(new URL(".scratch/prebundle-", import.meta.url)),
  );
  const library = path.join(root, "node_modules", "sample-icons");
  mkdirSync(library, { recursive: true });
  mkdirSync(path.join(root, "src"));
  writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ name: "app", dependencies: { "sample-icons": "1.0.0" } }),
  );
  writeFileSync(
    path.join(library, "package.json"),
    JSON.stringify({
      name: "sample-icons",
      version: "1.0.0",
      type: "module",
      peerDependencies: { svelte: "^5.0.0" },
      exports: { ".": { svelte: "./index.js", default: "./index.js" } },
    }),
  );
  writeFileSync(
    path.join(library, "index.js"),
    'export { default as Star } from "./Star.svelte";\n',
  );
  writeFileSync(
    path.join(library, "Star.svelte"),
    '<svg><path d="M0 0" /></svg>\n',
  );
  writeFileSync(
    path.join(root, "src", "main.ts"),
    'import { Star } from "sample-icons";\nexport { Star };\n',
  );
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [svelte(), nativium()],
    server: { middlewareMode: true, hmr: false, ws: false },
  });
  try {
    const native = server.environments.native;
    const resolved = await native?.pluginContainer.resolveId(
      "sample-icons",
      path.join(root, "src", "main.ts"),
    );
    expect(native?.config.optimizeDeps.exclude).not.toContain("sample-icons");
    expect(resolved?.id).toContain(".vite/deps");
    const bundled = await native?.transformRequest(resolved?.id ?? "");
    expect(bundled?.code).toContain('`<svg><path d="M0 0"></path></svg>`');
  } finally {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);
