import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import {
  nativeSources,
  rebuildCommand,
  sourceStamp,
} from "nativium/internal/stamp";

const root = path.resolve(import.meta.dirname, "../../..");

const NODE_ONLY = new Set(["crates/node", "crates/gpu-node"]);

function pathDependencies(folder: string): Array<string> {
  const file = path.join(root, folder, "Cargo.toml");
  if (!existsSync(file)) return [];
  const manifest = readFileSync(file, "utf8");
  return [...manifest.matchAll(/path\s*=\s*"([^"]+)"/g)].map(([, found = ""]) =>
    path.relative(root, path.join(root, folder, found)),
  );
}

it("stamps each host from its own sources and names the rebuild command", () => {
  const ios = sourceStamp("ios");
  const android = sourceStamp("android");
  expect(ios).toMatch(/^[\da-f]{16}$/);
  expect(android).toMatch(/^[\da-f]{16}$/);
  expect(ios).not.toBe(android);
  expect(sourceStamp("ios")).toBe(ios);
  const checkout = mkdtempSync(path.join(os.tmpdir(), "nativium-stamp-"));
  try {
    for (const folder of [
      "hosts/ios",
      "hosts/android",
      "packages/core/src/native",
      "packages/core/src/web",
    ])
      mkdirSync(path.join(checkout, folder), { recursive: true });
    writeFileSync(
      path.join(checkout, "hosts/ios/Host.swift"),
      "let host = 1\n",
    );
    writeFileSync(
      path.join(checkout, "hosts/android/Host.kt"),
      "val host = 1\n",
    );
    execFileSync("git", ["init", "-q"], { cwd: checkout });
    const before = sourceStamp("ios", checkout);
    const other = sourceStamp("android", checkout);
    writeFileSync(
      path.join(checkout, "hosts/ios/Probe.swift"),
      "let probe = 1\n",
    );
    expect(sourceStamp("ios", checkout)).not.toBe(before);
    expect(sourceStamp("android", checkout)).toBe(other);
    for (const unit of [
      "crates/audio/cpp/unit.cpp",
      "crates/recorder/src/lib.rs",
      "crates/wasm/cpp/unit.cpp",
      "crates/webrtc/cpp/engine.cc",
      "crates/webp/src/lib.rs",
      "scripts/build-codecs.ts",
    ]) {
      const ios = sourceStamp("ios", checkout);
      const android = sourceStamp("android", checkout);
      mkdirSync(path.dirname(path.join(checkout, unit)), { recursive: true });
      writeFileSync(path.join(checkout, unit), `${unit}\n`);
      expect(sourceStamp("ios", checkout), unit).not.toBe(ios);
      expect(sourceStamp("android", checkout), unit).not.toBe(android);
    }
  } finally {
    rmSync(checkout, { recursive: true, force: true });
  }
  expect(rebuildCommand("ios", "sn-test")).toBe(
    "pnpm dev-app:ios --device sn-test",
  );
  expect(rebuildCommand("android", "sn-test")).toBe(
    "pnpm dev-app:android --device sn-test",
  );
});

it("stamps every crate the hosts link and every path dependency they reach, so a new unit can't go stale", () => {
  for (const platform of ["ios", "android"] as const) {
    const stamped = new Set(nativeSources(platform));
    const crates = readdirSync(path.join(root, "crates"), {
      withFileTypes: true,
    })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `crates/${entry.name}`);
    expect(
      crates.filter((crate) => !stamped.has(crate) && !NODE_ONLY.has(crate)),
      platform,
    ).toEqual([]);
    const reached = [
      ...pathDependencies(""),
      ...crates
        .filter((crate) => stamped.has(crate))
        .flatMap((crate) => pathDependencies(crate)),
    ];
    expect(
      reached.filter((folder) => !stamped.has(folder)),
      platform,
    ).toEqual([]);
  }
});
