import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { dawnCache, fetchDawn, iosDawn } from "./gpu/dawn.ts";
import { installHermes } from "./hermes.ts";

const RUST_TARGETS = ["aarch64-apple-ios", "aarch64-apple-ios-sim"];
const GL_SLICES = [
  {
    rust: "aarch64-apple-ios",
    angle: "ios-arm64",
    sdk: "iphoneos",
    triple: "arm64-apple-ios26.0",
    hermes: "ios-arm64",
  },
  {
    rust: "aarch64-apple-ios-sim",
    angle: "iossim-arm64",
    sdk: "iphonesimulator",
    triple: "arm64-apple-ios26.0-simulator",
    hermes: "ios-arm64_x86_64-simulator",
  },
];
const ANGLE = path.join(homedir(), ".cache", "sveltenative", "gpu");

const root = path.resolve(import.meta.dirname, "..");
const frameworks = path.join(root, "hosts", "ios", "Frameworks");
const hermes = path.join(frameworks, "hermes");

function run(command: string, args: Array<string>): void {
  execFileSync(command, args, {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, IPHONEOS_DEPLOYMENT_TARGET: "26.0" },
  });
}

function stripped(target: string, scratch: string): string {
  const library = path.join(scratch, target, "libsveltenative_core.a");
  mkdirSync(path.dirname(library), { recursive: true });
  run("strip", [
    "-S",
    "-o",
    library,
    path.join(root, "target", target, "release", "libsveltenative_core.a"),
  ]);
  return library;
}

function buildCore(): void {
  const installed = new Set(
    execFileSync("rustup", ["target", "list", "--installed"], {
      encoding: "utf8",
    }).split("\n"),
  );
  const missing = RUST_TARGETS.filter((target) => !installed.has(target));
  if (missing.length > 0) run("rustup", ["target", "add", ...missing]);
  for (const target of RUST_TARGETS) {
    run("cargo", [
      "build",
      "-p",
      "sveltenative-core",
      "--release",
      "--target",
      target,
    ]);
  }

  const scratch = mkdtempSync(path.join(tmpdir(), "sveltenative-core-"));
  const headers = path.join(scratch, "headers");
  const module = path.join(headers, "SvelteNativeCore");
  mkdirSync(module, { recursive: true });
  for (const header of [
    "sveltenative.h",
    "sveltenative_crypto.h",
    "sveltenative_subtle.hpp",
    "sveltenative_units.hpp",
    "sveltenative_workers.hpp",
  ])
    cpSync(
      path.join(root, "crates", "core", "include", header),
      path.join(module, header),
    );
  writeFileSync(
    path.join(module, "module.modulemap"),
    'module SvelteNativeCore {\n  header "sveltenative.h"\n  header "sveltenative_crypto.h"\n  textual header "sveltenative_subtle.hpp"\n  textual header "sveltenative_units.hpp"\n  textual header "sveltenative_workers.hpp"\n  export *\n}\n',
  );

  const output = path.join(frameworks, "SvelteNativeCore.xcframework");
  rmSync(output, { recursive: true, force: true });
  run("xcodebuild", [
    "-create-xcframework",
    ...RUST_TARGETS.flatMap((target) => [
      "-library",
      stripped(target, scratch),
      "-headers",
      headers,
    ]),
    "-output",
    output,
  ]);
  rmSync(scratch, { recursive: true, force: true });
}

function frameworkInfo(name: string, platform: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>${name}</string>
  <key>CFBundleIdentifier</key>
  <string>dev.sveltenative.${name}</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundlePackageType</key>
  <string>FMWK</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>CFBundleSupportedPlatforms</key>
  <array>
    <string>${platform}</string>
  </array>
  <key>MinimumOSVersion</key>
  <string>26.0</string>
</dict>
</plist>
`;
}

function xcframework(name: string, slices: Array<string>): void {
  const output = path.join(frameworks, `${name}.xcframework`);
  rmSync(output, { recursive: true, force: true });
  run("xcodebuild", [
    "-create-xcframework",
    ...slices.flatMap((slice) => ["-framework", slice]),
    "-output",
    output,
  ]);
}

function buildGL(): void {
  const hasAngle = GL_SLICES.every((slice) =>
    existsSync(path.join(ANGLE, slice.angle, "libGLESv2.framework")),
  );
  for (const name of ["libEGL", "libGLESv2"]) {
    if (hasAngle)
      xcframework(
        name,
        GL_SLICES.map((slice) =>
          path.join(ANGLE, slice.angle, `${name}.framework`),
        ),
      );
    else
      rmSync(path.join(frameworks, `${name}.xcframework`), {
        recursive: true,
        force: true,
      });
  }
  if (!hasAngle)
    console.warn(
      "ANGLE isn't built, so WebGL contexts are null on iOS; run pnpm gpu:angle",
    );
  const scratch = mkdtempSync(path.join(tmpdir(), "sveltenative-gl-"));
  const built = GL_SLICES.map((slice) => {
    run("cargo", [
      "build",
      "-p",
      "sveltenative-gl",
      "--release",
      "--target",
      slice.rust,
    ]);
    const framework = path.join(
      scratch,
      slice.angle,
      "SvelteNativeGL.framework",
    );
    mkdirSync(framework, { recursive: true });
    const sdk = execFileSync("xcrun", ["--sdk", slice.sdk, "--show-sdk-path"], {
      encoding: "utf8",
    }).trim();
    run("xcrun", [
      "--sdk",
      slice.sdk,
      "clang++",
      "-dynamiclib",
      "-target",
      slice.triple,
      "-isysroot",
      sdk,
      "-std=c++20",
      "-O2",
      "-fvisibility=hidden",
      "-I",
      path.join(root, "crates", "gl", "include"),
      "-I",
      path.join(hermes, "include"),
      "-F",
      path.join(frameworks, "hermesvm.xcframework", slice.hermes),
      "-framework",
      "hermesvm",
      path.join(root, "crates", "gl", "cpp", "gl_glue_generated.cpp"),
      path.join(root, "crates", "gl", "cpp", "sveltenative_gl_unit.cpp"),
      path.join(root, "target", slice.rust, "release", "libsveltenative_gl.a"),
      "-Wl,-dead_strip",
      "-Wl,-exported_symbol,_sn_unit_install",
      "-install_name",
      "@rpath/SvelteNativeGL.framework/SvelteNativeGL",
      "-o",
      path.join(framework, "SvelteNativeGL"),
    ]);
    run("strip", ["-x", path.join(framework, "SvelteNativeGL")]);
    writeFileSync(
      path.join(framework, "Info.plist"),
      frameworkInfo(
        "SvelteNativeGL",
        slice.sdk === "iphoneos" ? "iPhoneOS" : "iPhoneSimulator",
      ),
    );
    return framework;
  });
  xcframework("SvelteNativeGL", built);
  rmSync(scratch, { recursive: true, force: true });
}

async function buildGPU(units: ReadonlyArray<string>): Promise<void> {
  const dawn = iosDawn(units);
  if (dawn.length === 0) return;
  await fetchDawn(dawn);
  const scratch = mkdtempSync(path.join(tmpdir(), "sveltenative-gpu-"));
  const built = GL_SLICES.map((slice) => {
    run("cargo", [
      "build",
      "-p",
      "sveltenative-gpu",
      "--release",
      "--target",
      slice.rust,
    ]);
    const framework = path.join(
      scratch,
      slice.angle,
      "SvelteNativeGPU.framework",
    );
    mkdirSync(framework, { recursive: true });
    const sdk = execFileSync("xcrun", ["--sdk", slice.sdk, "--show-sdk-path"], {
      encoding: "utf8",
    }).trim();
    run("xcrun", [
      "--sdk",
      slice.sdk,
      "clang++",
      "-dynamiclib",
      "-target",
      slice.triple,
      "-isysroot",
      sdk,
      "-std=c++20",
      "-O2",
      "-fvisibility=hidden",
      "-I",
      path.join(root, "crates", "gpu", "include"),
      "-I",
      path.join(hermes, "include"),
      "-F",
      path.join(frameworks, "hermesvm.xcframework", slice.hermes),
      "-framework",
      "hermesvm",
      path.join(root, "crates", "gpu", "cpp", "sveltenative_gpu_unit.cpp"),
      path.join(root, "target", slice.rust, "release", "libsveltenative_gpu.a"),
      path.join(dawnCache(), slice.angle, "libwebgpu_dawn.a"),
      "-framework",
      "Metal",
      "-framework",
      "QuartzCore",
      "-framework",
      "IOSurface",
      "-framework",
      "CoreFoundation",
      "-framework",
      "Foundation",
      "-framework",
      "IOKit",
      "-Wl,-dead_strip",
      "-Wl,-exported_symbol,_sn_unit_install",
      "-install_name",
      "@rpath/SvelteNativeGPU.framework/SvelteNativeGPU",
      "-o",
      path.join(framework, "SvelteNativeGPU"),
    ]);
    run("strip", ["-x", path.join(framework, "SvelteNativeGPU")]);
    writeFileSync(
      path.join(framework, "Info.plist"),
      frameworkInfo(
        "SvelteNativeGPU",
        slice.sdk === "iphoneos" ? "iPhoneOS" : "iPhoneSimulator",
      ),
    );
    return framework;
  });
  xcframework("SvelteNativeGPU", built);
  rmSync(scratch, { recursive: true, force: true });
}

export async function prepareFrameworks(
  units: ReadonlyArray<string>,
): Promise<void> {
  mkdirSync(frameworks, { recursive: true });
  installHermes();
  buildCore();
  buildGL();
  await buildGPU(units);
}
