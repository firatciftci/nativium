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
import { gnNotices, writeNotices } from "#scripts/gn-licenses";
import { DAWN_REVISION } from "./dawn.ts";

const CACHE = path.join(os.homedir(), ".cache", "nativium");
const SOURCE = path.join(CACHE, "gpu-src");
const DAWN = path.join(SOURCE, "dawn");
const TOOLS = path.join(SOURCE, "depot_tools");

const ARGS = [
  "is_debug=false",
  "is_component_build=false",
  "symbol_level=0",
  "use_siso=false",
  "use_partition_alloc_as_malloc=false",
  "use_allocator_shim=false",
  "dawn_use_swiftshader=true",
  "dawn_enable_vulkan=true",
  "dawn_enable_vulkan_loader=false",
  "dawn_enable_vulkan_validation_layers=false",
  "dawn_enable_metal=false",
  "dawn_enable_null=false",
  "dawn_enable_opengles=false",
  "dawn_enable_desktop_gl=false",
  "tint_build_cmds=false",
  "tint_build_unittests=false",
  "tint_build_benchmarks=false",
];

const TARGETS: Record<
  string,
  { os: "mac" | "linux"; cpu: string; suffix: string }
> = {
  "darwin-arm64": { os: "mac", cpu: "arm64", suffix: ".dylib" },
  "linux-x64-gnu": { os: "linux", cpu: "x64", suffix: ".so" },
};

const OUTPUTS = [
  "src/dawn/native:webgpu_dawn_shared",
  "third_party/swiftshader/src/Vulkan:swiftshader_libvulkan",
];

const env = {
  ...process.env,
  PATH: `${TOOLS}${path.delimiter}${process.env.PATH ?? ""}`,
  DEPOT_TOOLS_UPDATE: "0",
};

function run(command: string, args: Array<string>, cwd = DAWN): void {
  execFileSync(command, args, { cwd, env, stdio: "inherit" });
}

function checkout(systems: Array<string>): void {
  mkdirSync(SOURCE, { recursive: true });
  if (!existsSync(TOOLS))
    run(
      "git",
      [
        "clone",
        "https://chromium.googlesource.com/chromium/tools/depot_tools.git",
        TOOLS,
      ],
      SOURCE,
    );
  if (!existsSync(DAWN))
    run("git", ["clone", "https://dawn.googlesource.com/dawn", DAWN], SOURCE);
  run("git", ["fetch", "origin"]);
  run("git", ["checkout", "--detach", DAWN_REVISION]);
  writeFileSync(
    path.join(DAWN, ".gclient"),
    `${readFileSync(path.join(DAWN, "scripts", "standalone.gclient"), "utf8").trimEnd()}\ntarget_os = ${JSON.stringify(systems)}\n`,
  );
  const swiftshader = path.join(DAWN, "third_party", "swiftshader");
  if (existsSync(swiftshader))
    run("git", ["checkout", "--", "src/Vulkan/BUILD.gn"], swiftshader);
  run("gclient", ["sync", "-D", "--jobs", "8"]);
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

function build(name: string): void {
  const target = TARGETS[name]!;
  const out = path.join("out", name);
  const args = [
    ...ARGS,
    `target_os="${target.os}"`,
    `target_cpu="${target.cpu}"`,
  ];
  run("gn", ["gen", out, `--args=${args.join(" ")}`]);
  const notices = gnNotices({
    src: DAWN,
    out,
    targets: [`//${OUTPUTS[0] ?? ""}`],
    env,
    project: { name: "dawn", version: DAWN_REVISION, files: ["LICENSE"] },
  });
  run("ninja", [
    "-j",
    String(Math.max(os.availableParallelism() - 2, 1)),
    "-C",
    out,
    ...OUTPUTS,
  ]);
  const destination = path.join(CACHE, "gpu-dawn", name);
  rmSync(destination, { recursive: true, force: true });
  mkdirSync(destination, { recursive: true });
  const entries = readdirSync(path.join(DAWN, out));
  for (const entry of entries)
    if (
      entry.endsWith(target.suffix) &&
      (entry.includes("webgpu_dawn") || entry.includes("vk_swiftshader"))
    )
      cpSync(path.join(DAWN, out, entry), path.join(destination, entry));
  writeFileSync(path.join(destination, "REVISION"), `${DAWN_REVISION}\n`);
  writeNotices(destination, notices);
}

const requested = process.argv.slice(2);
const names = requested.length > 0 ? requested : [platform];
for (const name of names)
  if (TARGETS[name] == null) throw new Error(`no Dawn target named ${name}`);
checkout([...new Set(names.map((name) => TARGETS[name]!.os))]);
for (const name of names) build(name);
