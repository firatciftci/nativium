import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..");

function pinned(file: string, pattern: RegExp): string {
  const found = pattern.exec(readFileSync(path.join(root, file), "utf8"))?.[1];
  if (found == null) throw new Error(`${file} pins no ${String(pattern)}`);
  return found;
}

export function sdkPackages(): Array<string> {
  const cli = "packages/cli/src/android.ts";
  return [
    `platforms;android-${pinned(cli, /COMPILE_SDK = (\d+);/)}.0`,
    `ndk;${pinned(cli, /NDK_VERSION = "([^"]+)";/)}`,
    `cmake;${pinned("hosts/android/build.gradle.kts", /cmake \{[^}]*version = "([^"]+)"/)}`,
  ];
}

export function androidHome(env: NodeJS.ProcessEnv = process.env): string {
  const set = env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT;
  if (set != null) return set;
  const project = path.join(os.homedir(), ".local/share/nativium/android-sdk");
  return existsSync(project)
    ? project
    : path.join(os.homedir(), "Library/Android/sdk");
}

function isInstalled(sdk: string, name: string): boolean {
  return existsSync(path.join(sdk, ...name.split(";")));
}

export function missingPackages(sdk: string): Array<string> {
  return sdkPackages().filter((name) => !isInstalled(sdk, name));
}

export function installPackages(sdk: string): Array<string> {
  const missing = missingPackages(sdk);
  if (missing.length === 0) return [];
  const sdkmanager = path.join(
    sdk,
    "cmdline-tools",
    "latest",
    "bin",
    "sdkmanager",
  );
  const result = spawnSync(
    sdkmanager,
    [`--sdk_root=${sdk}`, "--install", ...missing],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 3_600_000 },
  );
  const output = `${result.stdout}${result.stderr}`;
  const license = /License ([\w-]+):/.exec(output)?.[1];
  if (license != null)
    throw new Error(
      `sdkmanager asked to accept ${license} and was not answered: accepting a new Android SDK license is the owner's step`,
    );
  const left = missingPackages(sdk);
  if (result.status !== 0 || left.length > 0)
    throw new Error(
      `sdkmanager exited ${result.status ?? result.signal} and ${left.join(", ") || "nothing"} is still missing:\n${output.slice(-4000)}`,
    );
  return left;
}

if (import.meta.main) {
  const sdk = androidHome();
  const missing = missingPackages(sdk);
  process.stdout.write(
    missing.length === 0
      ? `${sdk} has ${sdkPackages().join(", ")}\n`
      : `installing ${missing.join(", ")} into ${sdk}\n`,
  );
  installPackages(sdk);
}
