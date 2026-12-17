import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, expect, it } from "vitest";
import { directoryLicense, thirdPartyDirectories } from "./gn-licenses.ts";

const src = mkdtempSync(path.join(tmpdir(), "nativium-gn-licenses-"));

afterAll(() => {
  rmSync(src, { recursive: true, force: true });
});

function file(relative: string, text: string): void {
  mkdirSync(path.dirname(path.join(src, relative)), { recursive: true });
  writeFileSync(path.join(src, relative), text);
}

it("finds the third-party libraries that a target links from gn desc", () => {
  expect(
    thirdPartyDirectories({
      "//:nativium": {
        deps: [
          "//api:libjingle_peerconnection_api",
          "//third_party/abseil-cpp/absl/base:base",
          "//third_party/abseil-cpp:absl",
          "//third_party/libvpx:libvpx",
          "//third_party/swiftshader/third_party/llvm-16.0:swiftshader_llvm",
          "//third_party/protobuf:protoc(//build/toolchain/mac:clang_arm64)",
        ],
      },
      "//third_party/libvpx:libvpx": {
        deps: ["//third_party/libvpx:libvpx_asm"],
      },
    }),
  ).toEqual([
    "third_party/abseil-cpp",
    "third_party/libvpx",
    "third_party/swiftshader/third_party/llvm-16.0",
  ]);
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
  expect(() => directoryLicense(src, "third_party/nothing")).toThrow(
    "third_party/nothing has no license file",
  );
});
