import { buildAndroidDevApp } from "nativium/internal/android";
import { devShell } from "nativium/internal/build";
import { DEV_ENGINE, devEngine } from "nativium/internal/engine";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { adb, avdSerial, leasedSerials } from "./adb.ts";

const { values, positionals } = parseArgs({
  options: { device: { type: "string" } },
  allowPositionals: true,
});
const { device: emulator } = values;
const [target] = positionals;
const root =
  target == null
    ? path.resolve(import.meta.dirname, "..")
    : path.resolve(target);
process.chdir(root);
const leases = leasedSerials();
const leased = process.env.ANDROID_SERIAL;
if (leased == null && leases != null)
  throw new Error(
    `the Android emulators here are leased: run this inside a lease, as node scripts/heavy.ts --device=${emulator ?? "<name>"} node scripts/build-dev-android.ts`,
  );
function serialOf(name: string): string | null {
  if (/^emulator-\d+$/.test(name)) return name;
  return leases == null ? avdSerial(name) : (leases.get(name) ?? null);
}

const named = emulator == null ? null : serialOf(emulator);
if (emulator != null && named == null)
  throw new Error(`no emulator is named ${emulator}`);
if (leased != null && named != null && named !== leased)
  throw new Error(
    `--device ${emulator} is ${named}, but this run holds ${leased} (ANDROID_SERIAL)`,
  );
const serial = leased ?? named;
if (serial == null)
  throw new Error(
    "name the emulator with --device, or run this under heavy.ts --device",
  );
const abi = adb(serial, ["shell", "getprop", "ro.product.cpu.abi"]).trim();
const shell = await devShell(root, "android");
const engines = path.join(
  root,
  ".nativium",
  "dev-android",
  "app",
  "src",
  "engine",
);
await devEngine(engines);
const engine = path.join(engines, DEV_ENGINE);
const sum = createHash("sha256")
  .update(JSON.stringify({ ...shell, root: null, abi }))
  .update(readFileSync(engine))
  .digest("hex");
const shared = path.join(
  import.meta.dirname,
  "..",
  ".nativium",
  "dev-android-shared",
  `${sum.slice(0, 16)}.apk`,
);
let apk = shared;
if (shell.stamp == null || !existsSync(shared)) {
  apk = await buildAndroidDevApp(shell, [abi]);
  mkdirSync(path.dirname(shared), { recursive: true });
  copyFileSync(apk, shared);
}
const marker = `/data/local/tmp/nativium-dev-apk-${shell.id}`;
const isInstalled = adb(serial, [
  "shell",
  `cat ${marker} 2>/dev/null; pm path ${shell.id} 2>/dev/null; true`,
])
  .split("\n")
  .map((line) => line.trim())
  .join(" ")
  .startsWith(`${sum} package:`);
if (!isInstalled) {
  adb(serial, ["install", "-r", apk], { stdio: "inherit" });
  adb(serial, ["shell", `echo ${sum} > ${marker}`]);
}
