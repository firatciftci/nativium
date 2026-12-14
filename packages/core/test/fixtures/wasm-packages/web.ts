import type { Buffer } from "node:buffer";
import type { Browser, Page } from "playwright-core";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "vite";

function readTree(directory: string): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  const entries = readdirSync(directory, { recursive: true });
  for (const entry of entries) {
    const file = path.join(directory, String(entry));
    if (!statSync(file).isDirectory())
      files.set(`/${String(entry)}`, readFileSync(file));
  }
  return files;
}

export const TYPES: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".wasm": "application/wasm",
};

export async function webFiles(): Promise<Map<string, Buffer>> {
  const outDir = mkdtempSync(path.join(tmpdir(), "nativium-wasm-packages-"));
  try {
    await build({
      root: import.meta.dirname,
      configFile: false,
      logLevel: "silent",
      build: { outDir, assetsInlineLimit: 0, target: "esnext" },
    });
    return readTree(outDir);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

export async function webPage(browser: Browser): Promise<Page> {
  const files = await webFiles();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.route("http://localhost/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    const name = pathname === "/" ? "/index.html" : pathname;
    const body = files.get(name);
    if (body == null) return route.fulfill({ status: 404 });
    return route.fulfill({
      body,
      contentType: TYPES[path.extname(name)] ?? "application/octet-stream",
      headers: {
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "require-corp",
      },
    });
  });
  await page.goto("http://localhost/");
  await page.waitForFunction(() => "wasmPackages" in globalThis);
  return page;
}
