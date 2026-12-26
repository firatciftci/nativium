import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { lockDirectory } from "#cli/hosts";

const [outDir, ...abis] = process.argv.slice(2);
if (outDir == null || abis.length === 0)
  throw new Error(
    "usage: node scripts/build-android-decoders.ts <out-dir> <abi...>",
  );

const ndk = process.env.ANDROID_NDK_ROOT;
if (ndk == null) throw new Error("ANDROID_NDK_ROOT is not set");

const LIBVPX = "1.17.0";
const DAV1D = "1.5.5";
const CPU_FEATURES = "0.11.0";
const MEDIA3 = "1.11.1";
const MEDIA3_COMMIT = "8c6678b657ede1e7883fc164ef73ed483c7796c3";
const MESON = "1.12.1";
const bin = path.join(
  ndk,
  "toolchains/llvm/prebuilt",
  `${process.platform}-x86_64`,
  "bin",
);
const api = 28;
const BUILD = 2;
const jobs = String(Math.min(os.availableParallelism(), 8));

const TARGETS: Record<
  string,
  { triple: string; family: string; vpx: Array<string>; asm: boolean }
> = {
  "arm64-v8a": {
    triple: "aarch64-linux-android",
    family: "aarch64",
    vpx: ["--target=arm64-android-gcc"],
    asm: true,
  },
  x86_64: {
    triple: "x86_64-linux-android",
    family: "x86_64",
    vpx: ["--target=generic-gnu", "--enable-pic"],
    asm: false,
  },
};

const MEDIA3_FILES = [
  "decoder_vp9/src/main/java/androidx/media3/decoder/vp9/LibvpxVideoRenderer.java",
  "decoder_vp9/src/main/java/androidx/media3/decoder/vp9/VpxDecoder.java",
  "decoder_vp9/src/main/java/androidx/media3/decoder/vp9/VpxDecoderException.java",
  "decoder_vp9/src/main/java/androidx/media3/decoder/vp9/VpxLibrary.java",
  "decoder_vp9/src/main/java/androidx/media3/decoder/vp9/package-info.java",
  "decoder_vp9/src/main/jni/vpx_jni.cc",
  "decoder_av1/src/main/java/androidx/media3/decoder/av1/Dav1dDecoder.java",
  "decoder_av1/src/main/java/androidx/media3/decoder/av1/Dav1dDecoderException.java",
  "decoder_av1/src/main/java/androidx/media3/decoder/av1/Dav1dLibrary.java",
  "decoder_av1/src/main/java/androidx/media3/decoder/av1/Libdav1dVideoRenderer.java",
  "decoder_av1/src/main/java/androidx/media3/decoder/av1/package-info.java",
  "decoder_av1/src/main/jni/dav1d_jni.cc",
  "decoder_av1/src/main/jni/cpu_info.cc",
  "decoder_av1/src/main/jni/cpu_info.h",
];

const cache = path.join(
  os.homedir(),
  ".cache",
  "nativium",
  "decoders",
  `vpx${LIBVPX}-dav1d${DAV1D}-ndk${path.basename(ndk)}-${BUILD}`,
);
const sources = path.join(
  os.homedir(),
  ".cache",
  "nativium",
  "decoders",
  "src",
);

mkdirSync(path.dirname(cache), { recursive: true });
process.on("exit", lockDirectory(path.dirname(cache)));

async function download(url: string): Promise<Buffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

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
  const archive = `${partial}.tar`;
  const bytes = await download(url);
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== sha256)
    throw new Error(`${url}: SHA-256 ${digest}, expected ${sha256}`);
  writeFileSync(archive, bytes);
  execFileSync(
    "tar",
    ["-xf", `../${path.basename(archive)}`, "--strip-components=1"],
    { cwd: partial },
  );
  rmSync(archive);
  cpSync(partial, directory, { recursive: true });
  rmSync(partial, { recursive: true });
  return directory;
}

const cpuFeatures = await unpack(
  `cpu_features-${CPU_FEATURES}`,
  `https://github.com/google/cpu_features/archive/refs/tags/v${CPU_FEATURES}.tar.gz`,
  "ab2463f2d38fcaff1ce806be8e4c91333449931f5e02009d543b2569a3fa471a",
);
const media3 = path.join(sources, `media3-${MEDIA3}`);
for (const file of MEDIA3_FILES) {
  const target = path.join(media3, file);
  if (existsSync(target)) continue;
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(
    target,
    await download(
      `https://raw.githubusercontent.com/androidx/media/${MEDIA3_COMMIT}/libraries/${file}`,
    ),
  );
}
const media3License = path.join(media3, "LICENSE");
if (!existsSync(media3License))
  writeFileSync(
    media3License,
    await download(
      `https://raw.githubusercontent.com/androidx/media/${MEDIA3_COMMIT}/LICENSE`,
    ),
  );

const libvpx = {
  name: `libvpx-${LIBVPX}`,
  licenses: ["LICENSE", "PATENTS"],
  unpack: async () =>
    unpack(
      `libvpx-${LIBVPX}`,
      `https://github.com/webmproject/libvpx/archive/refs/tags/v${LIBVPX}.tar.gz`,
      "1020f184046187baa2985dbde38e0691f49c44088bca7a1842b0236c6081dc0a",
    ),
};
const dav1d = {
  name: `dav1d-${DAV1D}`,
  licenses: ["COPYING"],
  unpack: async () =>
    unpack(
      `dav1d-${DAV1D}`,
      `https://downloads.videolan.org/pub/videolan/dav1d/${DAV1D}/dav1d-${DAV1D}.tar.xz`,
      "ca96b1d0ba3f01f55de7231d775892b64994ba061aaeeaaa4f662a390b3abf9e",
    ),
};

for (const abi of abis) {
  const target = TARGETS[abi];
  if (target == null) throw new Error(`unsupported ABI ${abi}`);
  const clang = path.join(bin, `${target.triple}${api}-clang`);
  const tools = {
    CC: clang,
    CXX: `${clang}++`,
    LD: clang,
    AS: clang,
    AR: path.join(bin, "llvm-ar"),
    NM: path.join(bin, "llvm-nm"),
    STRIP: path.join(bin, "llvm-strip"),
    RANLIB: path.join(bin, "llvm-ranlib"),
  };
  const prefix = path.join(cache, abi);
  for (const { name, licenses, unpack: fetchSource } of [libvpx, dav1d])
    for (const license of licenses) {
      const file = path.join(prefix, "licenses", name, license);
      if (!existsSync(file))
        cpSync(path.join(await fetchSource(), license), file);
    }

  if (!existsSync(path.join(prefix, "lib", "libvpx.a"))) {
    const build = path.join(cache, "build", `libvpx-${abi}`);
    rmSync(build, { recursive: true, force: true });
    mkdirSync(build, { recursive: true });
    const env = { ...process.env, ...tools, CROSS: "" };
    execFileSync(
      path.join(await libvpx.unpack(), "configure"),
      [
        ...target.vpx,
        "--disable-examples",
        "--disable-tools",
        "--disable-docs",
        "--disable-unit-tests",
        "--disable-install-bins",
        "--disable-install-srcs",
        "--disable-vp8",
        "--disable-vp9-encoder",
        "--disable-webm-io",
        "--disable-libyuv",
        "--enable-vp9-highbitdepth",
        "--enable-runtime-cpu-detect",
        "--enable-pic",
      ],
      { cwd: build, stdio: "inherit", env },
    );
    execFileSync("make", [`-j${jobs}`, `DIST_DIR=${prefix}`, "install"], {
      cwd: build,
      stdio: "inherit",
      env,
    });
  }

  if (existsSync(path.join(prefix, "lib", "libdav1d.a"))) continue;
  const build = path.join(cache, "build", `dav1d-${abi}`);
  rmSync(build, { recursive: true, force: true });
  mkdirSync(build, { recursive: true });
  const crossFile = path.join(build, "cross.meson");
  writeFileSync(
    crossFile,
    [
      "[binaries]",
      `c = '${tools.CC}'`,
      `cpp = '${tools.CXX}'`,
      `ar = '${tools.AR}'`,
      `strip = '${tools.STRIP}'`,
      "",
      "[host_machine]",
      "system = 'android'",
      `cpu_family = '${target.family}'`,
      `cpu = '${target.family}'`,
      "endian = 'little'",
      "",
    ].join("\n"),
  );
  execFileSync(
    "uvx",
    [
      `meson@${MESON}`,
      "setup",
      build,
      await dav1d.unpack(),
      `--cross-file=${crossFile}`,
      `--prefix=${prefix}`,
      "--libdir=lib",
      "--buildtype=release",
      "--default-library=static",
      "-Denable_tools=false",
      "-Denable_tests=false",
      "-Denable_examples=false",
      `-Denable_asm=${target.asm}`,
    ],
    { stdio: "inherit" },
  );
  execFileSync("ninja", ["-C", build, "install"], { stdio: "inherit" });
}

const out = path.join(outDir, "decoders");
const licenses = path.join(out, "licenses");
rmSync(licenses, { recursive: true, force: true });
for (const abi of abis) {
  cpSync(path.join(cache, abi), path.join(out, abi), { recursive: true });
  cpSync(path.join(cache, abi, "licenses"), licenses, { recursive: true });
}
for (const source of [cpuFeatures, media3])
  cpSync(
    path.join(source, "LICENSE"),
    path.join(licenses, path.basename(source), "LICENSE"),
  );
cpSync(cpuFeatures, path.join(out, "cpu_features"), { recursive: true });
cpSync(media3, path.join(out, "media3"), { recursive: true });
