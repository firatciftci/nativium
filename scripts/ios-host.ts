import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { License } from "#core/native/output";
import { runXcode, sourceLicense } from "#cli/hosts";
import { frameworkInfo } from "./ios-frameworks.ts";

const root = path.resolve(import.meta.dirname, "..");
const ios = path.join(root, "hosts", "ios");
const out = path.join(ios, "Frameworks", "Host");

const SWIFT = [
  "NativiumCrypto",
  "NativiumServiceExtension",
  "NativiumShareExtension",
  "Nativium",
  "Nuke",
  "NativiumGeolocation",
  "NativiumSpeech",
  "NativiumCapture",
  "NativiumContacts",
  "NativiumCredentials",
  "NativiumReview",
  "NativiumAppleSignIn",
  "NativiumPurchases",
];
const SLICES = [
  {
    sdk: "iphoneos",
    platform: "iPhoneOS",
    destination: "generic/platform=iOS",
  },
  {
    sdk: "iphonesimulator",
    platform: "iPhoneSimulator",
    destination: "generic/platform=iOS Simulator",
  },
];
const FLAVORS = ["Release", "Debug"];
const ENGINE_MODULE_MAP =
  'framework module NativiumEngine {\n  umbrella "Headers"\n  export *\n  module * { export * }\n}\n';

function run(command: string, args: Array<string>): void {
  execFileSync(command, args, { cwd: root, stdio: "inherit" });
}

function overlay(directory: string, isDebug: boolean): string {
  mkdirSync(directory, { recursive: true });
  for (const entry of readdirSync(ios))
    if (entry === "Sources")
      cpSync(path.join(ios, entry), path.join(directory, entry), {
        recursive: true,
      });
    else if (![".build", ".swiftpm", "Package.resolved"].includes(entry))
      symlinkSync(path.join(ios, entry), path.join(directory, entry));
  if (isDebug) writeFileSync(path.join(directory, "CDP"), "");
  return directory;
}

function framework(
  products: string,
  name: string,
  platform: string,
  target: string,
): string {
  const bundle = path.join(target, `${name}.framework`);
  mkdirSync(path.join(bundle, "Modules"), { recursive: true });
  run("libtool", [
    "-static",
    "-o",
    path.join(bundle, name),
    path.join(products, `${name}.o`),
  ]);
  writeFileSync(path.join(bundle, "Info.plist"), frameworkInfo(name, platform));
  if (name === "NativiumEngine") {
    cpSync(
      path.join(ios, "Sources", "NativiumEngine", "include"),
      path.join(bundle, "Headers"),
      { recursive: true },
    );
    writeFileSync(
      path.join(bundle, "Modules", "module.modulemap"),
      ENGINE_MODULE_MAP,
    );
    return bundle;
  }
  const module = path.join(bundle, "Modules", `${name}.swiftmodule`);
  mkdirSync(module);
  const built = path.join(products, `${name}.swiftmodule`);
  for (const file of readdirSync(built))
    if (/^[^.]+\.(?:(?:private\.)?swiftinterface|swiftdoc)$/.test(file))
      cpSync(path.join(built, file), path.join(module, file));
  return bundle;
}

function packageLicenses(derived: string): Array<License> {
  const packages = path.join(derived, "SourcePackages");
  const state = JSON.parse(
    readFileSync(path.join(packages, "workspace-state.json"), "utf8"),
  ) as {
    object: {
      dependencies: Array<{
        packageRef: { name: string };
        state: { checkoutState: { version: string } };
        subpath: string;
      }>;
    };
  };
  return state.object.dependencies.map((item) =>
    sourceLicense(
      item.packageRef.name,
      item.state.checkoutState.version,
      path.join(packages, "checkouts", item.subpath),
    ),
  );
}

export function xcodeVersion(): string {
  const match = /Xcode (\d+\.\d+(?:\.\d+)?)/.exec(
    execFileSync("xcodebuild", ["-version"], { encoding: "utf8" }),
  );
  if (match?.[1] == null) throw new Error("xcodebuild -version names no Xcode");
  return match[1];
}

export function buildHost(): void {
  const scratch = mkdtempSync(path.join(tmpdir(), "nativium-host-"));
  rmSync(out, { recursive: true, force: true });
  if (!existsSync(path.join(ios, "Frameworks", "hermes-cdp")))
    throw new Error(
      "the debugger build of Hermes is missing; run node scripts/hermes.ts cdp",
    );
  for (const flavor of FLAVORS) {
    const isDebug = flavor === "Debug";
    const derived = path.join(scratch, `${flavor}-derived`);
    const pkg = overlay(path.join(scratch, flavor), isDebug);
    const built = new Map<string, Array<string>>();
    for (const slice of SLICES) {
      runXcode(
        [
          "-scheme",
          "Nativium-Package",
          "-configuration",
          flavor,
          "-destination",
          slice.destination,
          "-derivedDataPath",
          derived,
          "-quiet",
          "ARCHS=arm64",
          "BUILD_LIBRARY_FOR_DISTRIBUTION=YES",
          "DEBUG_INFORMATION_FORMAT=dwarf",
          "OTHER_CPLUSPLUSFLAGS=$(inherited) -Xclang --dependent-lib=c++",
          "build",
        ],
        pkg,
      );
      const products = path.join(
        derived,
        "Build",
        "Products",
        `${flavor}-${slice.sdk}`,
      );
      for (const name of [...SWIFT, "NativiumEngine"])
        built.set(name, [
          ...(built.get(name) ?? []),
          framework(
            products,
            name,
            slice.platform,
            path.join(scratch, "frameworks", flavor, slice.sdk),
          ),
        ]);
    }
    for (const [name, slices] of built)
      run("xcodebuild", [
        "-create-xcframework",
        "-allow-internal-distribution",
        ...slices.flatMap((slice) => ["-framework", slice]),
        "-output",
        path.join(out, flavor, `${name}.xcframework`),
      ]);
  }
  writeFileSync(
    path.join(out, "licenses.json"),
    `${JSON.stringify(packageLicenses(path.join(scratch, "Release-derived")))}\n`,
  );
  writeFileSync(path.join(out, "xcode"), `${xcodeVersion()}\n`);
  rmSync(scratch, { recursive: true, force: true });
}

if (import.meta.main) buildHost();
