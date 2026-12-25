import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { platform } from "#core/platform";
import { DEPOT_TOOLS, fetchDepotTools } from "#scripts/depot-tools";
import {
  copiedNotices,
  gnNotices,
  NOTICES,
  writeNotices,
} from "#scripts/gn-licenses";

export const ANGLE_REVISION = "13067911ee6f424c65b31ee781791a28c3916569";
const CACHE = path.join(os.homedir(), ".cache", "nativium");
const SOURCE = path.join(CACHE, "gpu-src");
const ANGLE = path.join(SOURCE, "angle");

const COMMON = [
  "is_debug=false",
  "is_component_build=false",
  "symbol_level=0",
  "angle_build_tests=false",
  "build_angle_deqp_tests=false",
  "angle_enable_null=false",
  "angle_enable_wgpu=false",
  "angle_has_frame_capture=false",
  "angle_has_histograms=false",
  "angle_expose_non_conformant_extensions_and_versions=false",
];

type Target = {
  os: "mac" | "ios" | "android" | "linux";
  args: Array<string>;
  outputs: Array<string>;
  copy: (name: string) => boolean;
};

const SWIFTSHADER = [
  "third_party/SwiftShader/src/Vulkan:swiftshader_libvulkan",
  "third_party/SwiftShader/src/Vulkan:icd_file",
];

function ios(environment: string): Target {
  return {
    os: "ios",
    args: [
      'target_os="ios"',
      'target_cpu="arm64"',
      `target_environment="${environment}"`,
      "ios_enable_code_signing=false",
      "angle_enable_metal=true",
      "angle_enable_vulkan=false",
      "angle_enable_swiftshader=false",
      "angle_enable_gl=false",
    ],
    outputs: ["libEGL", "libGLESv2"],
    copy: (name) => name.endsWith(".framework"),
  };
}

function android(cpu: string): Target {
  return {
    os: "android",
    args: [
      'target_os="android"',
      `target_cpu="${cpu}"`,
      "android_ndk_api_level=28",
      "angle_enable_gl=true",
      "angle_enable_vulkan=true",
      "angle_enable_swiftshader=false",
    ],
    outputs: ["libEGL", "libGLESv2"],
    copy: (name) => name.endsWith(".so"),
  };
}

const TARGETS: Record<string, Target> = {
  "darwin-arm64": {
    os: "mac",
    args: [
      'target_os="mac"',
      'target_cpu="arm64"',
      "angle_enable_metal=true",
      "angle_enable_vulkan=true",
      "angle_enable_swiftshader=true",
      "angle_enable_gl=false",
    ],
    outputs: ["libEGL", "libGLESv2", ...SWIFTSHADER],
    copy: (name) => name.endsWith(".dylib") || name.endsWith("_icd.json"),
  },
  "linux-x64-gnu": {
    os: "linux",
    args: [
      'target_os="linux"',
      'target_cpu="x64"',
      "angle_enable_vulkan=true",
      "angle_enable_swiftshader=true",
      "angle_enable_gl=false",
    ],
    outputs: ["libEGL", "libGLESv2", ...SWIFTSHADER],
    copy: (name) => name.endsWith(".so") || name.endsWith("_icd.json"),
  },
  "ios-arm64": ios("device"),
  "iossim-arm64": ios("simulator"),
  "android-arm64": android("arm64"),
  "android-x64": android("x64"),
};

const HOSTED: Record<string, Array<string>> = {
  darwin: ["darwin-arm64", "ios-arm64", "iossim-arm64"],
  linux: ["linux-x64-gnu", "android-arm64", "android-x64"],
};

export function hasAngle(slice: string): boolean {
  const revision = path.join(CACHE, "gpu", slice, "REVISION");
  return (
    existsSync(revision) &&
    readFileSync(revision, "utf8").trim() === ANGLE_REVISION
  );
}

const env = {
  ...process.env,
  PATH: `${DEPOT_TOOLS}${path.delimiter}${process.env.PATH ?? ""}`,
  DEPOT_TOOLS_UPDATE: "0",
};

function run(command: string, args: Array<string>, cwd = ANGLE): void {
  execFileSync(command, args, { cwd, env, stdio: "inherit" });
}

function fetch(names: Array<string>): void {
  mkdirSync(SOURCE, { recursive: true });
  fetchDepotTools();
  if (!existsSync(ANGLE))
    run(
      "git",
      ["clone", "https://chromium.googlesource.com/angle/angle", ANGLE],
      SOURCE,
    );
  run("git", ["fetch", "origin"]);
  run("git", ["checkout", "--detach", ANGLE_REVISION]);
  const gclient = path.join(ANGLE, ".gclient");
  if (!existsSync(gclient)) run("python3", ["scripts/bootstrap.py"]);
  const systems = [...new Set(names.map((name) => TARGETS[name]?.os ?? ""))];
  const text = readFileSync(gclient, "utf8").replaceAll(
    /\ntarget_os = .*\n?/g,
    "\n",
  );
  writeFileSync(
    gclient,
    `${text.trimEnd()}\ntarget_os = ${JSON.stringify(systems)}\n`,
  );
  const swiftshader = path.join(ANGLE, "third_party", "SwiftShader");
  if (existsSync(path.join(swiftshader, "src")))
    run("git", ["checkout", "--", "src/Vulkan/BUILD.gn"], swiftshader);
  run("gclient", ["sync", "-D", "--no-history", "--shallow", "--jobs", "8"]);
  filterLikeChromium(path.join(swiftshader, "src", "Vulkan", "BUILD.gn"));
}

function filterLikeChromium(file: string): void {
  const text = readFileSync(file, "utf8");
  const define = text.indexOf('"SWIFTSHADER_HIGH_PRECISION_FILTERING"');
  const gate = "if (build_with_chromium) {";
  const start = text.lastIndexOf(gate, define);
  if (define === -1 || start === -1)
    throw new Error("SwiftShader no longer gates high precision filtering");
  writeFileSync(
    file,
    `${text.slice(0, start)}if (true) {${text.slice(start + gate.length)}`,
  );
}

function build(name: string, target: Target, isNoticesOnly: boolean): void {
  const out = path.join("out", name);
  run("gn", ["gen", out, `--args=${[...COMMON, ...target.args].join(" ")}`]);
  if (target.os === "ios" || target.os === "android")
    writeNotices("angle", target.os, [
      ...gnNotices({
        src: ANGLE,
        out,
        targets: ["//:libEGL", "//:libGLESv2"],
        env,
        project: { name: "angle", version: ANGLE_REVISION, files: ["LICENSE"] },
      }),
      ...copiedNotices("angle"),
    ]);
  if (isNoticesOnly) return;
  run("ninja", [
    "-j",
    String(Math.max(os.availableParallelism() - 2, 1)),
    "-C",
    out,
    ...target.outputs,
  ]);
  const destination = path.join(CACHE, "gpu", name);
  rmSync(destination, { recursive: true, force: true });
  mkdirSync(destination, { recursive: true });
  const entries = readdirSync(path.join(ANGLE, out));
  for (const entry of entries)
    if (target.copy(entry))
      cpSync(path.join(ANGLE, out, entry), path.join(destination, entry), {
        recursive: true,
      });
  writeFileSync(path.join(destination, "REVISION"), `${ANGLE_REVISION}\n`);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const requested = args.filter((arg) => arg !== NOTICES);
  const names =
    requested.length > 0 ? requested : (HOSTED[process.platform] ?? [platform]);
  for (const name of names)
    if (TARGETS[name] == null) throw new Error(`no ANGLE target named ${name}`);
  fetch(names);
  for (const name of names) build(name, TARGETS[name]!, args.includes(NOTICES));
}
