import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { lockDirectory } from "#cli/hosts";
import { cFlags, cmakeCFlags } from "./local-paths.ts";

const LIBVPX = "1.17.0";
const OPUS = "1.6.1";
const AOM = "3.15.3";
const BUILD = 3;
const IOS_MIN = "26.0";
const ANDROID_API = 28;
const NDK = "30.0.16248370";

type Slice = {
  vpx: Array<string>;
  opus: boolean;
  cflags?: Array<string>;
  sdk?: string;
  aom?: Array<string>;
  android?: { triple: string; abi: string };
};

const VPX_COMMON = [
  "--disable-examples",
  "--disable-tools",
  "--disable-docs",
  "--disable-unit-tests",
  "--disable-install-bins",
  "--disable-install-srcs",
  "--disable-decode-perf-tests",
  "--disable-encode-perf-tests",
  "--disable-vp8-decoder",
  "--disable-vp9-decoder",
  "--disable-webm-io",
  "--disable-libyuv",
  "--enable-realtime-only",
  "--enable-pic",
];

const SLICES: Record<string, Slice> = {
  "darwin-arm64": {
    vpx: ["--target=arm64-darwin24-gcc", "--enable-runtime-cpu-detect"],
    opus: true,
  },
  "ios-arm64": {
    vpx: ["--target=arm64-darwin-gcc", "--enable-runtime-cpu-detect"],
    opus: false,
    cflags: [`-miphoneos-version-min=${IOS_MIN}`],
    sdk: "iphoneos",
  },
  "iossim-arm64": {
    vpx: ["--target=arm64-darwin24-gcc", "--enable-runtime-cpu-detect"],
    opus: false,
    cflags: [`-target`, `arm64-apple-ios${IOS_MIN}-simulator`],
    sdk: "iphonesimulator",
  },
  "android-arm64-v8a": {
    vpx: ["--target=arm64-android-gcc", "--enable-runtime-cpu-detect"],
    opus: true,
    android: { triple: "aarch64-linux-android", abi: "arm64-v8a" },
  },
  "android-x86_64": {
    vpx: ["--target=generic-gnu"],
    opus: true,
    android: { triple: "x86_64-linux-android", abi: "x86_64" },
    aom: ["-DAOM_TARGET_CPU=generic"],
  },
  "linux-x64": {
    vpx: ["--target=generic-gnu"],
    opus: true,
    aom: ["-DAOM_TARGET_CPU=generic"],
  },
  "linux-arm64": {
    vpx: ["--target=arm64-linux-gcc", "--enable-runtime-cpu-detect"],
    opus: true,
  },
};

export const CODECS = path.join(
  os.homedir(),
  ".cache",
  "nativium",
  "codecs",
  `vpx${LIBVPX}-opus${OPUS}-aom${AOM}-${BUILD}`,
);

export function codecsDir(slice: string): string {
  return path.join(CODECS, slice);
}

export function hostSlice(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string | null {
  if (platform !== "darwin" && platform !== "linux") return null;
  return `${platform}-${arch === "arm64" ? "arm64" : "x64"}`;
}

const sources = path.join(CODECS, "src");
const jobs = String(Math.min(os.availableParallelism(), 8));

async function unpack(
  name: string,
  url: string,
  sha256: string,
): Promise<string> {
  const directory = path.join(sources, name);
  if (existsSync(directory)) return directory;
  const partial = `${directory}.partial`;
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial, { recursive: true });
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== sha256)
    throw new Error(`${url}: SHA-256 ${digest}, expected ${sha256}`);
  const archive = `${partial}.tar`;
  writeFileSync(archive, bytes);
  execFileSync(
    "tar",
    [
      "-xf",
      path.basename(archive),
      "-C",
      path.basename(partial),
      "--strip-components=1",
    ],
    { cwd: path.dirname(partial) },
  );
  rmSync(archive);
  cpSync(partial, directory, { recursive: true });
  rmSync(partial, { recursive: true });
  return directory;
}

function ndkRoot(): string {
  return (
    process.env.ANDROID_NDK_ROOT ??
    path.join(
      process.env.ANDROID_HOME ??
        path.join(os.homedir(), "Library/Android/sdk"),
      "ndk",
      NDK,
    )
  );
}

function androidTools(triple: string): Record<string, string> {
  const bin = path.join(
    ndkRoot(),
    "toolchains/llvm/prebuilt",
    `${process.platform}-x86_64`,
    "bin",
  );
  const clang = path.join(bin, `${triple}${ANDROID_API}-clang`);
  return {
    CC: clang,
    CXX: `${clang}++`,
    LD: clang,
    AS: clang,
    AR: path.join(bin, "llvm-ar"),
    NM: path.join(bin, "llvm-nm"),
    STRIP: path.join(bin, "llvm-strip"),
    RANLIB: path.join(bin, "llvm-ranlib"),
    CROSS: "",
  };
}

function buildVpx(source: string, name: string, slice: Slice): void {
  const prefix = codecsDir(name);
  if (existsSync(path.join(prefix, "lib", "libvpx.a"))) return;
  const build = path.join(CODECS, "build", `libvpx-${name}`);
  rmSync(build, { recursive: true, force: true });
  mkdirSync(build, { recursive: true });
  const env =
    slice.android == null
      ? { ...process.env }
      : { ...process.env, ...androidTools(slice.android.triple) };
  const sysroot =
    slice.sdk == null
      ? []
      : [
          "-isysroot",
          execFileSync("xcrun", ["--sdk", slice.sdk, "--show-sdk-path"], {
            encoding: "utf8",
          }).trim(),
        ];
  const cflags = [...(slice.cflags ?? []), ...sysroot];
  const extra =
    cflags.length === 0 ? [] : [`--extra-cflags=${cflags.join(" ")}`];
  if (cflags.length > 0) env.LDFLAGS = cflags.join(" ");
  execFileSync(
    path.join(source, "configure"),
    [...slice.vpx, ...VPX_COMMON, ...extra],
    { cwd: build, stdio: "inherit", env },
  );
  execFileSync("make", [`-j${jobs}`, `DIST_DIR=${prefix}`, "install"], {
    cwd: build,
    stdio: "inherit",
    env,
  });
  rmSync(build, { recursive: true, force: true });
}

function cmakeFlags(name: string, slice: Slice): Array<string> {
  if (slice.android != null)
    return [
      `-DCMAKE_TOOLCHAIN_FILE=${path.join(ndkRoot(), "build/cmake/android.toolchain.cmake")}`,
      `-DANDROID_ABI=${slice.android.abi}`,
      `-DANDROID_PLATFORM=android-${ANDROID_API}`,
      ...cmakeCFlags(),
    ];
  if (name.startsWith("ios"))
    return [
      "-DCMAKE_SYSTEM_NAME=iOS",
      "-DCMAKE_SYSTEM_PROCESSOR=arm64",
      `-DCMAKE_OSX_SYSROOT=${slice.sdk}`,
      "-DCMAKE_OSX_ARCHITECTURES=arm64",
      `-DCMAKE_OSX_DEPLOYMENT_TARGET=${IOS_MIN}`,
      "-DCMAKE_MACOSX_BUNDLE=OFF",
    ];
  if (name.startsWith("darwin")) return ["-DCMAKE_OSX_ARCHITECTURES=arm64"];
  return [];
}

function cmake(
  source: string,
  name: string,
  slice: Slice,
  library: string,
  flags: Array<string>,
): void {
  const prefix = codecsDir(name);
  if (existsSync(path.join(prefix, "lib", library))) return;
  const build = path.join(CODECS, "build", `${library}-${name}`);
  rmSync(build, { recursive: true, force: true });
  execFileSync(
    "cmake",
    [
      "-S",
      source,
      "-B",
      build,
      "-G",
      "Ninja",
      "-DCMAKE_BUILD_TYPE=Release",
      `-DCMAKE_INSTALL_PREFIX=${prefix}`,
      "-DCMAKE_INSTALL_LIBDIR=lib",
      "-DCMAKE_POSITION_INDEPENDENT_CODE=ON",
      "-DBUILD_SHARED_LIBS=OFF",
      ...cmakeFlags(name, slice),
      ...flags,
    ],
    { stdio: "inherit", env: cmakeEnvironment() },
  );
  execFileSync("cmake", ["--build", build, "--target", "install"], {
    stdio: "inherit",
    env: cmakeEnvironment(),
  });
  rmSync(build, { recursive: true, force: true });
}

function cmakeEnvironment(): NodeJS.ProcessEnv {
  const env = { ...process.env, ...cFlags() };
  const searchPath = process.env.PATH ?? "";
  for (const directory of searchPath.split(path.delimiter))
    if (existsSync(path.join(directory, "cmake"))) return env;
  const root = path.join(
    process.env.ANDROID_HOME ?? path.join(os.homedir(), "Library/Android/sdk"),
    "cmake",
  );
  const versions = existsSync(root)
    ? readdirSync(root).toSorted((a, b) =>
        a.localeCompare(b, undefined, { numeric: true }),
      )
    : [];
  const newest = versions.at(-1);
  if (newest == null) return env;
  return {
    ...env,
    PATH: [path.join(root, newest, "bin"), searchPath].join(path.delimiter),
  };
}

function isBuilt(name: string): boolean {
  const slice = SLICES[name];
  if (slice == null) return false;
  const files = [
    "lib/libvpx.a",
    "lib/libaom.a",
    ...(slice.opus ? ["lib/libopus.a"] : []),
    "PATENTS-libaom",
  ];
  return files.every((file) => existsSync(path.join(codecsDir(name), file)));
}

export async function buildCodecs(names: ReadonlyArray<string>): Promise<void> {
  mkdirSync(CODECS, { recursive: true });
  const release = lockDirectory(CODECS);
  try {
    const missing = names.filter((name) => !isBuilt(name));
    if (missing.length === 0) return;
    const libvpx = await unpack(
      `libvpx-${LIBVPX}`,
      `https://github.com/webmproject/libvpx/archive/refs/tags/v${LIBVPX}.tar.gz`,
      "1020f184046187baa2985dbde38e0691f49c44088bca7a1842b0236c6081dc0a",
    );
    const opus = await unpack(
      `opus-${OPUS}`,
      `https://downloads.xiph.org/releases/opus/opus-${OPUS}.tar.gz`,
      "6ffcb593207be92584df15b32466ed64bbec99109f007c82205f0194572411a1",
    );
    const aom = await unpack(
      `libaom-${AOM}`,
      `https://storage.googleapis.com/aom-releases/libaom-${AOM}.tar.gz`,
      "12c01dc731ed7b5a999e28120b45bf58a002ba3435a4ba2cfbc1e084a27c9c04",
    );
    for (const name of missing) {
      const slice = SLICES[name];
      if (slice == null) throw new Error(`unknown codec slice ${name}`);
      buildVpx(libvpx, name, slice);
      if (slice.opus)
        cmake(opus, name, slice, "libopus.a", [
          "-DOPUS_BUILD_PROGRAMS=OFF",
          "-DOPUS_BUILD_TESTING=OFF",
          "-DOPUS_INSTALL_PKG_CONFIG_MODULE=OFF",
          "-DOPUS_INSTALL_CMAKE_CONFIG_MODULE=OFF",
        ]);
      cmake(aom, name, slice, "libaom.a", [
        "-DCONFIG_AV1_DECODER=0",
        "-DCONFIG_REALTIME_ONLY=1",
        "-DCONFIG_AV1_HIGHBITDEPTH=0",
        "-DCONFIG_WEBM_IO=0",
        "-DENABLE_DOCS=0",
        "-DENABLE_EXAMPLES=0",
        "-DENABLE_TESTS=0",
        "-DENABLE_TESTDATA=0",
        "-DENABLE_TOOLS=0",
        ...(slice.aom ?? []),
      ]);
      for (const [file, from] of [
        ["LICENSE-libvpx", path.join(libvpx, "LICENSE")],
        ["PATENTS-libvpx", path.join(libvpx, "PATENTS")],
        ["COPYING-opus", path.join(opus, "COPYING")],
        ["LICENSE-libaom", path.join(aom, "LICENSE")],
        ["PATENTS-libaom", path.join(aom, "PATENTS")],
      ] as const)
        cpSync(from, path.join(codecsDir(name), file));
    }
  } finally {
    release();
  }
}

if (import.meta.main) {
  const names = process.argv.slice(2);
  const host = hostSlice();
  if (host != null && names.length === 0) names.push(host);
  await buildCodecs(names);
}
