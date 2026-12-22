import { generateKeyPairSync } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it } from "vitest";
import type { Linked } from "#link";
import type { BundleManifest } from "#updates";
import { appManifest } from "#android";
import { bundleApp } from "#build";
import { link } from "#link";
import {
  BUNDLE_MANIFEST,
  isSigned,
  publishUpdate,
  runtimeVersion,
} from "#updates";
import { updateKey } from "./update-key.ts";

const ROOT = fileURLToPath(
  new URL("fixtures/capabilities/updates", import.meta.url),
);
const KEY = updateKey();
const out = mkdtempSync(path.join(tmpdir(), "sn-updates-"));
const app = await bundleApp(ROOT, {
  outDir: path.join(out, "build"),
  hasBytecode: false,
});

afterAll(() => {
  rmSync(out, { recursive: true, force: true });
});

function manifestOf(directory: string): BundleManifest {
  return JSON.parse(
    readFileSync(path.join(directory, BUNDLE_MANIFEST), "utf8"),
  ) as BundleManifest;
}

it("describes the bundle it builds with each file's hash and the runtime it needs", () => {
  const manifest = manifestOf(app.bundle);
  expect(manifest.runtime).toBe(runtimeVersion(app.linked));
  const files = Object.keys(manifest.files);
  expect(files.length).toBeGreaterThan(0);
  expect(files).not.toContain("main.js");
  expect(files).not.toContain(BUNDLE_MANIFEST);
  expect(
    readFileSync(path.join(app.bundle, "main.js"), "utf8").trimEnd(),
  ).toMatch(/globalThis\[Symbol\.for\("nativium\.started"\)\]\?\.\(\);$/);
  expect(app.updates?.url).toBe("http://localhost:8765/");
  expect(appManifest(app)).toContain('android:name="dev.nativium.updates"');
});

function linked(name: string, result: string): Linked {
  const root = mkdtempSync(path.join(out, "linked-"));
  const files = {
    "package.json": JSON.stringify({ name }),
    "src/clock.native.ts": `import { defineModule } from "@nativium/core/native";\nexport interface Clock { now(): ${result} }\nexport default defineModule<Clock>("Clock", { ios: "ClockModule", android: "ClockModule" });\n`,
    "ios/.keep": "",
    "android/.keep": "",
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  return link(root, {
    config: { native: { android: { namespace: "dev.example" } } },
    capabilities: { families: {}, linked: [], specs: [] },
  });
}

it("changes the runtime version when the native specs or the name of their package change", () => {
  const runtime = runtimeVersion(linked("todos", "number"));
  expect(runtimeVersion(linked("todos", "number"))).toBe(runtime);
  expect(runtimeVersion(linked("todos", "string"))).not.toBe(runtime);
  expect(runtimeVersion(linked("tasks", "number"))).not.toBe(runtime);
  expect(runtimeVersion(app.linked)).not.toBe(runtime);
});

it("publishes a signed update that names its files by hash", () => {
  const target = path.join(out, "update");
  const manifest = publishUpdate(app.bundle, app.updates, KEY, target);
  const text = readFileSync(path.join(target, "manifest.json"), "utf8");
  const signature = readFileSync(path.join(target, "manifest.sig"), "utf8");
  const publicKey = app.updates?.publicKey ?? "";
  expect(JSON.parse(text)).toEqual(manifest);
  expect(isSigned(text, signature, publicKey)).toBe(true);
  expect(isSigned(text.replace("{", "{ "), signature, publicKey)).toBe(false);
  for (const [file, hash] of Object.entries(manifest.files))
    expect(readFileSync(path.join(target, "files", hash))).toEqual(
      readFileSync(path.join(app.bundle, file)),
    );
});

it("refuses a key that doesn't match the app's public key", () => {
  const other = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  }).privateKey.export({ type: "pkcs8", format: "pem" });
  expect(() =>
    publishUpdate(app.bundle, app.updates, other, path.join(out, "other")),
  ).toThrow(/doesn't match/);
  expect(() =>
    publishUpdate(app.bundle, null, KEY, path.join(out, "other")),
  ).toThrow(/no updates config/);
});
