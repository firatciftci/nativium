import type { Shell } from "nativium/internal/build";
import type { NativePlatform } from "nativium/internal/hosts";
import { buildAndroidDevApp } from "nativium/internal/android";
import { devShell } from "nativium/internal/build";
import { runXcode, xcodeCache } from "nativium/internal/hosts";
import { buildIosDevApp } from "nativium/internal/ios";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const repo = path.resolve(import.meta.dirname, "..");
const hosts = path.join(repo, "hosts");
export const APP = "apps/native";

export function hostUnits(platform: NativePlatform): Array<string> {
  if (platform === "android")
    return readdirSync(path.join(hosts, "android"), { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isDirectory() &&
          existsSync(
            path.join(hosts, "android", entry.name, "build.gradle.kts"),
          ),
      )
      .map((entry) => entry.name);
  const manifest = readFileSync(
    path.join(hosts, "ios", "Package.swift"),
    "utf8",
  );
  const list = /^let units[^=]*= \[\n([\s\S]*?)\n\]/m.exec(manifest)?.[1] ?? "";
  return [...list.matchAll(/^\s*\("(\w+)",/gm)].map((match) => match[1] ?? "");
}

export async function hostShell(
  root: string,
  platform: NativePlatform,
): Promise<Shell> {
  const shell = await devShell(root, platform);
  const units = shell.linked.units;
  return {
    ...shell,
    linked: {
      ...shell.linked,
      units: {
        ...units,
        [platform]: [...new Set([...units[platform], ...hostUnits(platform)])],
      },
    },
  };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const target = args.find((arg) => arg !== "ios" && arg !== "android");
  const root = target == null ? path.join(repo, APP) : path.resolve(target);
  const platforms = args.filter((arg) => arg !== target);
  const isAll = platforms.length === 0;
  if (isAll || platforms.includes("android"))
    process.stdout.write(
      `${await buildAndroidDevApp(await hostShell(root, "android"), ["arm64-v8a"])}\n`,
    );
  if (isAll || platforms.includes("ios")) {
    process.stdout.write(
      `${await buildIosDevApp(await hostShell(root, "ios"))}\n`,
    );
    runXcode(
      [
        "-scheme",
        "NativiumShareExtension",
        "-destination",
        "generic/platform=iOS Simulator",
        "-derivedDataPath",
        path.join(repo, ".nativium", "hosts-ios"),
        "-quiet",
        "-disableAutomaticPackageResolution",
        ...xcodeCache([repo]),
        "build",
      ],
      path.join(hosts, "ios"),
    );
  }
}
