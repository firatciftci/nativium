import { devShell } from "nativium/internal/build";
import { DEV_ENGINE, devEngine } from "nativium/internal/engine";
import { buildIosDevApp } from "nativium/internal/ios";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { simctl } from "./simctl.ts";

const { values, positionals } = parseArgs({
  options: { device: { type: "string" } },
  allowPositionals: true,
});
const device = values.device ?? process.env.SN_SIMULATOR_UDID;
if (device == null)
  throw new Error(
    "pass --device or run this under heavy.ts with --device, which sets SN_SIMULATOR_UDID",
  );
const [target] = positionals;
const root =
  target == null
    ? path.resolve(import.meta.dirname, "..")
    : path.resolve(target);
process.chdir(root);
const shell = await devShell(root, "ios");
const built = path.join(
  root,
  ".nativium",
  "dev-ios",
  "build",
  "Build",
  "Products",
  "Debug-iphonesimulator",
  `${shell.product}.app`,
);

function builtStamp(): string | null {
  try {
    return execFileSync(
      "plutil",
      [
        "-extract",
        "nativiumSourceStamp",
        "raw",
        path.join(built, "Info.plist"),
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
  } catch {
    return null;
  }
}

const engine = path.join(root, ".nativium", "dev-ios", "engine", DEV_ENGINE);
await devEngine(path.dirname(engine));
const builtEngine = path.join(built, DEV_ENGINE);
const app =
  shell.stamp != null &&
  builtStamp() === shell.stamp &&
  existsSync(builtEngine) &&
  readFileSync(builtEngine).equals(readFileSync(engine))
    ? built
    : await buildIosDevApp(shell);
try {
  simctl(["install", device, app]);
} catch (error) {
  if (!String(error).includes("Connection interrupted")) throw error;
  simctl(["bootstatus", device, "-b"]);
  simctl(["install", device, app]);
}
