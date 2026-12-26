import { binding } from "@nativium/core/internal/binding";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it } from "vitest";
import type { NativePlatform } from "#hosts";
import type { BundleManifest } from "#updates";
import { bundleApp, describeBundle } from "#build";
import { BUNDLE_MANIFEST } from "#updates";

const { updatesRun } = binding as { updatesRun: (request: string) => string };
const ROOT = fileURLToPath(
  new URL("fixtures/updates-platform", import.meta.url),
);
const out = mkdtempSync(path.join(tmpdir(), "sn-updates-platform-"));

afterAll(() => {
  rmSync(out, { recursive: true, force: true });
});

async function manifestOf(
  name: string,
  sequence: number,
  platform: NativePlatform,
): Promise<string> {
  const app = await bundleApp(ROOT, {
    outDir: path.join(out, name),
    hasBytecode: false,
    sequence,
    platform,
  });
  describeBundle(app, platform);
  return readFileSync(path.join(app.bundle, BUNDLE_MANIFEST), "utf8");
}

function accept(embedded: string, manifest: string): unknown {
  return JSON.parse(
    updatesRun(
      JSON.stringify({
        op: "accept",
        root: path.join(out, "phone"),
        embedded,
        keys: ["key"],
        manifest,
        key: 0,
      }),
    ),
  );
}

it("installs an update of the same source on each platform when code checks the platform", async () => {
  const [ios, android] = [
    { store: "", update: "" },
    { store: "", update: "" },
  ];
  for (const [platform, built] of [
    ["ios", ios],
    ["android", android],
  ] as const) {
    built.store = await manifestOf(`${platform}-store`, 100, platform);
    built.update = await manifestOf(`${platform}-update`, 200, platform);
    expect(accept(built.store, built.update)).not.toHaveProperty("error");
    const { needs, files } = JSON.parse(built.update) as BundleManifest;
    const installed = JSON.parse(built.store) as BundleManifest;
    expect(needs).toEqual(installed.needs);
    expect(files).toEqual(installed.files);
  }
  expect(accept(ios.store, android.update)).toHaveProperty(
    "error.name",
    "SecurityError",
  );
  expect(accept(android.store, ios.update)).toHaveProperty(
    "error.name",
    "SecurityError",
  );
}, 120_000);
