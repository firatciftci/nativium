import { buildAndroidDevApp } from "nativium/internal/android";
import { devShell } from "nativium/internal/build";
import { execFileSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  options: { device: { type: "string" } },
  allowPositionals: true,
});
const { device: emulator = "sn-android" } = values;
const [target] = positionals;
const root =
  target == null
    ? path.resolve(import.meta.dirname, "..")
    : path.resolve(target);
process.chdir(root);
const adb =
  process.env.ANDROID_HOME == null
    ? "adb"
    : path.join(process.env.ANDROID_HOME, "platform-tools", "adb");

function adbOutput(args: Array<string>): string {
  return execFileSync(adb, args, { encoding: "utf8" });
}

function serial(): string {
  for (const line of adbOutput(["devices"]).split(/\r?\n/)) {
    const [id = "", state] = line.split("\t", 2);
    if (state !== "device" || !id.startsWith("emulator-")) continue;
    const [name] = adbOutput(["-s", id, "emu", "avd", "name"]).split(
      /\r?\n/,
      1,
    );
    if (name?.trim() === emulator) return id;
  }
  throw new Error(`the ${emulator} emulator is not running`);
}

const apk = buildAndroidDevApp(await devShell(root, "android"), ["arm64-v8a"]);
execFileSync(adb, ["-s", serial(), "install", "-r", apk], { stdio: "inherit" });
