import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { NativePlatform } from "./hosts.ts";
import type { Linked } from "./link.ts";
import { host } from "./hosts.ts";
import { hasNativeCode } from "./link.ts";
import { hostSpecs } from "./specs.ts";

export const SWIFT_LOCK = "Package.resolved";

export function nativeSources(platform: NativePlatform): Array<string> {
  return [
    "Cargo.lock",
    "crates/core",
    "crates/crypto",
    "vendor/resvg",
    "vendor/taffy",
    "vendor/wasmtime",
    "crates/gl",
    "crates/gpu",
    "crates/layer",
    "crates/audio",
    "crates/recorder",
    "crates/webp",
    "crates/wasm",
    "crates/webrtc",
    "scripts/build-codecs.ts",
    "scripts/packaged.ts",
    "scripts/webrtc/build.ts",
    "scripts/webrtc/unit.ts",
    "scripts/gpu/dawn.ts",
    `hosts/${platform}`,
    `packages/cli/src/${platform}.ts`,
    "hermes",
    "scripts/hermes.ts",
    platform === "ios"
      ? "scripts/ios-frameworks.ts"
      : "scripts/build-android-core.ts",
  ];
}

export function sourceStamp(
  platform: NativePlatform,
  checkout = host(platform).checkout,
): string {
  if (checkout == null) return host(platform).version;
  const sources = nativeSources(platform);
  const files = execFileSync(
    "git",
    [
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      ...sources,
    ],
    { cwd: checkout, encoding: "utf8" },
  )
    .split("\0")
    .filter((file) => file !== "" && existsSync(path.join(checkout, file)));
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(file);
    hash.update("\0");
    hash.update(readFileSync(path.join(checkout, file)));
    hash.update("\0");
  }
  for (const [file, text] of hostSpecs(checkout)) {
    if (!file.startsWith(path.join("hosts", platform, path.sep))) continue;
    hash.update(file);
    hash.update("\0");
    hash.update(text);
    hash.update("\0");
  }
  return hash.digest("hex").slice(0, 16);
}

export function devStamp(
  platform: NativePlatform,
  linked: Linked,
  root: string,
): string {
  const base = sourceStamp(platform);
  if (!hasNativeCode(linked)) return base;
  const hash = createHash("sha256");
  hash.update(base);
  hash.update(
    JSON.stringify([
      linked[platform],
      linked.localized,
      linked.packages.map((item) => [item.namespace, item[platform]]),
    ]),
  );
  const lock = path.join(root, SWIFT_LOCK);
  const files =
    platform === "ios" && existsSync(lock)
      ? [...linked.files, lock]
      : linked.files;
  for (const file of files) {
    hash.update(file);
    hash.update("\0");
    hash.update(readFileSync(file));
    hash.update("\0");
  }
  return hash.digest("hex").slice(0, 16);
}

export function rebuildCommand(
  platform: NativePlatform,
  device: string,
  app?: string,
): string {
  const target = app == null ? "" : ` ${app}`;
  return `pnpm dev-app:${platform} --device ${device}${target}`;
}
