import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it } from "vitest";
import type { Linked } from "#link";
import type { BundleManifest } from "#updates";
import { appManifest } from "#android";
import { bundleApp } from "#build";
import {
  BUNDLE_MANIFEST,
  isSigned,
  publishUpdate,
  runtimeVersion,
} from "#updates";

const ROOT = fileURLToPath(
  new URL("fixtures/capabilities/updates", import.meta.url),
);
const KEY = readFileSync(path.join(ROOT, "update-key.pem"), "utf8");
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

it("changes the runtime version when the native specs change", () => {
  const spec = app.linked.specs[0]?.spec;
  const extra = {
    ...app.linked,
    specs: [
      {
        ...app.linked.specs[0],
        spec: { ...spec, name: "app.extra", hash: "0123456789abcdef" },
      },
    ],
  } as Linked;
  expect(runtimeVersion(app.linked)).toBe(runtimeVersion(app.linked));
  expect(runtimeVersion(extra)).not.toBe(runtimeVersion(app.linked));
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

it("exits after printing its output when the app's build wraps process.stdout", () => {
  const wrap =
    "data:text/javascript,const write = process.stdout.write.bind(process.stdout); process.stdout.write = (chunk) => write(chunk);";
  try {
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        wrap,
        fileURLToPath(new URL("../src/cli.ts", import.meta.url)),
        "update",
        "--key",
        path.join(ROOT, "update-key.pem"),
      ],
      { cwd: ROOT, encoding: "utf8", timeout: 120_000 },
    );
    expect([result.status, result.stdout.trim().split("\n").at(-1)]).toEqual([
      0,
      path.join(ROOT, "dist", "update"),
    ]);
  } finally {
    rmSync(path.join(ROOT, "dist"), { recursive: true, force: true });
  }
}, 180_000);
