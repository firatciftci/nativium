import { buildAndroidDevApp } from "nativium/internal/android";
import { devShell } from "nativium/internal/build";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { adb, avdSerial } from "./adb.ts";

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
const serial = process.env.ANDROID_SERIAL ?? avdSerial(emulator);
if (serial == null) throw new Error(`the ${emulator} emulator is not running`);
const abi = adb(serial, ["shell", "getprop", "ro.product.cpu.abi"]).trim();
const apk = buildAndroidDevApp(await devShell(root, "android"), [abi]);
adb(serial, ["install", "-r", apk], { stdio: "inherit" });
