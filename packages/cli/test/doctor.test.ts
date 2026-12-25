import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Check, System } from "#doctor";
import { doctor, report } from "#doctor";

const emptyHome = mkdtempSync(path.join(tmpdir(), "nativium-home-"));
beforeEach(() => {
  vi.stubEnv("HOME", emptyHome);
  vi.stubEnv("USERPROFILE", emptyHome);
});
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(() => {
  rmSync(emptyHome, { recursive: true, force: true });
});

const HOME = path.normalize("/Users/ada");
const SDK = path.join(HOME, "Library", "Android", "sdk");
const SDKMANAGER = path.join(
  SDK,
  "cmdline-tools",
  "latest",
  "bin",
  "sdkmanager",
);
const EMULATOR = path.join(SDK, "emulator", "emulator");
const SDKMAN = path.join(HOME, ".sdkman", "candidates", "java");

function byPath<T>(entries: Record<string, T>): Map<string, T> {
  return new Map(
    Object.entries(entries).map(([file, value]) => [
      path.normalize(file),
      value,
    ]),
  );
}

const RUNTIMES = JSON.stringify({
  runtimes: [
    { platform: "iOS", version: "18.4", isAvailable: true },
    { platform: "iOS", version: "26.0", isAvailable: true },
    { platform: "iOS", version: "27.3", isAvailable: true },
    { platform: "watchOS", version: "27.0", isAvailable: true },
  ],
});

function simulators(state: string): string {
  return JSON.stringify({
    devices: {
      "com.apple.CoreSimulator.SimRuntime.iOS-18-4": [
        { name: "iPhone 15", state: "Booted" },
      ],
      "com.apple.CoreSimulator.SimRuntime.iOS-27-3": [
        { name: "iPhone 18 Pro", state },
      ],
    },
  });
}

type Fake = {
  os?: NodeJS.Platform;
  env?: Record<string, string | undefined>;
  files?: Record<string, string>;
  directories?: Record<string, Array<string>>;
  commands?: Record<string, string | null>;
};

const HEALTHY: Required<Fake> = {
  os: "darwin",
  env: { ANDROID_HOME: SDK, JAVA_HOME: `${SDKMAN}/current` },
  files: {
    [`${SDKMAN}/current/release`]: 'JAVA_VERSION="1.8.0_472"\n',
    [`${SDKMAN}/21-tem/Contents/Home/release`]: 'JAVA_VERSION="21.0.13"\n',
    [`${SDK}/licenses/android-sdk-license`]:
      "24333f8a63b6825ea9c5514f83c2829b004d1fee\n",
  },
  directories: {
    [SDK]: ["platforms", "ndk", "platform-tools", "emulator", "licenses"],
    [`${SDK}/platforms`]: ["android-37.0"],
    [`${SDK}/ndk`]: ["30.0.16248370"],
    [SDKMAN]: ["21-tem", "current"],
  },
  commands: {
    "xcodebuild -version": "Xcode 27.3\nBuild version 27C5050a\n",
    "xcodebuild -checkFirstLaunchStatus": "",
    "xcrun simctl list runtimes -j": RUNTIMES,
    "xcrun simctl list devices available -j": simulators("Booted"),
    "adb version": "Android Debug Bridge version 1.0.41\nVersion 37.0.0\n",
    "adb devices": "List of devices attached\nemulator-5600\tdevice\n\n",
    "adb -s emulator-5600 emu avd name": "Pixel_9\nOK\n",
  },
};

function fake(changes: Fake = {}): System {
  const files = byPath({ ...HEALTHY.files, ...changes.files });
  const directories = byPath({
    ...HEALTHY.directories,
    ...changes.directories,
  });
  const commands = { ...HEALTHY.commands, ...changes.commands };
  return {
    os: changes.os ?? HEALTHY.os,
    env: changes.env ?? HEALTHY.env,
    home: HOME,
    node: "26.14.0",
    minimumNode: 26,
    jdk: 21,
    run: async (command, args) => {
      const output = commands[[command, ...args].join(" ")];
      if (output == null) throw new Error(`${command} failed`);
      return output;
    },
    read: (file) => files.get(file) ?? null,
    list: (directory) => directories.get(directory) ?? [],
  };
}

function byId(checks: Array<Check>, id: string): Check | undefined {
  return checks.find((check) => check.id === id);
}

describe("nativium doctor", () => {
  it("passes a Mac set up for both platforms", async () => {
    const checks = await doctor(fake());
    expect(checks.map((check) => [check.id, check.status])).toEqual([
      ["node", "ok"],
      ["xcode", "ok"],
      ["ios-runtime", "ok"],
      ["ios-devices", "ok"],
      ["jdk", "ok"],
      ["android-sdk", "ok"],
      ["android-platform", "ok"],
      ["android-ndk", "ok"],
      ["adb", "ok"],
      ["android-devices", "ok"],
    ]);
    expect(byId(checks, "ios-runtime")?.detail).toBe("iOS 26.0, iOS 27.3");
    expect(byId(checks, "ios-devices")?.detail).toBe(
      "iPhone 18 Pro (iOS 27.3)",
    );
    expect(byId(checks, "jdk")?.detail).toBe(
      `21.0.13 in ${path.join(SDKMAN, "21-tem", "Contents", "Home")}`,
    );
    expect(byId(checks, "android-devices")?.detail).toBe("Pixel_9");
  });

  it("checks only Android off a Mac, and says iOS needs one when asked", async () => {
    const linux = fake({
      os: "linux",
      env: { ANDROID_HOME: SDK, JAVA_HOME: "/usr/lib/jvm/temurin-21" },
      files: { "/usr/lib/jvm/temurin-21/release": 'JAVA_VERSION="21.0.5"' },
    });
    const checks = await doctor(linux);
    expect(checks.some((check) => check.platform === "ios")).toBe(false);
    expect(byId(checks, "jdk")?.status).toBe("ok");
    const ios = await doctor(linux, ["ios"]);
    expect(byId(ios, "xcode")).toMatchObject({
      status: "error",
      detail: "iOS apps build only on a Mac",
    });
  });

  it("names the fix for Xcode problems", async () => {
    const old = await doctor(
      fake({ commands: { "xcodebuild -version": "Xcode 26.4\n" } }),
      ["ios"],
    );
    expect(byId(old, "xcode")).toMatchObject({
      status: "error",
      fix: "Update Xcode to 27.2 or later from the App Store.",
    });
    expect(byId(old, "ios-runtime")).toBeUndefined();
    const tools = await doctor(
      fake({ commands: { "xcodebuild -version": null } }),
      ["ios"],
    );
    expect(byId(tools, "xcode")?.fix).toContain(
      "sudo xcode-select -s /Applications/Xcode.app",
    );
    const firstLaunch = await doctor(
      fake({ commands: { "xcodebuild -checkFirstLaunchStatus": null } }),
      ["ios"],
    );
    expect(byId(firstLaunch, "xcode")?.fix).toContain(
      "sudo xcodebuild -runFirstLaunch",
    );
    const noRuntime = await doctor(
      fake({
        commands: {
          "xcrun simctl list runtimes -j": JSON.stringify({ runtimes: [] }),
        },
      }),
      ["ios"],
    );
    expect(byId(noRuntime, "ios-runtime")).toMatchObject({
      status: "error",
      fix: "Run `xcodebuild -downloadPlatform iOS`.",
    });
  });

  it("warns when no simulator is booted, and ignores ones older than iOS 26", async () => {
    const checks = await doctor(
      fake({
        commands: {
          "xcrun simctl list devices available -j": simulators("Shutdown"),
        },
      }),
      ["ios"],
    );
    expect(byId(checks, "ios-devices")).toMatchObject({
      status: "warning",
      fix: 'Boot one with `xcrun simctl boot "iPhone 18 Pro"` (or pair an iPhone in Xcode).',
    });
  });

  it("finds the SDK in its default folder when ANDROID_HOME isn't set", async () => {
    const checks = await doctor(fake({ env: {} }), ["android"]);
    expect(byId(checks, "android-sdk")).toMatchObject({
      status: "error",
      fix: `Run \`export ANDROID_HOME="${SDK}"\` and add it to your shell profile.`,
    });
    expect(byId(checks, "adb")).toBeUndefined();
    const windows = await doctor(
      fake({
        os: "win32",
        env: { LOCALAPPDATA: String.raw`C:\Users\ada\AppData\Local` },
      }),
      ["android"],
    );
    expect(byId(windows, "android-sdk")?.fix).toContain("setx ANDROID_HOME");
  });

  it("reports a JDK of the wrong version", async () => {
    const checks = await doctor(
      fake({ directories: { [SDKMAN]: ["current"] } }),
      ["android"],
    );
    expect(byId(checks, "jdk")).toMatchObject({
      status: "error",
      detail: "Gradle runs on JDK 21, and only 1.8.0_472 is installed",
    });
  });

  it("needs the SDK licenses before Gradle can download the platform", async () => {
    const missing = { [`${SDK}/platforms`]: [], [`${SDK}/ndk`]: [] };
    const licensed = await doctor(fake({ directories: missing }), ["android"]);
    expect(byId(licensed, "android-platform")?.status).toBe("warning");
    expect(byId(licensed, "android-ndk")).toMatchObject({
      status: "warning",
      fix: `Run \`${SDKMANAGER} "ndk;30.0.16248370"\`.`,
    });
    const unlicensed = await doctor(
      { ...fake({ directories: missing }), read: () => null },
      ["android"],
    );
    expect(byId(unlicensed, "android-platform")).toMatchObject({
      status: "error",
      fix: `Run \`${SDKMANAGER} --licenses\`.`,
    });
  });

  it("suggests an emulator to start when no Android device runs", async () => {
    const checks = await doctor(
      fake({
        commands: {
          "adb devices": "List of devices attached\n\n",
          [`${EMULATOR} -list-avds`]:
            "INFO    | Storing crashdata in: /tmp/android-ada/emu-crash.db\nPixel_9\n",
        },
      }),
      ["android"],
    );
    expect(byId(checks, "android-devices")).toMatchObject({
      status: "warning",
      fix: `Start one with \`${EMULATOR} -avd Pixel_9\` (or connect a phone with USB debugging on).`,
    });
    const noAdb = await doctor(fake({ commands: { "adb version": null } }), [
      "android",
    ]);
    expect(byId(noAdb, "adb")?.fix).toBe(
      `Run \`export PATH="${path.join(SDK, "platform-tools")}:$PATH"\` and add it to your shell profile.`,
    );
  });

  it("prints a mark, the detail, and the fix for each check", () => {
    expect(
      report([
        {
          id: "jdk",
          name: "JDK 21",
          platform: "android",
          status: "error",
          detail: "none",
          fix: "Install JDK 21.",
        },
        {
          id: "adb",
          name: "adb",
          platform: "android",
          status: "ok",
          detail: "1.0.41",
        },
      ]),
    ).toBe("✗ JDK 21: none\n    Install JDK 21.\n✓ adb: 1.0.41\n");
  });
});
