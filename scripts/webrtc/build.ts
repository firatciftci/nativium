import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { DEPOT_TOOLS, fetchDepotTools } from "#scripts/depot-tools";
import { gnNotices, NOTICES, writeNotices } from "#scripts/gn-licenses";

export const WEBRTC_REVISION = "af168e84bf68c2224eb4646cb142d0552276cf8e";
const BRANCH = "refs/branch-heads/8195";
const CACHE = path.join(os.homedir(), ".cache", "nativium");
const SOURCE = path.join(CACHE, "webrtc-src");
const SRC = path.join(SOURCE, "src");
const MARKER = "# nativium";

const COMMON = [
  "is_debug=false",
  "is_component_build=false",
  "symbol_level=0",
  "rtc_include_tests=false",
  "rtc_build_examples=false",
  "rtc_build_tools=false",
  "rtc_enable_protobuf=false",
  "rtc_enable_symbol_export=false",
  "use_custom_libcxx=false",
  "treat_warnings_as_errors=false",
  "rtc_rust=false",
];

type Target = {
  os: "mac" | "ios" | "android";
  args: Array<string>;
  deps: Array<string>;
};

function ios(environment: string): Target {
  return {
    os: "ios",
    args: [
      'target_os="ios"',
      'target_cpu="arm64"',
      `target_environment="${environment}"`,
      'ios_deployment_target="26.0"',
      "ios_enable_code_signing=false",
      "rtc_enable_objc_symbol_export=false",
    ],
    deps: [
      "//sdk:native_api",
      "//sdk:native_api_audio_device_module",
      "//sdk:default_codec_factory_objc",
    ],
  };
}

function android(cpu: string): Target {
  return {
    os: "android",
    args: [
      'target_os="android"',
      `target_cpu="${cpu}"`,
      "android_ndk_api_level=28",
    ],
    deps: [
      "//sdk/android:native_api_audio_device_module",
      "//sdk/android:native_api_codecs",
      "//sdk/android:native_api_jni",
      "//sdk/android:native_api_base",
      "//sdk/android:native_api_network_monitor",
    ],
  };
}

export const TARGETS: Record<string, Target> = {
  "darwin-arm64": {
    os: "mac",
    args: ['target_os="mac"', 'target_cpu="arm64"'],
    deps: [],
  },
  "ios-arm64": ios("device"),
  "iossim-arm64": ios("simulator"),
  "android-arm64": android("arm64"),
  "android-x64": android("x64"),
};

const HOSTED: Record<string, Array<string>> = {
  darwin: ["darwin-arm64", "ios-arm64", "iossim-arm64"],
  linux: ["android-arm64", "android-x64"],
};

const env = {
  ...process.env,
  PATH: `${DEPOT_TOOLS}${path.delimiter}${process.env.PATH ?? ""}`,
  DEPOT_TOOLS_UPDATE: "0",
  DEPOT_TOOLS_METRICS: "0",
};

function run(command: string, args: Array<string>, cwd = SRC): void {
  execFileSync(command, args, { cwd, env, stdio: "inherit" });
}

function fetch(names: Array<string>): void {
  mkdirSync(SOURCE, { recursive: true });
  fetchDepotTools();
  const systems = [...new Set(names.map((name) => TARGETS[name]!.os))];
  writeFileSync(
    path.join(SOURCE, ".gclient"),
    `solutions = [{"name": "src", "url": "https://webrtc.googlesource.com/src.git@${BRANCH}", "deps_file": "DEPS", "managed": False, "custom_deps": {}}]\ntarget_os = ${JSON.stringify(systems)}\n`,
  );
  if (existsSync(SRC)) run("git", ["checkout", "--", "BUILD.gn"]);
  run(
    "gclient",
    ["sync", "-D", "--no-history", "--shallow", "--jobs", "8"],
    SOURCE,
  );
  const head = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: SRC,
    encoding: "utf8",
  }).trim();
  if (head !== WEBRTC_REVISION)
    throw new Error(
      `${BRANCH} is at ${head}, not ${WEBRTC_REVISION}; update the pin`,
    );
}

function addTarget(deps: Array<string>): void {
  const file = path.join(SRC, "BUILD.gn");
  const text = readFileSync(file, "utf8");
  const visible = '      "//:webrtc_lib_link_test",\n';
  const original = text.includes(MARKER)
    ? text.slice(0, text.indexOf(MARKER))
    : text;
  const base = original.includes('"//:nativium"')
    ? original
    : original.replace(visible, () => `${visible}      "//:nativium",\n`);
  if (!base.includes('"//:nativium"'))
    throw new Error("the webrtc target's visibility list changed");
  const sdk = '        deps += [ "sdk/android" ]\n';
  const trimmed = base.replace(sdk, "");
  const list = [
    ":webrtc",
    "//modules/audio_device:test_audio_device_module",
    "//api/video_codecs:builtin_video_decoder_factory",
    "//api/video_codecs:builtin_video_encoder_factory",
    ...deps,
  ]
    .map((dep) => `"${dep}"`)
    .join(", ");
  writeFileSync(
    file,
    `${trimmed.trimEnd()}\n\n${MARKER}\nrtc_static_library("nativium") {\n  complete_static_lib = true\n  suppressed_configs += [ "//build/config/compiler:thin_archive" ]\n  visibility = [ "//:*" ]\n  deps = [ ${list} ]\n}\n`,
  );
}

function headers(destination: string): void {
  const include = path.join(destination, "include");
  const roots = [
    "api",
    "call",
    "common_audio",
    "common_video",
    "media",
    "modules",
    "p2p",
    "pc",
    "rtc_base",
    "system_wrappers",
    "sdk",
    "video",
    "audio",
    "logging",
    "third_party/abseil-cpp/absl",
    "third_party/libyuv/include",
  ];
  for (const root of roots) {
    const from = path.join(SRC, root);
    if (!existsSync(from)) continue;
    copyHeaders(from, path.join(include, root));
  }
}

function copyHeaders(from: string, to: string): void {
  for (const entry of readdirSync(from)) {
    const source = path.join(from, entry);
    if (statSync(source).isDirectory())
      copyHeaders(source, path.join(to, entry));
    else if (entry.endsWith(".h") || entry.endsWith(".inc")) {
      mkdirSync(to, { recursive: true });
      cpSync(source, path.join(to, entry));
    }
  }
}

function build(name: string, target: Target, isNoticesOnly: boolean): void {
  addTarget(target.deps);
  const out = path.join("out", name);
  run("gn", ["gen", out, `--args=${[...COMMON, ...target.args].join(" ")}`]);
  if (target.os !== "mac")
    writeNotices(
      "libwebrtc",
      target.os,
      gnNotices({
        src: SRC,
        out,
        targets: ["//:nativium"],
        env,
        project: {
          name: "libwebrtc",
          version: WEBRTC_REVISION,
          files: ["LICENSE", "PATENTS"],
        },
      }),
    );
  if (isNoticesOnly) return;
  run("ninja", [
    "-j",
    String(Math.max(os.availableParallelism() - 2, 1)),
    "-C",
    out,
    ":nativium",
  ]);
  const destination = path.join(CACHE, "webrtc", name);
  rmSync(destination, { recursive: true, force: true });
  mkdirSync(destination, { recursive: true });
  cpSync(
    path.join(SRC, out, "obj", "libwebrtc.a"),
    path.join(destination, "libwebrtc.a"),
  );
  cpSync(
    path.join(SRC, out, "obj", "libnativium.a"),
    path.join(destination, "libwebrtc_extras.a"),
  );
  headers(destination);
  cpSync(path.join(SRC, out, "args.gn"), path.join(destination, "args.gn"));
  writeFileSync(path.join(destination, "REVISION"), `${WEBRTC_REVISION}\n`);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const isNoticesOnly = args.includes(NOTICES);
  const requested = args.filter((arg) => arg !== NOTICES);
  const names =
    requested.length > 0 ? requested : (HOSTED[process.platform] ?? []);
  for (const name of names)
    if (TARGETS[name] == null)
      throw new Error(`no WebRTC target named ${name}`);
  fetch(names);
  for (const name of names) build(name, TARGETS[name]!, isNoticesOnly);
  if (!isNoticesOnly && names.includes("darwin-arm64")) {
    const unit = await import("./unit.ts");
    unit.buildHeadless();
  }
}
