import type { Browser, Page } from "playwright-core";
import type { PluginOption } from "vite";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { build } from "vite";
import { inject } from "vitest";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

export async function webBundle(
  entry: string,
  plugins: Array<PluginOption> = [],
): Promise<string> {
  const output = await build({
    configFile: false,
    logLevel: "silent",
    root: ROOT,
    plugins,
    build: {
      write: false,
      minify: false,
      rolldownOptions: {
        input: fileURLToPath(new URL(`../src/${entry}`, import.meta.url)),
        output: { format: "iife", codeSplitting: false },
      },
    },
  });
  const results = Array.isArray(output) ? output : [output];
  for (const result of results)
    if ("output" in result)
      for (const file of result.output)
        if (file.type === "chunk") return file.code;
  throw new Error(`${entry} did not build`);
}

export async function webPage(
  entry: string,
  plugins: Array<PluginOption> = [],
): Promise<{ browser: Browser; page: Page }> {
  const { context, meta } = inject("phone");
  const browser = await chromium.connect(inject("chromium"));
  const page = await browser.newPage(context);
  await page.setContent(
    `<!doctype html><html><head>${meta}</head><body></body></html>`,
  );
  await page.addScriptTag({ content: await webBundle(entry, plugins) });
  return { browser, page };
}
