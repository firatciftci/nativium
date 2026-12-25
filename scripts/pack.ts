import { cpSync, existsSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import process from "node:process";
import { forgetMovedBuild } from "#cli/android";
import { run } from "#cli/hosts";
import { OPTIONAL_UNITS } from "#cli/ios";
import { writeHostSpecs } from "#cli/specs";
import { platform } from "#core/platform";
import { prepareFrameworks } from "./ios-frameworks.ts";
import { buildHost } from "./ios-host.ts";
import { writeHostLicenses } from "./licenses.ts";
import {
  bindingPackage,
  BINDINGS,
  buildSource,
  emptyPack,
  HOSTS,
  NATIVE,
  packPlan,
  read,
  root,
  SOURCES,
  versionsOf,
} from "./pack-sources.ts";
import { hasWebRTC } from "./webrtc/unit.ts";

const { out, only } = packPlan(process.argv.slice(2));
const isForWindows = only === "windows";
const isForThisMac = only === "mac";
const PREBUILT = new Set(["win32-arm64-msvc", "win32-x64-msvc"]);
const PACKED = isForWindows
  ? BINDINGS.filter((name) => PREBUILT.has(name))
  : isForThisMac
    ? [platform]
    : BINDINGS;
const ANGLE = {
  "ios-arm64": "libGLESv2.framework",
  "iossim-arm64": "libGLESv2.framework",
  "android-arm64": "libGLESv2_angle.so",
  "android-x64": "libGLESv2_angle.so",
};
const COMPILERS = [
  "osx-bin/hermesc",
  "linux64-bin/hermesc",
  "win64-bin/hermesc.exe",
  "win-arm64-bin/hermesc.exe",
].filter((compiler) => !isForWindows || compiler.startsWith("win"));
const SKIPPED = new Set(
  isForWindows ? [path.join(root, "hosts", "ios", "Frameworks")] : [],
);
const versions = versionsOf([...SOURCES, ...NATIVE]);

function checkLibraries(): void {
  const cache = path.join(homedir(), ".cache", "nativium", "gpu");
  for (const [slice, library] of Object.entries(ANGLE)) {
    if (!existsSync(path.join(cache, slice, library)))
      throw new Error(
        `ANGLE isn't built for ${slice}, so the packages would have no WebGL; run pnpm gpu:angle ${slice}`,
      );
    if (!hasWebRTC(slice))
      throw new Error(
        `libwebrtc isn't built for ${slice}, so the packages would have no RTCPeerConnection; run pnpm webrtc:build ${slice}`,
      );
  }
}

function pack(directory: string): void {
  const entries = read(directory).files ?? [];
  for (const entry of entries) {
    const file = path.join(directory, entry);
    if (!existsSync(file) && !SKIPPED.has(file))
      throw new Error(`${file} is missing from the package`);
  }
  const license = path.join(directory, "LICENSE");
  const isCopied = !existsSync(license);
  if (isCopied) cpSync(path.join(root, "LICENSE"), license);
  try {
    run("pnpm", ["pack", "--pack-destination", out], directory);
  } finally {
    if (isCopied) rmSync(license);
  }
}

for (const name of ["NATIVIUM_IOS_SDK", "ORG_GRADLE_PROJECT_nativiumAbis"])
  if (process.env[name] != null)
    throw new Error(
      `${name} is "${process.env[name]}", which would leave targets out of the packages; unset it`,
    );
if (!isForWindows) checkLibraries();
writeHostSpecs(root);
if (!isForWindows) {
  run(
    "node",
    [
      "scripts/build-node.ts",
      "--release",
      ...(isForThisMac ? [] : BINDINGS.filter((name) => !PREBUILT.has(name))),
    ],
    root,
  );
  run(process.execPath, ["scripts/hermes.ts", "install"], root);
  await prepareFrameworks([...OPTIONAL_UNITS]);
  buildHost();
}
for (const compiler of COMPILERS)
  if (!existsSync(path.join(root, "packages", "cli", "hermesc", compiler)))
    throw new Error(
      `packages/cli/hermesc/${compiler} is missing; run pnpm hermes on a Mac`,
    );
const android = path.join(root, "hosts", "android");
rmSync(path.join(android, "maven"), { recursive: true, force: true });
forgetMovedBuild(android);
run(
  path.join(android, process.platform === "win32" ? "gradlew.bat" : "gradlew"),
  [
    "-p",
    android,
    "publishReleasePublicationToPackageRepository",
    "--no-daemon",
    "--quiet",
  ],
  root,
);
cpSync(
  path.join(android, "hermes", "com"),
  path.join(android, "maven", "com"),
  { recursive: true },
);
writeHostLicenses();
emptyPack(out);
for (const directory of [
  ...SOURCES.map((directory) => {
    const dist = path.join(directory, "dist");
    buildSource(directory, dist, versions);
    return dist;
  }),
  ...HOSTS,
  ...PACKED.map((name) => bindingPackage(name)),
])
  pack(directory);
