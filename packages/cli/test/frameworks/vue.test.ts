import { HeadlessHost } from "@nativium/core/internal/dev";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import { SETTLE, testFramework } from "./harness.ts";
import { releaseCopy } from "./release.ts";

testFramework("vue", "Vue");

it("applies the CSS that a Vue component's TypeScript imports in a release build", async () => {
  const out = mkdtempSync(path.join(tmpdir(), "nativium-vue-css-"));
  const root = fileURLToPath(
    new URL("../../../../frameworks/vue", import.meta.url),
  );
  const bundle = await releaseCopy(root, out);
  const host = new HeadlessHost("http://localhost/", {
    script: path.join(bundle, "main.js"),
  });
  try {
    await host.start();
    await vi.waitFor(() => {
      expect(
        host.evaluate(
          'getComputedStyle(document.querySelector("h1") ?? document.body).color',
        ),
      ).toBe("rgb(20, 83, 45)");
    }, SETTLE);
  } finally {
    host.close();
    rmSync(out, { recursive: true, force: true });
  }
}, 300_000);
