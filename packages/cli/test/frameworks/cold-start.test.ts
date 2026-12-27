import { Controller } from "@nativium/core/internal/dev";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { devServer, SETTLE, stop, text } from "./harness.ts";
import { copyApp, root } from "./release.ts";

it.each([
  "angular",
  "astro",
  "astro-static",
  "lit",
  "next",
  "next-pages",
  "nuxt",
  "preact",
  "react",
  "react-router",
  "solid",
  "svelte",
  "sveltekit",
  "tanstack-start",
  "vue",
])(
  "starts frameworks/%s in development without a reload for the packages it finds when nothing is cached",
  async (name) => {
    const parent = path.join(import.meta.dirname, "../.scratch");
    mkdirSync(parent, { recursive: true });
    const folder = mkdtempSync(path.join(parent, "cold-"));
    const app = path.join(folder, name);
    copyApp(path.join(root, "frameworks", name), app);
    const { child, output, started } = devServer(app, ["headless"]);
    let controller: Controller | null = null;
    try {
      const connected = await Controller.connect(await started);
      controller = connected;
      await vi.waitFor(
        async () => {
          expect(
            await connected.drive("eval", [text("h1")], "headless"),
          ).toBeTruthy();
        },
        { ...SETTLE, timeout: 120_000 },
      );
      await delay(1000);
      expect(output.join("")).not.toContain("dependencies changed. reloading");
    } finally {
      controller?.close();
      await stop(child);
      rmSync(folder, { recursive: true, force: true });
    }
  },
  300_000,
);
