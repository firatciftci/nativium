import { plist, privacyManifest, requiredReasons } from "nativium/internal/ios";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { buildCodecs } from "./build-codecs.ts";
import { dawnCache, fetchDawn, iosDawn } from "./gpu/dawn.ts";
import { installHermes } from "./hermes.ts";
import { hostFeatures } from "./host-features.ts";
import { rustFlags } from "./local-paths.ts";
import { didPackage } from "./packaged.ts";
import {
  archives,
  compileFlags,
  ENGINE_SOURCES,
  hasWebRTC,
  webrtcCache,
} from "./webrtc/unit.ts";

const ALL_SLICES = [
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
export function iosSlices(sdk: string | undefined): typeof ALL_SLICES {
  if (sdk == null) return ALL_SLICES;
  const slices = ALL_SLICES.filter((slice) => slice.sdk === sdk);
  if (slices.length === 0)
    throw new Error(
      `NATIVIUM_IOS_SDK is "${sdk}", which is none of ${ALL_SLICES.map((slice) => slice.sdk).join(", ")}`,
    );
  return slices;
}

const SLICES = iosSlices(process.env.NATIVIUM_IOS_SDK);
const RUST_TARGETS = SLICES.map((slice) => slice.rust);
const ANGLE = path.join(homedir(), ".cache", "nativium", "gpu");

const root = path.resolve(import.meta.dirname, "..");
const frameworks = path.join(root, "hosts", "ios", "Frameworks");
const hermes = path.join(frameworks, "hermes");

function run(command: string, args: Array<string>): void {
  execFileSync(command, args, {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      IPHONEOS_DEPLOYMENT_TARGET: "26.0",
      ...(command === "cargo" && rustFlags()),
    },
  });
}

function stripped(target: string, scratch: string): string {
  const library = path.join(scratch, target, "libnativium_core.a");
  mkdirSync(path.dirname(library), { recursive: true });
  run("strip", [
    "-S",
    "-o",
    library,
    path.join(root, "target", target, "mobile", "libnativium_core.a"),
  ]);
  return library;
}

const CORE_HEADERS = [
  "nativium.h",
  "nativium_claims.hpp",
  "nativium_crypto.h",
  "nativium_subtle.hpp",
  "nativium_tracks.hpp",
  "nativium_units.hpp",
  "nativium_workers.hpp",
];

function packagingInputs(): Array<string> {
  return [
    path.join(root, "scripts", "ios-frameworks.ts"),
    path.join(root, "scripts", "packaged.ts"),
    ...["strip", "lipo"].map((tool) =>
      execFileSync("xcrun", ["--find", tool], { encoding: "utf8" }).trim(),
    ),
  ];
}

function frameworkInputs(): Array<string> {
  return [
    ...packagingInputs(),
    path.join(root, "packages", "cli", "src", "ios.ts"),
    path.join(root, "packages", "cli", "src", "hosts.ts"),
  ];
}

function hermesInputs(): Array<string> {
  return [
    path.join(hermes, "include"),
    path.join(frameworks, "hermesvm.xcframework"),
  ];
}

function packagingNotes(): Array<string> {
  return [execFileSync("xcodebuild", ["-version"], { encoding: "utf8" })];
}

function buildCore(): void {
  const installed = new Set(
    execFileSync("rustup", ["target", "list", "--installed"], {
      encoding: "utf8",
    }).split("\n"),
  );
  const missing = RUST_TARGETS.filter((target) => !installed.has(target));
  if (missing.length > 0) run("rustup", ["target", "add", ...missing]);
  run("cargo", [
    "build",
    "-p",
    "nativium-core",
    ...hostFeatures(["nativium-core"]),
    "--profile",
    "mobile",
    ...RUST_TARGETS.flatMap((target) => ["--target", target]),
  ]);

  const output = path.join(frameworks, "NativiumCore.xcframework");
  didPackage(
    output,
    [
      ...RUST_TARGETS.map((target) =>
        path.join(root, "target", target, "mobile", "libnativium_core.a"),
      ),
      ...CORE_HEADERS.map((header) =>
        path.join(root, "crates", "core", "include", header),
      ),
      ...packagingInputs(),
    ],
    packagingNotes(),
    () => {
      const scratch = mkdtempSync(path.join(tmpdir(), "nativium-core-"));
      const headers = path.join(scratch, "headers");
      const module = path.join(headers, "NativiumCore");
      mkdirSync(module, { recursive: true });
      for (const header of CORE_HEADERS)
        cpSync(
          path.join(root, "crates", "core", "include", header),
          path.join(module, header),
        );
      writeFileSync(
        path.join(module, "module.modulemap"),
        'module NativiumCore {\n  header "nativium.h"\n  textual header "nativium_claims.hpp"\n  header "nativium_crypto.h"\n  textual header "nativium_subtle.hpp"\n  textual header "nativium_tracks.hpp"\n  textual header "nativium_units.hpp"\n  textual header "nativium_workers.hpp"\n  export *\n}\n',
      );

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
    },
  );
}

export function frameworkInfo(name: string, platform: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>${name}</string>
  <key>CFBundleIdentifier</key>
  <string>dev.nativium.${name}</string>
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
  const built = readdirSync(output, { withFileTypes: true });
  for (const slice of built) {
    if (!slice.isDirectory()) continue;
    const framework = path.join(output, slice.name, `${name}.framework`);
    const imported = execFileSync("nm", ["-u", path.join(framework, name)], {
      encoding: "utf8",
    }).split("\n");
    writeFileSync(
      path.join(framework, "PrivacyInfo.xcprivacy"),
      plist(privacyManifest({}, requiredReasons(imported))),
    );
  }
}

function buildGL(): void {
  const hasAngle = SLICES.every((slice) =>
    existsSync(path.join(ANGLE, slice.angle, "libGLESv2.framework")),
  );
  for (const name of ["libEGL", "libGLESv2"]) {
    if (hasAngle) {
      const slices = SLICES.map((slice) =>
        path.join(ANGLE, slice.angle, `${name}.framework`),
      );
      didPackage(
        path.join(frameworks, `${name}.xcframework`),
        [...slices, ...frameworkInputs()],
        packagingNotes(),
        () => xcframework(name, slices),
      );
    } else
      rmSync(path.join(frameworks, `${name}.xcframework`), {
        recursive: true,
        force: true,
      });
  }
  if (!hasAngle)
    console.warn(
      "ANGLE isn't built, so WebGL contexts are null on iOS; run pnpm gpu:angle",
    );
  for (const slice of SLICES)
    run("cargo", [
      "build",
      "-p",
      "nativium-gl",
      ...hostFeatures(["nativium-gl"]),
      "--profile",
      "mobile",
      "--target",
      slice.rust,
    ]);
  didPackage(
    path.join(frameworks, "NativiumGL.xcframework"),
    [
      path.join(root, "crates", "gl", "include"),
      path.join(root, "crates", "gl", "cpp"),
      ...SLICES.map((slice) =>
        path.join(root, "target", slice.rust, "mobile", "libnativium_gl.a"),
      ),
      ...hermesInputs(),
      ...frameworkInputs(),
    ],
    packagingNotes(),
    () => {
      const scratch = mkdtempSync(path.join(tmpdir(), "nativium-gl-"));
      const built = SLICES.map((slice) => {
        const framework = path.join(
          scratch,
          slice.angle,
          "NativiumGL.framework",
        );
        mkdirSync(framework, { recursive: true });
        const sdk = execFileSync(
          "xcrun",
          ["--sdk", slice.sdk, "--show-sdk-path"],
          { encoding: "utf8" },
        ).trim();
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
          path.join(root, "crates", "gl", "cpp", "nativium_gl_unit.cpp"),
          path.join(root, "target", slice.rust, "mobile", "libnativium_gl.a"),
          "-framework",
          "IOSurface",
          "-framework",
          "CoreFoundation",
          "-lobjc",
          "-Wl,-dead_strip",
          "-Wl,-exported_symbol,_sn_unit_install",
          "-Wl,-exported_symbol,_sn_unit_set_window",
          "-install_name",
          "@rpath/NativiumGL.framework/NativiumGL",
          "-o",
          path.join(framework, "NativiumGL"),
        ]);
        run("strip", ["-x", path.join(framework, "NativiumGL")]);
        writeFileSync(
          path.join(framework, "Info.plist"),
          frameworkInfo(
            "NativiumGL",
            slice.sdk === "iphoneos" ? "iPhoneOS" : "iPhoneSimulator",
          ),
        );
        return framework;
      });
      xcframework("NativiumGL", built);
      rmSync(scratch, { recursive: true, force: true });
    },
  );
}

async function buildGPU(units: ReadonlyArray<string>): Promise<void> {
  const dawn = iosDawn(units);
  if (dawn.length === 0) return;
  await fetchDawn(dawn);
  for (const slice of SLICES)
    run("cargo", [
      "build",
      "-p",
      "nativium-gpu",
      ...hostFeatures(["nativium-gpu"]),
      "--profile",
      "mobile",
      "--target",
      slice.rust,
    ]);
  didPackage(
    path.join(frameworks, "NativiumGPU.xcframework"),
    [
      path.join(root, "crates", "gpu", "include"),
      path.join(root, "crates", "gpu", "cpp"),
      ...SLICES.flatMap((slice) => [
        path.join(root, "target", slice.rust, "mobile", "libnativium_gpu.a"),
        path.join(dawnCache(), slice.angle, "libwebgpu_dawn.a"),
      ]),
      ...hermesInputs(),
      ...frameworkInputs(),
    ],
    packagingNotes(),
    () => {
      const scratch = mkdtempSync(path.join(tmpdir(), "nativium-gpu-"));
      const built = SLICES.map((slice) => {
        const framework = path.join(
          scratch,
          slice.angle,
          "NativiumGPU.framework",
        );
        mkdirSync(framework, { recursive: true });
        const sdk = execFileSync(
          "xcrun",
          ["--sdk", slice.sdk, "--show-sdk-path"],
          { encoding: "utf8" },
        ).trim();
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
          path.join(root, "crates", "gpu", "cpp", "nativium_gpu_unit.cpp"),
          path.join(root, "target", slice.rust, "mobile", "libnativium_gpu.a"),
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
          "-Wl,-exported_symbol,_sn_unit_set_window",
          "-install_name",
          "@rpath/NativiumGPU.framework/NativiumGPU",
          "-o",
          path.join(framework, "NativiumGPU"),
        ]);
        run("strip", ["-x", path.join(framework, "NativiumGPU")]);
        writeFileSync(
          path.join(framework, "Info.plist"),
          frameworkInfo(
            "NativiumGPU",
            slice.sdk === "iphoneos" ? "iPhoneOS" : "iPhoneSimulator",
          ),
        );
        return framework;
      });
      xcframework("NativiumGPU", built);
      rmSync(scratch, { recursive: true, force: true });
    },
  );
}

const WEBRTC_FRAMEWORKS = [
  "Foundation",
  "CoreFoundation",
  "AudioToolbox",
  "AVFoundation",
  "CoreAudio",
  "CoreMedia",
  "CoreVideo",
  "VideoToolbox",
  "CoreGraphics",
  "Network",
  "Security",
  "SystemConfiguration",
  "UIKit",
  "Metal",
  "QuartzCore",
];

function buildWebRTC(units: ReadonlyArray<string>): void {
  if (!units.includes("NativiumWebRTC")) return;
  if (SLICES.some((slice) => !hasWebRTC(slice.angle))) {
    console.warn(
      "libwebrtc isn't built, so RTCPeerConnection is unavailable on iOS; run pnpm webrtc:build",
    );
    return;
  }
  didPackage(
    path.join(frameworks, "NativiumWebRTC.xcframework"),
    [
      path.join(root, "crates", "webrtc", "cpp"),
      path.join(root, "crates", "webrtc", "include"),
      path.join(root, "crates", "core", "include"),
      path.join(root, "scripts", "webrtc", "unit.ts"),
      path.join(root, "scripts", "webrtc", "build.ts"),
      ...SLICES.map((slice) => webrtcCache(slice.angle)),
      ...hermesInputs(),
      ...frameworkInputs(),
    ],
    packagingNotes(),
    () => {
      const scratch = mkdtempSync(path.join(tmpdir(), "nativium-webrtc-"));
      const built = SLICES.map((slice) => {
        const framework = path.join(
          scratch,
          slice.angle,
          "NativiumWebRTC.framework",
        );
        mkdirSync(framework, { recursive: true });
        const sdk = execFileSync(
          "xcrun",
          ["--sdk", slice.sdk, "--show-sdk-path"],
          { encoding: "utf8" },
        ).trim();
        run("xcrun", [
          "--sdk",
          slice.sdk,
          "clang++",
          "-dynamiclib",
          "-target",
          slice.triple,
          "-isysroot",
          sdk,
          ...compileFlags(slice.angle, "ios"),
          "-I",
          path.join(root, "crates", "core", "include"),
          "-I",
          path.join(hermes, "include"),
          "-F",
          path.join(frameworks, "hermesvm.xcframework", slice.hermes),
          "-framework",
          "hermesvm",
          ...ENGINE_SOURCES,
          path.join(root, "crates", "webrtc", "cpp", "unit.cc"),
          ...archives(slice.angle),
          ...WEBRTC_FRAMEWORKS.flatMap((name) => ["-framework", name]),
          "-Wl,-dead_strip",
          "-Wl,-exported_symbol,_sn_unit_install",
          "-Wl,-exported_symbol,_sn_unit_set_post",
          "-Wl,-exported_symbol,_sn_unit_set_tracks",
          "-install_name",
          "@rpath/NativiumWebRTC.framework/NativiumWebRTC",
          "-o",
          path.join(framework, "NativiumWebRTC"),
        ]);
        run("strip", ["-x", path.join(framework, "NativiumWebRTC")]);
        writeFileSync(
          path.join(framework, "Info.plist"),
          frameworkInfo(
            "NativiumWebRTC",
            slice.sdk === "iphoneos" ? "iPhoneOS" : "iPhoneSimulator",
          ),
        );
        return framework;
      });
      xcframework("NativiumWebRTC", built);
      rmSync(scratch, { recursive: true, force: true });
    },
  );
}

function buildWasm(units: ReadonlyArray<string>): void {
  if (!units.includes("NativiumWasm")) return;
  for (const slice of SLICES)
    run("cargo", [
      "build",
      "-p",
      "nativium-wasm",
      ...hostFeatures(["nativium-wasm"]),
      "--release",
      "--target",
      slice.rust,
    ]);
  didPackage(
    path.join(frameworks, "NativiumWasm.xcframework"),
    [
      path.join(root, "crates", "wasm", "include"),
      path.join(root, "crates", "wasm", "cpp"),
      ...SLICES.map((slice) =>
        path.join(root, "target", slice.rust, "release", "libnativium_wasm.a"),
      ),
      ...hermesInputs(),
      ...frameworkInputs(),
    ],
    packagingNotes(),
    () => {
      const scratch = mkdtempSync(path.join(tmpdir(), "nativium-wasm-"));
      const built = SLICES.map((slice) => {
        const framework = path.join(
          scratch,
          slice.angle,
          "NativiumWasm.framework",
        );
        mkdirSync(framework, { recursive: true });
        const sdk = execFileSync(
          "xcrun",
          ["--sdk", slice.sdk, "--show-sdk-path"],
          { encoding: "utf8" },
        ).trim();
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
          path.join(root, "crates", "wasm", "include"),
          "-I",
          path.join(hermes, "include"),
          "-F",
          path.join(frameworks, "hermesvm.xcframework", slice.hermes),
          "-framework",
          "hermesvm",
          path.join(root, "crates", "wasm", "cpp", "nativium_wasm_unit.cpp"),
          path.join(
            root,
            "target",
            slice.rust,
            "release",
            "libnativium_wasm.a",
          ),
          "-Wl,-dead_strip",
          "-Wl,-exported_symbol,_sn_unit_install",
          "-Wl,-exported_symbol,_sn_unit_set_cache_directory",
          "-install_name",
          "@rpath/NativiumWasm.framework/NativiumWasm",
          "-o",
          path.join(framework, "NativiumWasm"),
        ]);
        run("strip", ["-x", path.join(framework, "NativiumWasm")]);
        writeFileSync(
          path.join(framework, "Info.plist"),
          frameworkInfo(
            "NativiumWasm",
            slice.sdk === "iphoneos" ? "iPhoneOS" : "iPhoneSimulator",
          ),
        );
        return framework;
      });
      xcframework("NativiumWasm", built);
      rmSync(scratch, { recursive: true, force: true });
    },
  );
}

type Unit = {
  name: string;
  crate: string;
  directory: string;
  frameworks: Array<string>;
  exports: Array<string>;
};

const UNITS: Array<Unit> = [
  {
    name: "NativiumAudio",
    crate: "nativium-audio",
    directory: "audio",
    frameworks: ["AudioToolbox", "AVFAudio", "CoreAudio", "Foundation"],
    exports: ["sn_unit_install", "sn_unit_set_post", "sn_unit_set_tracks"],
  },
  {
    name: "NativiumRecorder",
    crate: "nativium-recorder",
    directory: "recorder",
    frameworks: [
      "AudioToolbox",
      "CoreFoundation",
      "CoreMedia",
      "CoreVideo",
      "VideoToolbox",
    ],
    exports: ["sn_unit_install", "sn_unit_set_post", "sn_unit_set_tracks"],
  },
  {
    name: "NativiumSubtle",
    crate: "nativium-crypto",
    directory: "crypto",
    frameworks: [],
    exports: [
      "sn_aes_gcm",
      "sn_chacha20_poly1305",
      "sn_crypto_key_extractable",
      "sn_crypto_key_new",
      "sn_crypto_key_random",
      "sn_crypto_key_read",
      "sn_crypto_key_release",
      "sn_crypto_key_retain",
      "sn_crypto_seal",
      "sn_crypto_set_seal_key",
      "sn_crypto_unseal",
      "sn_ed25519_public",
      "sn_ed25519_sign",
      "sn_ed25519_verify",
      "sn_ml_dsa_public",
      "sn_ml_dsa_sign",
      "sn_ml_dsa_verify",
      "sn_ml_kem_decapsulate",
      "sn_ml_kem_encapsulate",
      "sn_ml_kem_public",
      "sn_x25519_derive",
      "sn_x25519_public",
    ],
  },
  {
    name: "NativiumWebP",
    crate: "nativium-webp",
    directory: "webp",
    frameworks: [],
    exports: ["sn_webp_encode", "sn_webp_free"],
  },
];

async function buildUnits(units: ReadonlyArray<string>): Promise<void> {
  for (const unit of UNITS) {
    if (!units.includes(unit.name)) continue;
    if (unit.crate === "nativium-recorder")
      await buildCodecs(SLICES.map((slice) => slice.angle));
    const library = `lib${unit.crate.replaceAll("-", "_")}.a`;
    for (const slice of SLICES)
      run("cargo", [
        "build",
        "-p",
        unit.crate,
        ...hostFeatures([unit.crate]),
        "--release",
        "--target",
        slice.rust,
      ]);
    const crate = path.join(root, "crates", unit.directory);
    didPackage(
      path.join(frameworks, `${unit.name}.xcframework`),
      [
        path.join(crate, "include"),
        path.join(crate, "cpp"),
        path.join(root, "crates", "core", "include"),
        ...SLICES.map((slice) =>
          path.join(root, "target", slice.rust, "release", library),
        ),
        ...hermesInputs(),
        ...frameworkInputs(),
      ],
      packagingNotes(),
      () => {
        const scratch = mkdtempSync(path.join(tmpdir(), `${unit.crate}-`));
        const built = SLICES.map((slice) => {
          const framework = path.join(
            scratch,
            slice.angle,
            `${unit.name}.framework`,
          );
          mkdirSync(framework, { recursive: true });
          const sdk = execFileSync(
            "xcrun",
            ["--sdk", slice.sdk, "--show-sdk-path"],
            { encoding: "utf8" },
          ).trim();
          const source = path.join(
            crate,
            "cpp",
            `nativium_${unit.directory}_unit.cpp`,
          );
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
            ...(existsSync(source)
              ? [
                  "-I",
                  path.join(crate, "include"),
                  "-I",
                  path.join(root, "crates", "core", "include"),
                  "-I",
                  path.join(hermes, "include"),
                  "-F",
                  path.join(frameworks, "hermesvm.xcframework", slice.hermes),
                  "-framework",
                  "hermesvm",
                  source,
                ]
              : []),
            ...unit.frameworks.flatMap((name) => ["-framework", name]),
            path.join(root, "target", slice.rust, "release", library),
            "-Wl,-dead_strip",
            ...unit.exports.map((name) => `-Wl,-exported_symbol,_${name}`),
            "-install_name",
            `@rpath/${unit.name}.framework/${unit.name}`,
            "-o",
            path.join(framework, unit.name),
          ]);
          run("strip", ["-x", path.join(framework, unit.name)]);
          writeFileSync(
            path.join(framework, "Info.plist"),
            frameworkInfo(
              unit.name,
              slice.sdk === "iphoneos" ? "iPhoneOS" : "iPhoneSimulator",
            ),
          );
          return framework;
        });
        xcframework(unit.name, built);
        rmSync(scratch, { recursive: true, force: true });
      },
    );
  }
}

export async function prepareFrameworks(
  units: ReadonlyArray<string>,
): Promise<void> {
  mkdirSync(frameworks, { recursive: true });
  installHermes();
  buildCore();
  buildGL();
  buildWasm(units);
  await buildUnits(units);
  await buildGPU(units);
  buildWebRTC(units);
}
