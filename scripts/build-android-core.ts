import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { buildCodecs } from "./build-codecs.ts";
import { HERMES_COMMIT } from "./hermes.ts";

const PACKAGE_FLAG = "--package=";
const JSI_ONLY = "--jsi-only";
const argv = process.argv.slice(2);
const isJSIOnly = argv.includes(JSI_ONLY);
const crate =
  argv
    .find((arg) => arg.startsWith(PACKAGE_FLAG))
    ?.slice(PACKAGE_FLAG.length) ?? "nativium-core";
const [outDir, hermesVersion, ...abis] = argv.filter(
  (arg) => !arg.startsWith(PACKAGE_FLAG) && arg !== JSI_ONLY,
);
if (outDir == null || hermesVersion == null || abis.length === 0) {
  throw new Error(
    "usage: node scripts/build-android-core.ts [--package=<crate> | --jsi-only] <out-dir> <hermes-version> <abi...>",
  );
}
const library = `lib${crate.replaceAll("-", "_")}.a`;
const UNWINDING = new Set([
  "nativium-audio",
  "nativium-wasm",
  "nativium-recorder",
]);
const FEATURES: Record<string, Array<string>> = {
  "nativium-audio": ["--features", "device"],
};
const profile = UNWINDING.has(crate) ? "release" : "mobile";

const TRIPLES: Record<string, string> = {
  "arm64-v8a": "aarch64-linux-android",
  x86_64: "x86_64-linux-android",
};
const root = path.resolve(import.meta.dirname, "..");
const ndk = process.env.ANDROID_NDK_ROOT;
if (ndk == null) throw new Error("ANDROID_NDK_ROOT is not set");
const isWindows = process.platform === "win32";
const host = isWindows ? "windows" : process.platform;
const bin = path.join(ndk, "toolchains/llvm/prebuilt", `${host}-x86_64`, "bin");
const api = 28;

const triples = abis.map((abi) => {
  const triple = TRIPLES[abi];
  if (triple == null) throw new Error(`unsupported ABI ${abi}`);
  return triple;
});
const installed = new Set(
  execFileSync("rustup", ["target", "list", "--installed"], {
    encoding: "utf8",
  }).split(/\r?\n/),
);
const missing = triples.filter((triple) => !installed.has(triple));
if (!isJSIOnly && missing.length > 0)
  execFileSync("rustup", ["target", "add", ...missing], { stdio: "inherit" });

const built = isJSIOnly ? [] : [...abis.entries()];
if (crate === "nativium-recorder")
  await buildCodecs(abis.map((abi) => `android-${abi}`));
for (const [index, abi] of built) {
  const triple = triples[index] ?? "";
  const variable = triple.toUpperCase().replaceAll("-", "_");
  const clang = path.join(
    bin,
    `${triple}${api}-clang${isWindows ? ".cmd" : ""}`,
  );
  execFileSync(
    "cargo",
    [
      "build",
      "-p",
      crate,
      ...(FEATURES[crate] ?? []),
      "--profile",
      profile,
      "--target",
      triple,
    ],
    {
      cwd: root,
      stdio: "inherit",
      env: {
        ...process.env,
        [`CARGO_TARGET_${variable}_LINKER`]: clang,
        ...(!UNWINDING.has(crate) && {
          [`CARGO_TARGET_${variable}_RUSTFLAGS`]:
            "-C force-unwind-tables=no -C force-frame-pointers=yes",
        }),
        [`CC_${triple.replaceAll("-", "_")}`]: clang,
        [`AR_${triple.replaceAll("-", "_")}`]: path.join(
          bin,
          `llvm-ar${isWindows ? ".exe" : ""}`,
        ),
      },
    },
  );
  mkdirSync(path.join(outDir, abi), { recursive: true });
  copyFileSync(
    path.join(root, "target", triple, profile, library),
    path.join(outDir, abi, library),
  );
}

const jsiDir = path.join(outDir, "jsi", hermesVersion, "jsi");
const files = [
  "jsi.h",
  "jsi-inl.h",
  "jsi.cpp",
  "hermes-interfaces.h",
  "instrumentation.h",
];
mkdirSync(jsiDir, { recursive: true });
for (const file of files) {
  const target = path.join(jsiDir, file);
  if (existsSync(target)) continue;
  const url = `https://raw.githubusercontent.com/facebook/hermes/${HERMES_COMMIT}/API/jsi/jsi/${file}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  writeFileSync(target, Buffer.from(await response.arrayBuffer()));
}
