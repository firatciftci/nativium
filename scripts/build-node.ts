import { execFileSync } from "node:child_process";
import { copyFileSync, renameSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { platform } from "#core/platform";
import { buildCodecs, hostSlice } from "./build-codecs.ts";
import { refreshHeadless } from "./webrtc/unit.ts";

const DARWIN = "libnativium_node.dylib";
const LINUX = "libnativium_node.so";
const WINDOWS = "nativium_node.dll";
const TARGETS: Record<
  string,
  { triple: string; library: string; libc?: "gnu" | "musl" }
> = {
  "darwin-arm64": { triple: "aarch64-apple-darwin", library: DARWIN },
  "darwin-x64": { triple: "x86_64-apple-darwin", library: DARWIN },
  "linux-x64-gnu": {
    triple: "x86_64-unknown-linux-gnu",
    library: LINUX,
    libc: "gnu",
  },
  "linux-arm64-gnu": {
    triple: "aarch64-unknown-linux-gnu",
    library: LINUX,
    libc: "gnu",
  },
  "linux-x64-musl": {
    triple: "x86_64-unknown-linux-musl",
    library: LINUX,
    libc: "musl",
  },
  "linux-arm64-musl": {
    triple: "aarch64-unknown-linux-musl",
    library: LINUX,
    libc: "musl",
  },
  "win32-x64-msvc": { triple: "x86_64-pc-windows-msvc", library: WINDOWS },
  "win32-arm64-msvc": { triple: "aarch64-pc-windows-msvc", library: WINDOWS },
};

const root = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const isRelease = args.includes("--release");
const requested = args.filter((arg) => !arg.startsWith("--"));

const ADDONS = [
  { crate: "nativium-node", file: "nativium.node", from: "nativium_node" },
  {
    crate: "nativium-gpu-node",
    file: "nativium-gpu.node",
    from: "nativium_gpu_node",
  },
];
const CRATES = ADDONS.flatMap((addon) => ["-p", addon.crate]);

function install(name: string, folder: string, library: string): void {
  for (const addon of ADDONS) {
    const target = path.join(root, "crates", "node", "npm", name, addon.file);
    const built = path.join(
      folder,
      library.replace("nativium_node", () => addon.from),
    );
    copyFileSync(built, `${target}.tmp`);
    renameSync(`${target}.tmp`, target);
  }
}

function run(
  command: string,
  commandArgs: Array<string>,
  libc?: "gnu" | "musl",
): void {
  execFileSync(command, commandArgs, {
    cwd: root,
    stdio: "inherit",
    env:
      libc === "musl"
        ? { ...process.env, RUSTFLAGS: "-C target-feature=-crt-static" }
        : process.env,
  });
}

if (requested.length === 0) {
  const target = TARGETS[platform];
  if (target == null) throw new Error(`no binding target for ${platform}`);
  const host = /^host: (\S+)/m.exec(
    execFileSync("rustc", ["-vV"], { encoding: "utf8" }),
  )?.[1];
  const isCross = host !== target.triple;
  if (isCross) run("rustup", ["target", "add", target.triple]);
  else {
    const slice = hostSlice();
    if (slice != null) await buildCodecs([slice]);
  }
  const profile = isRelease ? "release" : "debug";
  run(
    "cargo",
    [
      "build",
      ...CRATES,
      ...(isRelease ? ["--release"] : []),
      ...(isCross ? ["--target", target.triple] : []),
    ],
    target.libc,
  );
  install(
    platform,
    path.join(root, "target", ...(isCross ? [target.triple] : []), profile),
    target.library,
  );
  refreshHeadless();
}

for (const name of requested) {
  const target = TARGETS[name];
  if (target == null) throw new Error(`no binding target named ${name}`);
  run("rustup", ["target", "add", target.triple]);
  run(
    "cargo",
    [
      target.libc == null ? "build" : "zigbuild",
      ...CRATES,
      "--release",
      "--target",
      target.libc === "gnu" ? `${target.triple}.2.28` : target.triple,
    ],
    target.libc,
  );
  install(
    name,
    path.join(root, "target", target.triple, "release"),
    target.library,
  );
}
