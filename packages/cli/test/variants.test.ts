import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { bundleApp } from "nativium/internal/build";

const root = fileURLToPath(new URL("fixtures/variants", import.meta.url));

it("builds a variant from a Vite mode with its own app ID, name, and environment", async () => {
  const out = mkdtempSync(path.join(tmpdir(), "nativium-variants-"));
  try {
    const production = await bundleApp(root, {
      outDir: path.join(out, "production"),
      hasBytecode: false,
    });
    const staging = await bundleApp(root, {
      outDir: path.join(out, "staging"),
      hasBytecode: false,
      mode: "staging",
    });
    expect([production.id, production.name]).toEqual([
      "com.example.variants",
      "Variants",
    ]);
    expect([staging.id, staging.name]).toEqual([
      "com.example.variants.staging",
      "Variants Staging",
    ]);
    const main = (app: { bundle: string }): string =>
      readFileSync(path.join(app.bundle, "main.js"), "utf8");
    expect(main(production)).toContain("https://api.example.com");
    expect(main(staging)).toContain("https://staging.api.example.com");
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}, 120_000);
