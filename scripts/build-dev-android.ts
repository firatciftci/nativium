import { buildAndroidDevApp } from "nativium/internal/android";
import { devShell } from "nativium/internal/build";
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
const apk = await buildAndroidDevApp(await devShell(root, "android"), [abi]);
adb(serial, ["install", "-r", apk], { stdio: "inherit" });
