import { buildAndroidDevApp, NDK_VERSION } from "nativium/internal/android";
import { devShell } from "nativium/internal/build";
import { DEV_ENGINE, useBuiltEngine } from "nativium/internal/engine";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { adb, avdSerial, leasedSerials } from "./adb.ts";
import { buildCores } from "./android-cores.ts";
import { androidHome } from "./android-sdk.ts";

const { values, positionals } = parseArgs({
  options: { device: { type: "string" }, "build-only": { type: "string" } },
  allowPositionals: true,
});
const { device: emulator, "build-only": buildAbi } = values;
const [target] = positionals;
const root =
  target == null
    ? path.resolve(import.meta.dirname, "..")
    : path.resolve(target);
process.chdir(root);
const repo = path.resolve(import.meta.dirname, "..");
const engines = path.join(
  root,
  ".nativium",
  "dev-android",
  "app",
  "src",
  "engine",
);
const engine = path.join(engines, DEV_ENGINE);

function builtEngine(): string {
  const prebuilt = process.env.SN_DEV_ENGINE;
  if (prebuilt != null && existsSync(`${prebuilt}.stamp`)) {
    mkdirSync(engines, { recursive: true });
    if (path.resolve(prebuilt) !== engine) {
      copyFileSync(prebuilt, engine);
      copyFileSync(`${prebuilt}.stamp`, `${engine}.stamp`);
    }
    return readFileSync(`${prebuilt}.stamp`, "utf8");
  }
  return execFileSync(
    process.execPath,
    [path.join(repo, "scripts", "dev-engine.ts"), engines],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  ).trim();
}

async function buildApk(
  abi: string,
): Promise<{
  shell: Awaited<ReturnType<typeof devShell>>;
  sum: string;
  apk: string;
}> {
  const shell = await devShell(root, "android");
  useBuiltEngine(engines, builtEngine());
  const sum = createHash("sha256")
    .update(JSON.stringify({ ...shell, root: null, abi }))
    .update(readFileSync(engine))
    .digest("hex");
  const shared = path.join(
    repo,
    ".nativium",
    "dev-android-shared",
    `${sum.slice(0, 16)}.apk`,
  );
  if (shell.stamp != null && existsSync(shared)) {
    process.stderr.write(
      `dev app: reused ${path.relative(repo, root) || "."} for android ${abi}\n`,
    );
    return { shell, sum, apk: shared };
  }
  process.stderr.write(
    `dev app: built ${path.relative(repo, root) || "."} for android ${abi}\n`,
  );
  buildCores(repo, abi, path.join(androidHome(), "ndk", NDK_VERSION));
  const apk = await buildAndroidDevApp(shell, [abi]);
  mkdirSync(path.dirname(shared), { recursive: true });
  copyFileSync(apk, shared);
  return { shell, sum, apk: shared };
}

async function installOnDevice(): Promise<void> {
  const leases = leasedSerials();
  const leased = process.env.ANDROID_SERIAL;
  if (leased == null && leases != null)
    throw new Error(
      `the Android emulators here are leased: run this inside a device job, as node scripts/device-run.ts run --on ${emulator ?? "<name>"} -- node scripts/build-dev-android.ts`,
    );
  function serialOf(name: string): string | null {
    if (/^emulator-\d+$/.test(name)) return name;
    return leases == null ? avdSerial(name) : (leases.get(name) ?? null);
  }

  const isLeased = leased != null && emulator === process.env.SN_DEVICE;
  const named = emulator == null || isLeased ? null : serialOf(emulator);
  if (emulator != null && !isLeased && named == null)
    throw new Error(`no emulator is named ${emulator}`);
  if (leased != null && named != null && named !== leased)
    throw new Error(
      `--device ${emulator} is ${named}, but this run holds ${leased} (ANDROID_SERIAL)`,
    );
  const serial = leased ?? named;
  if (serial == null)
    throw new Error(
      "name the emulator with --device, or run this inside a device job, as node scripts/device-run.ts run --on <device> -- <command>",
    );
  const abi = adb(serial, ["shell", "getprop", "ro.product.cpu.abi"]).trim();
  const { shell, sum, apk } = await buildApk(abi);
  const marker = `/data/local/tmp/nativium-dev-apk-${shell.id}`;
  const isInstalled = adb(serial, [
    "shell",
    `cat ${marker} 2>/dev/null; pm path ${shell.id} 2>/dev/null; true`,
  ])
    .split("\n")
    .map((line) => line.trim())
    .join(" ")
    .startsWith(`${sum} package:`);
  if (isInstalled) return;
  adb(serial, ["install", "-r", apk], { stdio: "inherit" });
  adb(serial, ["shell", `echo ${sum} > ${marker}`]);
}

if (buildAbi == null) await installOnDevice();
else await buildApk(buildAbi);
