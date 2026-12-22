import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { forgetMovedBuild } from "#cli/android";
import { run } from "#cli/hosts";
import { writeHostSpecs } from "#cli/specs";
import { prepareFrameworks } from "./ios-frameworks.ts";
import { buildHost } from "./ios-host.ts";
import { writeHostLicenses } from "./licenses.ts";
import {
  BINDINGS,
  buildSource,
  NATIVE,
  read,
  root,
  versionsOf,
} from "./pack-sources.ts";

const args = process.argv.slice(2);
const isForWindows = args.includes("--for=windows");
const out = path.resolve(
  args.find((arg) => !arg.startsWith("--")) ??
    path.join(root, "dist", "packages"),
);
const PREBUILT = new Set(["win32-arm64-msvc", "win32-x64-msvc"]);
const COMPILERS = [
  "osx-bin/hermesc",
  "linux64-bin/hermesc",
  "win64-bin/hermesc.exe",
  "win-arm64-bin/hermesc.exe",
].filter((compiler) => !isForWindows || compiler.startsWith("win"));
const SKIPPED = new Set(
  isForWindows
    ? [
        path.join(root, "hosts", "ios", "Frameworks"),
        ...BINDINGS.filter((name) => !PREBUILT.has(name)).flatMap((name) =>
          ["nativium.node", "nativium-gpu.node"].map((file) =>
            path.join(root, "crates", "node", "npm", name, file),
          ),
        ),
      ]
    : [],
);
const SOURCES = [
  "core",
  "vite",
  "svelte",
  "sveltekit",
  "ui",
  "cli",
  "create",
].map((name) => path.join(root, "packages", name));
const versions = versionsOf([...SOURCES, ...NATIVE]);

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
writeHostSpecs(root);
if (!isForWindows) {
  run(
    "node",
    [
      "scripts/build-node.ts",
      "--release",
      ...BINDINGS.filter((name) => !PREBUILT.has(name)),
    ],
    root,
  );
  run(process.execPath, ["scripts/hermes.ts", "install"], root);
  await prepareFrameworks([
    "NativiumAudio",
    "NativiumGPU",
    "NativiumRecorder",
    "NativiumSubtle",
    "NativiumWasm",
    "NativiumWebP",
  ]);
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
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const directory of [
  ...SOURCES.map((directory) => {
    const dist = path.join(directory, "dist");
    buildSource(directory, dist, versions);
    return dist;
  }),
  ...NATIVE,
])
  pack(directory);
