import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, expect, it } from "vitest";
import type { License } from "#core/native/output";
import {
  copiedNotices,
  directoryLicense,
  libraryDirectories,
  mergeNotices,
  readNotices,
} from "./gn-licenses.ts";
import { ANGLE_REVISION } from "./gpu/build-angle.ts";
import { hermesLicenses } from "./hermes-licenses.ts";

const COMPONENTS: Record<string, Array<string>> = {
  "angle-android": [
    "angle",
    "Abseil",
    "buildtools",
    "Chromium base:: helper Classes",
    "cpu_features",
    "FideltyFX Single Pass Downsampler",
    "Granite",
    "Khronos API headers",
    "libc++",
    "libc++abi",
    "libunwind",
    "llvm-libc",
    "Perfetto",
    "SPIR-V Headers",
    "SPIR-V Tools",
    "V8",
    "Volk Meta loader for Vulkan API",
    "Vulkan API headers",
    "VulkanMemoryAllocator",
    "xxHash",
    "zlib",
  ],
  "angle-ios": [
    "angle",
    "Abseil",
    "astc-encoder",
    "Chromium base:: helper Classes",
    "Khronos API headers",
    "libc++",
    "llvm-libc",
    "Perfetto",
    "V8",
    "Volk Meta loader for Vulkan API",
    "Vulkan API headers",
    "xxHash",
    "zlib",
  ],
  "dawn-android": [
    "dawn",
    "abseil-cpp",
    "egl-registry",
    "opengl-registry",
    "spirv-headers",
    "spirv-tools",
    "vulkan-headers",
    "vulkan-utility-libraries",
  ],
  "dawn-ios": ["dawn", "abseil-cpp"],
  hermes: [
    "hermes",
    "llvh",
    "llvh ConvertUTF",
    "llvh regex",
    "llvh strlcpy",
    "libc++ regex",
    "dtoa",
    "dragonbox",
    "fast_float",
    "boost",
    "zip and miniz",
    "icu",
    "es-iterator-helpers",
    "math-sum-precise",
    "libc++",
    "libc++abi",
    "libunwind",
    "musl",
    "mingw-w64",
  ],
  "libwebrtc-android": [
    "libwebrtc",
    "Abseil",
    "Alliance for Open Media Video Codec",
    "BoringSSL",
    "cpu_features",
    "fastfeat",
    "fft",
    "Fiat-Crypto: Synthesizing Correct-by-Construction Code for Cryptographic Primitives",
    "General Purpose FFT (Fast Fourier/Cosine/Sine Transform) Package",
    "In line A-law and u-law conversion routines",
    "JNI Zero",
    "libcxx",
    "libdav1d",
    "libjpeg-turbo",
    "libsrtp",
    "libvpx",
    "libyuv",
    "opus",
    "Perfetto",
    "PFFFT: a pretty fast FFT.",
    "Recurrent neural network for audio noise reduction",
    "Sframe",
    "spl sqrt floor",
    "The ITU G.722 codec, encode and decode part.",
  ],
  "libwebrtc-ios": [
    "libwebrtc",
    "Abseil",
    "Alliance for Open Media Video Codec",
    "BoringSSL",
    "fastfeat",
    "fft",
    "Fiat-Crypto: Synthesizing Correct-by-Construction Code for Cryptographic Primitives",
    "General Purpose FFT (Fast Fourier/Cosine/Sine Transform) Package",
    "In line A-law and u-law conversion routines",
    "libcxx",
    "libdav1d",
    "libsrtp",
    "libvpx",
    "libyuv",
    "opus",
    "Perfetto",
    "PFFFT: a pretty fast FFT.",
    "Recurrent neural network for audio noise reduction",
    "Sframe",
    "spl sqrt floor",
    "The ITU G.722 codec, encode and decode part.",
  ],
};
const src = mkdtempSync(path.join(tmpdir(), "nativium-gn-licenses-"));

afterAll(() => {
  rmSync(src, { recursive: true, force: true });
});

function file(relative: string, text: string): void {
  mkdirSync(path.dirname(path.join(src, relative)), { recursive: true });
  writeFileSync(path.join(src, relative), text);
}

function license(name: string, version = "", text = ""): License {
  return { name, version, identifier: "MIT", text };
}

it("finds the libraries that the compiled sources come from, in the project's own tree too", () => {
  file("LICENSE", "The project");
  file("src/common/hash.cc", "");
  file("vulkan/shaders/gen/decode.comp.inc", "");
  file(
    "src/common/third_party/xxhash/README.chromium",
    "License File: src/LICENSE\n",
  );
  file("src/common/third_party/xxhash/src/LICENSE", "xxHash");
  file(
    "third_party/aom/README.chromium",
    "License File: source/LICENSES/LICENSE\n",
  );
  file("third_party/aom/source/LICENSES/LICENSE", "aom");
  file("third_party/aom/source/COPYING", "aom");
  file("third_party/aom/source/third_party/fastfeat/LICENSE", "fastfeat");
  file(
    "vulkan/shaders/src/third_party/etc/README.chromium",
    "License File: LICENSE\n",
  );
  file("vulkan/shaders/src/third_party/etc/LICENSE", "etc");
  const deps = [
    "//:lib",
    "//:shaders",
    "//:hash",
    "//third_party/aom:aom",
    "//third_party/aom:generate",
    "//third_party/headers:headers",
    "//third_party/protobuf:protoc(//build/toolchain/mac:clang_arm64)",
  ];
  expect(
    libraryDirectories(src, deps, {
      "//:lib": { type: "shared_library", sources: ["//src/common/hash.cc"] },
      "//:shaders": {
        type: "source_set",
        sources: ["//vulkan/shaders/gen/decode.comp.inc", "//out/gen/a.cc"],
      },
      "//:hash": {
        type: "source_set",
        sources: ["//src/common/third_party/xxhash/src/xxhash.c"],
      },
      "//third_party/aom:aom": {
        type: "static_library",
        sources: ["//third_party/aom/source/av1.c"],
        public: ["//third_party/aom/source/third_party/fastfeat/fast.h"],
      },
      "//third_party/aom:generate": {
        type: "action",
        sources: ["//third_party/python/run.py"],
      },
      "//third_party/headers:headers": { type: "group" },
    }),
  ).toEqual([
    "src/common/third_party/xxhash",
    "third_party/aom",
    "third_party/aom/source/third_party/fastfeat",
    "third_party/headers",
    "vulkan/shaders/src/third_party/etc",
  ]);
});

it("keeps every component of the libraries whose notices are written in another checkout", () => {
  const directory = path.join(import.meta.dirname, "licenses");
  const files = readdirSync(directory).filter(
    (name) => name.endsWith(".json") && name !== "angle-copied.json",
  );
  const listed = files.map((name) => {
    const parsed = JSON.parse(
      readFileSync(path.join(directory, name), "utf8"),
    ) as Array<License> | Record<"hermes" | "toolchain", Array<License>>;
    const licenses = Array.isArray(parsed)
      ? parsed
      : [...parsed.hermes, ...parsed.toolchain];
    for (const { text } of licenses) expect(text).not.toBe("");
    return [path.basename(name, ".json"), licenses.map((item) => item.name)];
  });
  expect(Object.fromEntries(listed)).toEqual(COMPONENTS);
});

it("keeps what another target of the same revision links, and nothing of another revision", () => {
  const arm = [license("angle", "1"), license("neon"), license("zlib", "1")];
  const x64 = [license("angle", "1", "text \n"), license("sse")];
  expect(mergeNotices(arm, x64).map(({ name }) => name)).toEqual([
    "angle",
    "neon",
    "sse",
    "zlib",
  ]);
  expect(mergeNotices(arm, x64)[0]?.text).toBe("text");
  expect(mergeNotices(arm, [license("angle", "2"), license("sse")])).toEqual([
    license("angle", "2"),
    license("sse"),
  ]);
});

it("lists the V8 and Khronos files that ANGLE keeps among its own", () => {
  const copied = copiedNotices("angle");
  expect(copied.map(({ name }) => name)).toEqual(["Khronos API headers", "V8"]);
  for (const platform of ["android", "ios"])
    expect(readNotices("angle", platform, ANGLE_REVISION)).toEqual(
      expect.arrayContaining(copied),
    );
});

it("reads each library's license from its README.chromium", () => {
  file(
    "third_party/abseil-cpp/README.chromium",
    "Name: Abseil\nURL: https://github.com/abseil/abseil-cpp\nVersion: N/A\nRevision: 0d9c2fc7\nLicense: Apache-2.0\nLicense File: LICENSE\nShipped: yes\n",
  );
  file(
    "third_party/abseil-cpp/LICENSE",
    "Apache License\nVersion 2.0, January 2004\n",
  );
  file(
    "third_party/libvpx/README.chromium",
    "Name: libvpx\nVersion: 1.17.0\nLicense: BSD-3-Clause\nLicense File: source/libvpx/LICENSE, source/libvpx/PATENTS\n",
  );
  file(
    "third_party/libvpx/source/libvpx/LICENSE",
    "Copyright (c) 2010, The WebM Project authors.",
  );
  file(
    "third_party/libvpx/source/libvpx/PATENTS",
    "Additional IP Rights Grant (Patents)",
  );
  file(
    "third_party/test_fonts/README.chromium",
    "Name: test fonts\nLicense File: NOT_SHIPPED\n",
  );
  file("third_party/pffft/LICENSE", "Copyright (c) 2013 Julien Pommier");
  file("third_party/libc++/src/LICENSE.TXT", "The LLVM Project");
  file("third_party/nothing/BUILD.gn", "");
  expect(directoryLicense(src, "third_party/abseil-cpp")).toEqual({
    name: "Abseil",
    version: "N/A",
    identifier: "Apache-2.0",
    text: "Apache License\nVersion 2.0, January 2004",
  });
  expect(directoryLicense(src, "third_party/libvpx")?.text).toBe(
    "Copyright (c) 2010, The WebM Project authors.\n\nAdditional IP Rights Grant (Patents)",
  );
  expect(directoryLicense(src, "third_party/test_fonts")).toBeNull();
  expect(directoryLicense(src, "third_party/pffft")).toMatchObject({
    name: "pffft",
    identifier: "NOASSERTION",
  });
  for (const directory of ["third_party/libc++", "third_party/libc++/src"])
    expect(directoryLicense(src, directory)).toMatchObject({
      name: "libc++",
      text: "The LLVM Project",
    });
  expect(() => directoryLicense(src, "third_party/libunwind")).toThrow(
    "isn't in the checkout",
  );
  expect(() => directoryLicense(src, "third_party/nothing")).toThrow(
    "third_party/nothing has no license file",
  );
});

it("refuses the notices of another revision", () => {
  expect(() => readNotices("angle", "ios", "1")).toThrow("not 1; write it");
  expect(() => hermesLicenses("1")).toThrow("not 1; write it");
});
