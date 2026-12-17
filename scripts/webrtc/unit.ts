import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { WEBRTC_REVISION } from "./build.ts";

const root = path.resolve(import.meta.dirname, "..", "..");
const crate = path.join(root, "crates", "webrtc");

export const ENGINE_SOURCES = ["engine.cc", "platform_generic.cc"].map((name) =>
  path.join(crate, "cpp", name),
);

const COMMON_DEFINES = [
  "NDEBUG",
  "WEBRTC_ENABLE_PROTOBUF=0",
  "WEBRTC_STRICT_FIELD_TRIALS=0",
  "RTC_ENABLE_VP9",
  "WEBRTC_HAVE_SCTP",
  "WEBRTC_POSIX",
  "WEBRTC_NON_STATIC_TRACE_EVENT_HANDLERS=0",
  "ABSL_ALLOCATOR_NOTHROW=1",
];

const DEFINES: Record<string, Array<string>> = {
  mac: ["WEBRTC_MAC", "WEBRTC_ARCH_ARM64", "WEBRTC_HAS_NEON"],
  ios: ["WEBRTC_MAC", "WEBRTC_IOS", "WEBRTC_ARCH_ARM64", "WEBRTC_HAS_NEON"],
  android: ["WEBRTC_LINUX", "WEBRTC_ANDROID"],
};

export function webrtcCache(slice: string): string {
  return path.join(os.homedir(), ".cache", "nativium", "webrtc", slice);
}

export function hasWebRTC(slice: string): boolean {
  const revision = path.join(webrtcCache(slice), "REVISION");
  return (
    existsSync(path.join(webrtcCache(slice), "libwebrtc.a")) &&
    existsSync(revision) &&
    readFileSync(revision, "utf8").trim() === WEBRTC_REVISION
  );
}

export function compileFlags(
  slice: string,
  system: "mac" | "ios" | "android",
): Array<string> {
  const include = path.join(webrtcCache(slice), "include");
  return [
    "-std=c++20",
    "-O2",
    "-fno-rtti",
    "-fvisibility=hidden",
    "-fvisibility-inlines-hidden",
    "-Wno-nullability-completeness",
    ...[...COMMON_DEFINES, ...DEFINES[system]!].map((name) => `-D${name}`),
    "-I",
    path.join(crate, "include"),
    "-I",
    path.join(crate, "..", "core", "include"),
    "-I",
    include,
    "-I",
    path.join(include, "third_party", "abseil-cpp"),
    "-I",
    path.join(include, "third_party", "libyuv", "include"),
  ];
}

export function archives(slice: string): Array<string> {
  return ["libwebrtc.a", "libwebrtc_extras.a"].map((name) =>
    path.join(webrtcCache(slice), name),
  );
}

const MAC_FRAMEWORKS = [
  "Foundation",
  "CoreFoundation",
  "CoreAudio",
  "AudioToolbox",
  "CoreMedia",
  "CoreVideo",
  "VideoToolbox",
  "CoreGraphics",
  "IOSurface",
  "IOKit",
  "Security",
  "SystemConfiguration",
  "ApplicationServices",
  "AppKit",
  "AVFoundation",
  "Metal",
  "QuartzCore",
];

export const HEADLESS_LIBRARY = path.join(
  root,
  "crates",
  "node",
  "npm",
  "darwin-arm64",
  "libnativium_webrtc.dylib",
);

export function buildHeadless(): string {
  const slice = "darwin-arm64";
  const output = HEADLESS_LIBRARY;
  execFileSync(
    "xcrun",
    [
      "clang++",
      "-dynamiclib",
      "-target",
      "arm64-apple-macos13.0",
      ...compileFlags(slice, "mac"),
      ...ENGINE_SOURCES,
      ...archives(slice),
      ...MAC_FRAMEWORKS.flatMap((name) => ["-framework", name]),
      "-Wl,-dead_strip",
      "-Wl,-exported_symbol,_sn_webrtc_init",
      "-Wl,-exported_symbol,_sn_webrtc_detach",
      "-Wl,-exported_symbol,_sn_webrtc_call",
      "-Wl,-exported_symbol,_sn_webrtc_poll",
      "-Wl,-exported_symbol,_sn_webrtc_release",
      "-Wl,-exported_symbol,_sn_unit_set_tracks",
      "-install_name",
      "@rpath/libnativium_webrtc.dylib",
      "-o",
      output,
    ],
    { cwd: root, stdio: "inherit" },
  );
  return output;
}

export function refreshHeadless(): void {
  if (
    process.platform !== "darwin" ||
    process.arch !== "arm64" ||
    !hasWebRTC("darwin-arm64")
  )
    return;
  const output = HEADLESS_LIBRARY;
  const inputs = [
    ...ENGINE_SOURCES,
    path.join(crate, "cpp", "engine.h"),
    path.join(crate, "include", "nativium_webrtc_abi.h"),
    path.join(root, "crates", "core", "include", "nativium.h"),
  ];
  const built = existsSync(output) ? statSync(output).mtimeMs : 0;
  if (inputs.every((input) => statSync(input).mtimeMs < built)) return;
  buildHeadless();
}
