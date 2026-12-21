import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { buildTools, HOST } from "./host-versions.ts";
import { isPlanted } from "./scheduler/plant.ts";
import { hasWebRTC, HEADLESS_LIBRARY } from "./webrtc/unit.ts";

const root = path.resolve(import.meta.dirname, "..");
const target = path.join(root, "target", "debug");
const marker = path.join(target, "nativium-compiler");
const ADDONS = ["-p", "nativium-node", "-p", "nativium-gpu-node"];

function toolsNow(): string | null {
  try {
    return buildTools(HOST);
  } catch (error) {
    process.stdout.write(
      `infrastructure failure: can't tell which C compiler builds the Node binding: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return null;
  }
}

function clean(): void {
  const users = execFileSync(
    "cargo",
    [
      "tree",
      ...ADDONS,
      "-i",
      "cc",
      "-e",
      "normal,build",
      "--depth",
      "1",
      "--prefix",
      "none",
      "--format",
      "{p}",
    ],
    { cwd: root, encoding: "utf8" },
  ).matchAll(/^(\S+) v([^\s+]+)/gm);
  execFileSync(
    "cargo",
    [
      "clean",
      ...ADDONS,
      ...[...users].flatMap(([, name, version]) => [
        "-p",
        `${name}@${version}`,
      ]),
    ],
    { cwd: root, stdio: "inherit" },
  );
}

const tools = toolsNow();
const built = existsSync(marker) ? readFileSync(marker, "utf8") : null;
if (tools == null) {
  process.exitCode = 75;
} else if (built === tools || isPlanted("stale-objects")) {
  process.stdout.write("kept\n");
} else {
  rmSync(marker, { force: true });
  const hasBuilt = existsSync(target);
  mkdirSync(target, { recursive: true });
  if (isPlanted("marker-first")) writeFileSync(marker, tools);
  if (hasBuilt) clean();
  if (
    process.platform === "darwin" &&
    process.arch === "arm64" &&
    hasWebRTC("darwin-arm64")
  )
    rmSync(HEADLESS_LIBRARY, { force: true });
  writeFileSync(marker, tools);
  process.stdout.write(
    `${hasBuilt ? "cleaned for" : "nothing built yet with"} ${tools.split("\n", 1)[0]}\n`,
  );
}
