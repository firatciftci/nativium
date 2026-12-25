import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { adbPath } from "./adb.ts";

const root = path.resolve(import.meta.dirname, "..");

const IOS_27 = {
  xcode: "Xcode 27.3 Build version 27C47",
  runtime: "com.apple.CoreSimulator.SimRuntime.iOS-27-3",
};
const ANDROID_37 = {
  jdk: "Eclipse Temurin 21",
  image:
    "google/sdk_gphone64_x86_64/emu64xa:17/CE2A.260420.051.A3/16571990:userdebug/dev-keys",
};

const PROVEN: Record<string, Record<string, string>> = {
  "sn-ios": IOS_27,
  "sn-ios-2": IOS_27,
  "sn-android": ANDROID_37,
  "sn-android-2": ANDROID_37,
  "sn-android-serok": {
    ...ANDROID_37,
    image: ANDROID_37.image.replace("x86_64/emu64xa", "arm64/emu64a"),
  },
};

function read(command: string, args: Array<string>, timeout = 60_000): string {
  try {
    return execFileSync(command, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout,
    }).trim();
  } catch {
    return "unknown";
  }
}

export function daemonJvm(listed: string): { jdk: string; jdkHome: string } {
  const block =
    listed
      .split(/\n\s*\n/)
      .find((entry) => /Detected by:\s+Current JVM/.test(entry)) ?? "";
  const field = (name: string): string =>
    new RegExp(String.raw`${name}:\s+(.+)`).exec(block)?.[1]?.trim() ??
    "unknown";
  return {
    jdk: `${field("Vendor")} ${field("Language Version")}`,
    jdkHome: field("Location"),
  };
}

export async function toolchain(
  env: Record<string, string | undefined>,
): Promise<Record<string, string>> {
  const hermes = path.join(root, "packages/cli/hermesc/KEY");
  const own = {
    node: process.version,
    hermes: existsSync(hermes) ? readFileSync(hermes, "utf8").trim() : "none",
  };
  const udid = env.SN_SIMULATOR_UDID;
  if (udid == null) {
    const { NDK_VERSION } = await import("#cli/android");
    const sdk = env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT ?? "";
    return {
      ...own,
      ...daemonJvm(
        read(
          path.join(root, "hosts/android/gradlew"),
          ["-q", "-p", path.join(root, "hosts/android"), "javaToolchains"],
          600_000,
        ),
      ),
      image: read(adbPath(), [
        "-s",
        env.ANDROID_SERIAL ?? "",
        "shell",
        "getprop",
        "ro.build.fingerprint",
      ]),
      ndk: existsSync(path.join(sdk, "ndk", NDK_VERSION))
        ? NDK_VERSION
        : `${NDK_VERSION} missing`,
    };
  }
  const listed = JSON.parse(
    read("xcrun", ["simctl", "list", "devices", "-j"]),
  ) as { devices?: Record<string, Array<{ udid: string }>> };
  const runtime = Object.entries(listed.devices ?? {}).find(([, devices]) =>
    devices.some((device) => device.udid === udid),
  )?.[0];
  return {
    ...own,
    xcode: read("xcodebuild", ["-version"]).replaceAll("\n", " "),
    runtime: runtime ?? "unknown",
  };
}

export function differences(
  device: string,
  found: Record<string, string>,
): Array<string> {
  const pinned = readFileSync(path.join(root, ".node-version"), "utf8").trim();
  const proven = PROVEN[device];
  if (proven == null)
    return ["no proven toolchain is recorded for it in scripts/toolchain.ts"];
  const expected: Record<string, string> = {
    node: `v${pinned}`,
    ...proven,
    ...(found.ndk != null && { ndk: found.ndk.split(" ", 1)[0] ?? "" }),
  };
  return Object.entries(expected)
    .filter(([key, value]) => found[key] !== value)
    .map(
      ([key, value]) => `${key} is ${found[key] ?? "unknown"}, proven ${value}`,
    );
}
