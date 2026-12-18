import { execFile } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process, { env } from "node:process";
import { promisify } from "node:util";
import type { Run } from "./devices.ts";
import type { NativePlatform } from "./hosts.ts";
import { COMPILE_SDK, NDK_VERSION } from "./android.ts";
import { nativeDevices } from "./devices.ts";
import { host } from "./hosts.ts";
import { MINIMUM_IOS, minimumXcode, xcodeError } from "./ios.ts";

export type Check = {
  id: string;
  name: string;
  platform: NativePlatform | null;
  status: "ok" | "warning" | "error";
  detail: string;
  fix?: string;
};

export type System = {
  os: NodeJS.Platform;
  env: Record<string, string | undefined>;
  home: string;
  node: string;
  minimumNode: number;
  jdk: number;
  run: Run;
  read: (file: string) => string | null;
  list: (directory: string) => Array<string>;
};

type Runtime = { platform?: string; version: string; isAvailable: boolean };

const MARK: Record<Check["status"], string> = {
  ok: "✓",
  warning: "!",
  error: "✗",
};

function major(version: string): number {
  const [first = "0", second = "0"] = version.split(/[._+-]/, 2);
  return Number(first === "1" ? second : first);
}

function compare(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true });
}

async function attempt(
  system: System,
  command: string,
  args: Array<string>,
): Promise<string | null> {
  try {
    return await system.run(command, args);
  } catch {
    return null;
  }
}

function nodeCheck(system: System): Check {
  const isOk = major(system.node) >= system.minimumNode;
  return {
    id: "node",
    name: "Node.js",
    platform: null,
    status: isOk ? "ok" : "error",
    detail: isOk
      ? system.node
      : `Node.js ${system.node} is too old; Nativium needs ${system.minimumNode} or later`,
    ...(!isOk && { fix: `Install Node.js ${system.minimumNode} or later.` }),
  };
}

async function iosChecks(system: System): Promise<Array<Check>> {
  if (system.os !== "darwin")
    return [
      {
        id: "xcode",
        name: "Xcode",
        platform: "ios",
        status: "error",
        detail: "iOS apps build only on a Mac",
        fix: "Build for iOS on a Mac with Xcode.",
      },
    ];
  const version = await attempt(system, "xcodebuild", ["-version"]);
  if (version == null)
    return [
      {
        id: "xcode",
        name: "Xcode",
        platform: "ios",
        status: "error",
        detail:
          "Xcode isn't installed, or the command line tools are selected in its place",
        fix: `Install Xcode ${minimumXcode()} or later from the App Store, then run \`sudo xcode-select -s /Applications/Xcode.app\`.`,
      },
    ];
  const text = version.split("\n", 1)[0]?.trim() ?? "";
  const tooOld = xcodeError(version);
  if (tooOld != null)
    return [
      {
        id: "xcode",
        name: "Xcode",
        platform: "ios",
        status: "error",
        detail: tooOld,
        fix: `Update Xcode to ${minimumXcode()} or later from the App Store.`,
      },
    ];
  const checks: Array<Check> = [];
  const launched = await attempt(system, "xcodebuild", [
    "-checkFirstLaunchStatus",
  ]);
  checks.push(
    launched == null
      ? {
          id: "xcode",
          name: "Xcode",
          platform: "ios",
          status: "error",
          detail: `${text} hasn't finished its first launch, or its license isn't accepted`,
          fix: "Run `sudo xcodebuild -license accept`, then `sudo xcodebuild -runFirstLaunch`.",
        }
      : {
          id: "xcode",
          name: "Xcode",
          platform: "ios",
          status: "ok",
          detail: text,
        },
  );
  const listed = await attempt(system, "xcrun", [
    "simctl",
    "list",
    "runtimes",
    "-j",
  ]);
  const runtimes = (
    listed == null
      ? []
      : (JSON.parse(listed) as { runtimes: Array<Runtime> }).runtimes
  )
    .filter(
      (runtime) =>
        runtime.isAvailable &&
        (runtime.platform ?? "iOS") === "iOS" &&
        compare(runtime.version, MINIMUM_IOS) >= 0,
    )
    .map((runtime) => runtime.version)
    .toSorted(compare);
  const newest = runtimes.at(-1);
  checks.push(
    newest == null
      ? {
          id: "ios-runtime",
          name: "iOS simulator runtime",
          platform: "ios",
          status: "error",
          detail: `no iOS ${MINIMUM_IOS} or later simulator runtime is installed`,
          fix: "Run `xcodebuild -downloadPlatform iOS`.",
        }
      : {
          id: "ios-runtime",
          name: "iOS simulator runtime",
          platform: "ios",
          status: "ok",
          detail: `iOS ${runtimes.join(", iOS ")}`,
        },
  );
  if (newest != null) checks.push(await iosDevices(system));
  return checks;
}

async function iosDevices(system: System): Promise<Check> {
  const listed = await attempt(system, "xcrun", [
    "simctl",
    "list",
    "devices",
    "available",
    "-j",
  ]);
  const devices =
    listed == null
      ? {}
      : (
          JSON.parse(listed) as {
            devices: Record<string, Array<{ name: string; state: string }>>;
          }
        ).devices;
  const simulators: Array<{ name: string; running: boolean }> = [];
  for (const [runtime, list] of Object.entries(devices)) {
    const version = /iOS-(\d+)-(\d+)$/.exec(runtime);
    if (
      version == null ||
      compare(`${version[1]}.${version[2]}`, MINIMUM_IOS) < 0
    )
      continue;
    for (const device of list)
      simulators.push({
        name: `${device.name} (iOS ${version[1]}.${version[2]})`,
        running: device.state === "Booted",
      });
  }
  const paired = await nativeDevices(system.run, ["ios"]);
  const phones = paired.filter((device) => device.isPhone === true);
  const running = [
    ...simulators
      .filter((device) => device.running)
      .map((device) => device.name),
    ...phones.map((phone) => phone.name),
  ];
  if (running.length > 0)
    return {
      id: "ios-devices",
      name: "iOS devices",
      platform: "ios",
      status: "ok",
      detail: running.join(", "),
    };
  const [first] = simulators;
  return {
    id: "ios-devices",
    name: "iOS devices",
    platform: "ios",
    status: "warning",
    detail:
      first == null
        ? `no simulator runs iOS ${MINIMUM_IOS} or later`
        : "no simulator is booted and no iPhone is paired",
    fix:
      first == null
        ? "Add an iPhone simulator in Xcode under Window > Devices and Simulators."
        : `Boot one with \`xcrun simctl boot "${first.name.replace(/ \(iOS [\d.]+\)$/, "")}"\` (or pair an iPhone in Xcode).`,
  };
}

function defaultSdk(system: System): string {
  if (system.os === "darwin")
    return path.join(system.home, "Library", "Android", "sdk");
  if (system.os === "win32")
    return path.join(
      system.env.LOCALAPPDATA ?? path.join(system.home, "AppData", "Local"),
      "Android",
      "Sdk",
    );
  return path.join(system.home, "Android", "Sdk");
}

function androidHome(system: System, sdk: string): string {
  return system.os === "win32"
    ? `setx ANDROID_HOME "${sdk}"`
    : `export ANDROID_HOME="${sdk}"`;
}

function jdkHomes(system: System): Array<string> {
  const homes: Array<string> = [];
  const children = (directory: string): void => {
    for (const child of system.list(directory))
      homes.push(path.join(directory, child));
  };
  if (system.env.JAVA_HOME != null) homes.push(system.env.JAVA_HOME);
  if (system.os === "darwin") {
    children("/Library/Java/JavaVirtualMachines");
    children(path.join(system.home, "Library", "Java", "JavaVirtualMachines"));
  } else if (system.os === "win32") {
    const programs = system.env.ProgramFiles ?? String.raw`C:\Program Files`;
    for (const vendor of [
      "Java",
      "Eclipse Adoptium",
      "Microsoft",
      "Zulu",
      "Amazon Corretto",
    ])
      children(path.join(programs, vendor));
  } else children("/usr/lib/jvm");
  children(path.join(system.home, ".sdkman", "candidates", "java"));
  children(path.join(system.home, ".asdf", "installs", "java"));
  return homes;
}

function jdkCheck(system: System): Check {
  const found = new Set<string>();
  const homes = jdkHomes(system).flatMap((home) => [
    home,
    path.join(home, "Contents", "Home"),
  ]);
  for (const home of homes) {
    const version = /^JAVA_VERSION="([^"]+)"/m.exec(
      system.read(path.join(home, "release")) ?? "",
    )?.[1];
    if (version == null) continue;
    if (major(version) === system.jdk)
      return {
        id: "jdk",
        name: `JDK ${system.jdk}`,
        platform: "android",
        status: "ok",
        detail: `${version} in ${home}`,
      };
    found.add(version);
  }
  return {
    id: "jdk",
    name: `JDK ${system.jdk}`,
    platform: "android",
    status: "error",
    detail:
      found.size === 0
        ? `Gradle runs on JDK ${system.jdk}, but none is installed`
        : `Gradle runs on JDK ${system.jdk}, and only ${[...found].join(", ")} ${found.size === 1 ? "is" : "are"} installed`,
    fix: `Install JDK ${system.jdk} (Temurin ${system.jdk} from adoptium.net, for example), or point JAVA_HOME at one.`,
  };
}

function sdkCheck(system: System): { check: Check; sdk: string | null } {
  const variable = system.env.ANDROID_HOME ?? system.env.ANDROID_SDK_ROOT;
  const fallback = defaultSdk(system);
  const sdk = variable ?? fallback;
  const hasSdk = system.list(sdk).length > 0;
  const base = {
    id: "android-sdk",
    name: "Android SDK",
    platform: "android",
  } as const;
  if (variable != null && hasSdk)
    return { check: { ...base, status: "ok", detail: sdk }, sdk };
  if (variable == null && hasSdk)
    return {
      check: {
        ...base,
        status: "error",
        detail: `the Android SDK is in ${sdk}, but ANDROID_HOME isn't set, so Gradle can't find it`,
        fix: `Run \`${androidHome(system, sdk)}\` and add it to your shell profile.`,
      },
      sdk: null,
    };
  return {
    check: {
      ...base,
      status: "error",
      detail:
        variable == null
          ? "no Android SDK is installed"
          : `ANDROID_HOME points at ${variable}, which holds no Android SDK`,
      fix: `Install Android Studio, which puts the SDK in ${fallback}, then run \`${androidHome(system, fallback)}\`.`,
    },
    sdk: null,
  };
}

function componentChecks(system: System, sdk: string): Array<Check> {
  const pattern = new RegExp(String.raw`^android-${COMPILE_SDK}(?:\.\d+)?$`);
  const sdkmanager = path.join(
    sdk,
    "cmdline-tools",
    "latest",
    "bin",
    system.os === "win32" ? "sdkmanager.bat" : "sdkmanager",
  );
  const platform = {
    id: "android-platform",
    name: `Android ${COMPILE_SDK} SDK Platform`,
    platform: "android",
  } as const;
  const ndk = {
    id: "android-ndk",
    name: "Android NDK",
    platform: "android",
  } as const;
  const hasPlatform = system
    .list(path.join(sdk, "platforms"))
    .some((name) => pattern.test(name));
  const isLicensed =
    system.read(path.join(sdk, "licenses", "android-sdk-license")) != null;
  return [
    hasPlatform
      ? { ...platform, status: "ok", detail: "installed" }
      : isLicensed
        ? {
            ...platform,
            status: "warning",
            detail: "not installed yet, so the first build downloads it",
            fix: `Run \`${sdkmanager} "platforms;android-${COMPILE_SDK}"\` to install it now.`,
          }
        : {
            ...platform,
            status: "error",
            detail:
              "not installed, and Gradle can't download it until you accept the Android SDK licenses",
            fix: `Run \`${sdkmanager} --licenses\`.`,
          },
    system.list(path.join(sdk, "ndk")).includes(NDK_VERSION)
      ? { ...ndk, status: "ok", detail: NDK_VERSION }
      : {
          ...ndk,
          status: "warning",
          detail: `NDK ${NDK_VERSION} isn't installed, so release builds can't strip the app's native libraries`,
          fix: `Run \`${sdkmanager} "ndk;${NDK_VERSION}"\`.`,
        },
  ];
}

async function androidDevices(system: System, sdk: string): Promise<Check> {
  const base = {
    id: "android-devices",
    name: "Android devices",
    platform: "android",
  } as const;
  const running = await nativeDevices(system.run, ["android"]);
  if (running.length > 0)
    return {
      ...base,
      status: "ok",
      detail: running.map((device) => device.name).join(", "),
    };
  const emulator = path.join(
    sdk,
    "emulator",
    system.os === "win32" ? "emulator.exe" : "emulator",
  );
  const avd = ((await attempt(system, emulator, ["-list-avds"])) ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line !== "" && !line.startsWith("INFO"));
  return {
    ...base,
    status: "warning",
    detail: "no emulator is running and no phone is connected",
    fix:
      avd == null
        ? "Create an emulator in Android Studio's Device Manager (or connect a phone with USB debugging on)."
        : `Start one with \`${emulator} -avd ${avd}\` (or connect a phone with USB debugging on).`,
  };
}

async function androidChecks(system: System): Promise<Array<Check>> {
  const { check, sdk } = sdkCheck(system);
  const checks: Array<Check> = [jdkCheck(system), check];
  if (sdk == null) return checks;
  checks.push(...componentChecks(system, sdk));
  const adb = await attempt(system, "adb", ["version"]);
  const tools = path.join(sdk, "platform-tools");
  if (adb == null) {
    checks.push({
      id: "adb",
      name: "adb",
      platform: "android",
      status: "error",
      detail: "adb isn't on your PATH",
      fix:
        system.os === "win32"
          ? `Add ${tools} to your Path.`
          : `Run \`export PATH="${tools}:$PATH"\` and add it to your shell profile.`,
    });
    return checks;
  }
  checks.push(
    {
      id: "adb",
      name: "adb",
      platform: "android",
      status: "ok",
      detail: adb.split("\n", 1)[0]?.trim() ?? "",
    },
    await androidDevices(system, sdk),
  );
  return checks;
}

export function defaultPlatforms(system: System): Array<NativePlatform> {
  return system.os === "darwin" ? ["ios", "android"] : ["android"];
}

export async function doctor(
  system: System,
  platforms: ReadonlyArray<NativePlatform> = defaultPlatforms(system),
): Promise<Array<Check>> {
  return [
    nodeCheck(system),
    ...(platforms.includes("ios") ? await iosChecks(system) : []),
    ...(platforms.includes("android") ? await androidChecks(system) : []),
  ];
}

export function report(checks: Array<Check>): string {
  const lines: Array<string> = [];
  for (const check of checks) {
    lines.push(`${MARK[check.status]} ${check.name}: ${check.detail}`);
    if (check.fix != null) lines.push(`    ${check.fix}`);
  }
  return `${lines.join("\n")}\n`;
}

const execute = promisify(execFile);

export function system(): System {
  const engines = JSON.parse(
    readFileSync(path.join(import.meta.dirname, "..", "package.json"), "utf8"),
  ) as { engines: { node: string } };
  const daemon = readFileSync(
    path.join(
      host("android").directory,
      "gradle",
      "gradle-daemon-jvm.properties",
    ),
    "utf8",
  );
  return {
    os: process.platform,
    env,
    home: os.homedir(),
    node: process.versions.node,
    minimumNode: major(engines.engines.node.replace(/^\D+/, "")),
    jdk: Number(/^toolchainVersion=(\d+)/m.exec(daemon)?.[1] ?? 0),
    run: async (command, args) => {
      const { stdout } = await execute(command, args, { timeout: 60_000 });
      return stdout;
    },
    read: (file) => {
      try {
        return readFileSync(file, "utf8");
      } catch {
        return null;
      }
    },
    list: (directory) => {
      try {
        return readdirSync(directory);
      } catch {
        return [];
      }
    },
  };
}
