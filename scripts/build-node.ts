import { execFileSync } from "node:child_process";
import { copyFileSync, renameSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { platform } from "#core/platform";
import { TARGETS } from "./binding-targets.ts";
import { buildCodecs, hostSlice } from "./build-codecs.ts";
import { rustFlags } from "./local-paths.ts";
import { refreshHeadless } from "./webrtc/unit.ts";

const root = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const requested = args.filter((arg) => !arg.startsWith("--"));
const isRelease = args.includes("--release") || requested.length > 0;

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
    env: {
      ...process.env,
      ...(isRelease
        ? rustFlags(libc === "musl" ? ["-Ctarget-feature=-crt-static"] : [])
        : libc === "musl" && { RUSTFLAGS: "-C target-feature=-crt-static" }),
    },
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
