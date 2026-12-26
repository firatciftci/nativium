import type { License } from "@nativium/core/internal/build";
import type {
  IosExtension,
  IosProject,
  PlistValue,
  PrivacyConfig,
  SwiftPackage,
  XcodeFile,
  XcodeProject,
  XcodeSettings,
  XcodeTarget,
} from "@nativium/core/internal/specs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { App, Shell } from "./build.ts";
import type { Host } from "./hosts.ts";
import type { LinkedPackage, References } from "./link.ts";
import { DEV_ENGINE, devEngine } from "./engine.ts";
import {
  escapeXml,
  host,
  lockHost,
  run,
  runXcode,
  sourceLicense,
  stage,
  stageLicenses,
  write,
  xcodeCache,
} from "./hosts.ts";
import { explain, sourcesOf, swiftModule } from "./link.ts";
import { DEV_SCHEME } from "./phones.ts";
import { writeHostSpecs } from "./specs.ts";
import { writeBundleManifest } from "./updates.ts";
import { embedNativeWasm, precompileWasm } from "./wasm.ts";

export const OPTIONAL_UNITS = new Set([
  "NativiumAudio",
  "NativiumGPU",
  "NativiumRecorder",
  "NativiumSubtle",
  "NativiumWasm",
  "NativiumWebP",
  "NativiumWebRTC",
]);

export const MINIMUM_IOS = "26.0";

const MINIMUM_XCODE = "27.2";

export function isPrebuilt(directory: string): boolean {
  return !existsSync(path.join(directory, "Sources"));
}

export function minimumXcode(directory = host("ios").directory): string {
  const stamp = path.join(directory, "Frameworks", "Host", "xcode");
  return isPrebuilt(directory) && existsSync(stamp)
    ? readFileSync(stamp, "utf8").trim()
    : MINIMUM_XCODE;
}

export function xcodeError(
  output: string,
  minimum = minimumXcode(),
): string | null {
  const version = /Xcode (\d+(?:\.\d+)*)/.exec(output);
  const have = (version?.[1] ?? "0").split(".").map(Number);
  const need = minimum.split(".").map(Number);
  const order = need
    .map((part, index) => (have[index] ?? 0) - part)
    .find((difference) => difference !== 0);
  if (order == null || order > 0) return null;
  const reason =
    minimum === MINIMUM_XCODE
      ? "which reads Xcode's JSON project format"
      : "which built Nativium's iOS frameworks";
  return `building for iOS needs Xcode ${minimum} or later, ${reason}; this Mac has ${version?.[0] ?? "no Xcode"}`;
}

function checkXcode(): void {
  const error = xcodeError(
    execFileSync("xcodebuild", ["-version"], { encoding: "utf8" }),
  );
  if (error != null) throw new Error(error);
}

async function prepare(ios: Host, shell: Shell): Promise<void> {
  checkXcode();
  if (ios.checkout != null) {
    writeHostSpecs(ios.checkout);
    const { prepareFrameworks } = (await import(
      pathToFileURL(path.join(ios.checkout, "scripts", "ios-frameworks.ts"))
        .href
    )) as { prepareFrameworks: (units: Array<string>) => Promise<void> };
    await prepareFrameworks(shell.linked.units.ios);
    return;
  }
  if (
    !existsSync(
      path.join(ios.directory, "Frameworks", "NativiumCore.xcframework"),
    ) ||
    (isPrebuilt(ios.directory) &&
      !existsSync(path.join(ios.directory, "Frameworks", "Host")))
  )
    throw new Error(`${ios.directory} is missing its frameworks; reinstall it`);
}

function color(hex: string): Record<string, string> {
  const match = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex);
  if (match == null)
    throw new Error(`${hex} is not a color; use the #rrggbb form`);
  const [red = "0", green = "0", blue = "0"] = match
    .slice(1)
    .map((part) => (Number.parseInt(part, 16) / 255).toFixed(3));
  return { red, green, blue, alpha: "1.000" };
}

function resize(source: string, size: number, target: string): void {
  mkdirSync(path.dirname(target), { recursive: true });
  execFileSync("sips", ["-Z", String(size), source, "--out", target], {
    stdio: "ignore",
  });
}

function catalog(shell: Shell, project: string): void {
  const assets = path.join(project, "Assets.xcassets");
  const info = { author: "xcode", version: 1 };
  rmSync(assets, { recursive: true, force: true });
  write(path.join(assets, "Contents.json"), JSON.stringify({ info }));
  resize(shell.icon, 1024, path.join(assets, "AppIcon.appiconset", "icon.png"));
  write(
    path.join(assets, "AppIcon.appiconset", "Contents.json"),
    JSON.stringify({
      images: [
        {
          filename: "icon.png",
          idiom: "universal",
          platform: "ios",
          size: "1024x1024",
        },
      ],
      info,
    }),
  );
  resize(
    shell.splash.image,
    240,
    path.join(assets, "LaunchImage.imageset", "launch.png"),
  );
  write(
    path.join(assets, "LaunchImage.imageset", "Contents.json"),
    JSON.stringify({
      images: [{ filename: "launch.png", idiom: "universal", scale: "3x" }],
      info,
    }),
  );
  write(
    path.join(assets, "LaunchBackground.colorset", "Contents.json"),
    JSON.stringify({
      colors: [
        {
          color: {
            "color-space": "srgb",
            components: color(shell.splash.background),
          },
          idiom: "universal",
        },
      ],
      info,
    }),
  );
}

function registration(
  packages: Array<LinkedPackage>,
  units: Array<string>,
): string {
  const modules = packages.map((item) => item.module);
  const imports = [...units, ...modules]
    .map((name) => `import ${name}\n`)
    .join("");
  const registered = [
    ...units.map((unit) => `\n  register${unit}()`),
    ...modules.map((name) => `\n  ${name}.registerNativium()`),
  ].join("");
  return `import Nativium\n${imports}\n@MainActor\nfunc registerAppModules() {${registered}${registered === "" ? "" : "\n"}}\n`;
}

function packageName(url: string): string {
  return path.basename(url).replace(/\.git$/, "");
}

function plistValue(value: PlistValue, indent: string): string {
  if (typeof value === "string")
    return `${indent}<string>${escapeXml(value)}</string>\n`;
  if (typeof value === "boolean") return `${indent}<${value} />\n`;
  if (typeof value === "number")
    return Number.isSafeInteger(value)
      ? `${indent}<integer>${value}</integer>\n`
      : `${indent}<real>${value}</real>\n`;
  const inner = `${indent}  `;
  if (Array.isArray(value))
    return `${indent}<array>\n${value.map((item) => plistValue(item, inner)).join("")}${indent}</array>\n`;
  const entries = Object.entries(value)
    .map(
      ([key, item]) =>
        `${inner}<key>${escapeXml(key)}</key>\n${plistValue(item, inner)}`,
    )
    .join("");
  return `${indent}<dict>\n${entries}${indent}</dict>\n`;
}

export function plist(value: Record<string, PlistValue>): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "https://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n${plistValue(value, "")}</plist>\n`;
}

type AccessedApi = { type: string; reasons: Array<string> };

const HOST_PRIVACY: Array<AccessedApi> = [
  { type: "NSPrivacyAccessedAPICategoryUserDefaults", reasons: ["CA92.1"] },
  {
    type: "NSPrivacyAccessedAPICategoryFileTimestamp",
    reasons: ["C617.1", "3B52.1"],
  },
  { type: "NSPrivacyAccessedAPICategorySystemBootTime", reasons: ["35F9.1"] },
  { type: "NSPrivacyAccessedAPICategoryDiskSpace", reasons: ["E174.1"] },
];

const REQUIRED_REASON_SYMBOLS: Array<AccessedApi & { symbols: RegExp }> = [
  {
    type: "NSPrivacyAccessedAPICategoryFileTimestamp",
    reasons: ["C617.1"],
    symbols:
      /^_(?:stat|fstat|fstatat|lstat|getattrlist|getattrlistbulk|fgetattrlist|getattrlistat)(?:\$INODE64)?$/,
  },
  {
    type: "NSPrivacyAccessedAPICategorySystemBootTime",
    reasons: ["35F9.1"],
    symbols: /^_mach_absolute_time$/,
  },
  {
    type: "NSPrivacyAccessedAPICategoryDiskSpace",
    reasons: ["E174.1"],
    symbols: /^_(?:statfs|fstatfs|statvfs|fstatvfs|getfsstat)(?:\$INODE64)?$/,
  },
];

const RESTORATION_ACTIVITY = "dev.nativium.restoration";

function activityTypes(info: Record<string, PlistValue> = {}): Array<string> {
  const declared = info.NSUserActivityTypes;
  const types = Array.isArray(declared)
    ? declared.filter((type) => typeof type === "string")
    : [];
  return [...new Set([RESTORATION_ACTIVITY, ...types])];
}

export function requiredReasons(imported: Array<string>): Array<AccessedApi> {
  return REQUIRED_REASON_SYMBOLS.filter(({ symbols }) =>
    imported.some((symbol) => symbols.test(symbol)),
  ).map(({ type, reasons }) => ({ type, reasons }));
}

export function privacyManifest(
  privacy: PrivacyConfig = {},
  base: Array<AccessedApi> = HOST_PRIVACY,
): Record<string, PlistValue> {
  const reasons = new Map<string, Set<string>>();
  for (const { type, reasons: listed } of [
    ...base,
    ...(privacy.accessedApiTypes ?? []),
  ])
    for (const reason of listed)
      reasons.set(type, (reasons.get(type) ?? new Set()).add(reason));
  return {
    NSPrivacyTracking: privacy.tracking ?? false,
    NSPrivacyTrackingDomains: privacy.trackingDomains ?? [],
    NSPrivacyCollectedDataTypes: privacy.collectedDataTypes ?? [],
    NSPrivacyAccessedAPITypes: [...reasons].map(([type, listed]) => ({
      NSPrivacyAccessedAPIType: type,
      NSPrivacyAccessedAPITypeReasons: [...listed],
    })),
  };
}

const EXTENSIONS: Record<
  IosExtension["kind"],
  { type: string; info: Record<string, PlistValue> }
> = {
  "notification-service": {
    type: "app-extension",
    info: {
      NSExtension: {
        NSExtensionPointIdentifier: "com.apple.usernotifications.service",
        NSExtensionPrincipalClass: "$(PRODUCT_MODULE_NAME).NotificationService",
      },
    },
  },
  "notification-content": {
    type: "app-extension",
    info: {
      NSExtension: {
        NSExtensionPointIdentifier:
          "com.apple.usernotifications.content-extension",
        NSExtensionPrincipalClass:
          "$(PRODUCT_MODULE_NAME).NotificationViewController",
      },
    },
  },
  widget: {
    type: "app-extension",
    info: {
      NSExtension: {
        NSExtensionPointIdentifier: "com.apple.widgetkit-extension",
      },
    },
  },
  share: {
    type: "app-extension",
    info: {
      NSExtension: {
        NSExtensionPointIdentifier: "com.apple.share-services",
        NSExtensionPrincipalClass: "$(PRODUCT_MODULE_NAME).ShareViewController",
      },
    },
  },
  intents: {
    type: "extensionkit-extension",
    info: {
      EXAppExtensionAttributes: {
        EXExtensionPointIdentifier: "com.apple.appintents-extension",
      },
    },
  },
};

function isDict(
  value: PlistValue | undefined,
): value is Record<string, PlistValue> {
  return typeof value === "object" && !Array.isArray(value);
}

function overlay(
  base: Record<string, PlistValue>,
  over: Record<string, PlistValue>,
): Record<string, PlistValue> {
  const out = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const current = out[key];
    out[key] =
      isDict(current) && isDict(value) ? overlay(current, value) : value;
  }
  return out;
}

type Phase = "compile-sources" | "resources" | "frameworks";

const LIBRARY = "library.static";
const IMPORTS = "NativiumImports";
const MODULES = "Modules.swift";

type TargetSpec = {
  name: string;
  type: string;
  folders: Array<{ path: string }>;
  files: Array<{ path: string; phase: Phase; type?: string }>;
  products: Array<PackageProduct>;
  settings: XcodeSettings;
  info?: Record<string, PlistValue>;
  entitlements?: Record<string, PlistValue>;
};

const EMBED: Record<
  string,
  { name: string; "bundle-base-path": string; "relative-path"?: string }
> = {
  "app-extension": {
    name: "Embed Foundation Extensions",
    "bundle-base-path": "plugins-directory",
  },
  "extensionkit-extension": {
    name: "Embed ExtensionKit Extensions",
    "bundle-base-path": "build-products-directory",
    "relative-path": "$(EXTENSIONS_FOLDER_PATH)",
  },
};

const BUNDLE_INFO: Record<string, PlistValue> = {
  CFBundleDevelopmentRegion: "$(DEVELOPMENT_LANGUAGE)",
  CFBundleExecutable: "$(EXECUTABLE_NAME)",
  CFBundleIdentifier: "$(PRODUCT_BUNDLE_IDENTIFIER)",
  CFBundleInfoDictionaryVersion: "6.0",
  CFBundleName: "$(PRODUCT_NAME)",
  CFBundlePackageType: "$(PRODUCT_BUNDLE_PACKAGE_TYPE)",
};

const PROJECT_SETTINGS: XcodeSettings = {
  ALWAYS_SEARCH_USER_PATHS: "NO",
  CLANG_ENABLE_MODULES: "YES",
  CLANG_ENABLE_OBJC_ARC: "YES",
  COPY_PHASE_STRIP: "NO",
  "DEBUG_INFORMATION_FORMAT[config=Debug]": "dwarf",
  "DEBUG_INFORMATION_FORMAT[config=Release]": "dwarf-with-dsym",
  "ENABLE_NS_ASSERTIONS[config=Release]": "NO",
  "ENABLE_TESTABILITY[config=Debug]": "YES",
  "GCC_OPTIMIZATION_LEVEL[config=Debug]": "0",
  "GCC_PREPROCESSOR_DEFINITIONS[config=Debug]": ["DEBUG=1", "$(inherited)"],
  IPHONEOS_DEPLOYMENT_TARGET: MINIMUM_IOS,
  LD_RUNPATH_SEARCH_PATHS: [
    "$(inherited)",
    "@executable_path/Frameworks",
    "@executable_path/../../Frameworks",
  ],
  "ONLY_ACTIVE_ARCH[config=Debug]": "YES",
  SDKROOT: "iphoneos",
  "SWIFT_ACTIVE_COMPILATION_CONDITIONS[config=Debug]": "DEBUG $(inherited)",
  "SWIFT_COMPILATION_MODE[config=Release]": "wholemodule",
  "SWIFT_OPTIMIZATION_LEVEL[config=Debug]": "-Onone",
  "SWIFT_OPTIMIZATION_LEVEL[config=Release]": "-O",
  SWIFT_VERSION: "6.0",
  TARGETED_DEVICE_FAMILY: "1,2",
};

function objectId(kind: string, name: string): string {
  return createHash("sha256")
    .update(`${kind}:${name}`)
    .digest("hex")
    .slice(0, 24)
    .toUpperCase();
}

function projectPath(project: string, file: string): string {
  const absolute = path.resolve(project, file);
  const relative = path.relative(project, absolute);
  return relative.startsWith("..") ? absolute : relative;
}

function extensionTarget(
  shell: Shell,
  extension: IosExtension,
  group: string,
): TargetSpec {
  const name = extension.name ?? path.basename(extension.sources);
  const kind = EXTENSIONS[extension.kind];
  return {
    name,
    type: kind.type,
    folders: [{ path: extension.sources }],
    files: [],
    products: [],
    settings: {
      PRODUCT_NAME: name,
      PRODUCT_BUNDLE_IDENTIFIER: `${shell.id}.${name}`,
    },
    info: overlay(
      {
        CFBundleDisplayName: name,
        ...versionInfo(shell),
        ...kind.info,
        nativiumAppGroup: group,
      },
      extension.info ?? {},
    ),
    entitlements: {
      ...extension.entitlements,
      "com.apple.security.application-groups": [group],
    },
  };
}

type PackageProduct = { package?: string; product: string };

function productsOf(packages: Array<SwiftPackage>): Array<PackageProduct> {
  return packages.flatMap((item) =>
    item.products.map((product) => ({
      package: packageName(item.url),
      product,
    })),
  );
}

function generatedFor(project: string, { module }: LinkedPackage): string {
  return path.join(project, "Generated", "Packages", module);
}

function packageTarget(project: string, linked: LinkedPackage): TargetSpec {
  const { module, ios } = linked;
  return {
    name: module,
    type: LIBRARY,
    folders: [
      { path: sourcesOf(linked, "ios") },
      { path: generatedFor(project, linked) },
    ],
    files: [],
    products: [],
    settings: { ...ios.settings, PRODUCT_NAME: module, SKIP_INSTALL: "YES" },
  };
}

function importsTarget(
  project: string,
  packages: Array<SwiftPackage>,
): TargetSpec {
  return {
    name: IMPORTS,
    type: "framework",
    folders: [{ path: path.join(project, "Generated", IMPORTS) }],
    files: [],
    products: [{ product: "Nativium" }, ...productsOf(packages)],
    settings: {
      PRODUCT_NAME: IMPORTS,
      PRODUCT_BUNDLE_IDENTIFIER: `dev.nativium.${IMPORTS}`,
      GENERATE_INFOPLIST_FILE: "YES",
      MACH_O_TYPE: "staticlib",
      CODE_SIGNING_ALLOWED: "NO",
      SKIP_INSTALL: "YES",
    },
  };
}

const LINKER_SETTINGS = [
  "FRAMEWORK_SEARCH_PATHS",
  "LIBRARY_SEARCH_PATHS",
  "OTHER_LDFLAGS",
];

function linkerSettings(
  own: Record<string, string> = {},
  packages: Array<LinkedPackage>,
): XcodeSettings {
  if (packages.length === 0) return {};
  const settings = packages
    .map((item) => item.ios.settings)
    .filter((item) => item !== own);
  const out: XcodeSettings = {};
  for (const key of LINKER_SETTINGS) {
    const values = [own, ...settings]
      .map((item) => item[key])
      .filter((value) => value != null);
    if (key === "OTHER_LDFLAGS")
      values.push(
        ...packages.flatMap(({ module }) => [
          "-force_load",
          `"$(BUILT_PRODUCTS_DIR)/lib${module}.a"`,
        ]),
      );
    if (values.length > 0) out[key] = ["$(inherited)", ...new Set(values)];
  }
  return out;
}

const PUSH_SERVICE = "NativiumPush";
const BUNDLE_FOLDER = "app";

function pushService(
  shell: Shell,
  project: string,
  group: string,
  isLocal: boolean,
): TargetSpec {
  return {
    name: PUSH_SERVICE,
    type: "app-extension",
    folders: [
      { path: path.join(project, "Generated", PUSH_SERVICE, "Sources") },
    ],
    files: [],
    products: [{ product: "NativiumServiceExtension" }],
    settings: {
      PRODUCT_NAME: PUSH_SERVICE,
      PRODUCT_BUNDLE_IDENTIFIER: `${shell.id}.${PUSH_SERVICE}`,
    },
    info: {
      CFBundleDisplayName: PUSH_SERVICE,
      ...versionInfo(shell),
      ...EXTENSIONS["notification-service"].info,
      nativiumAppGroup: group,
      ...(isLocal && {
        NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
      }),
    },
    entitlements: { "com.apple.security.application-groups": [group] },
  };
}

const SHARE_SERVICE = "NativiumShare";

export function shareScheme(id: string): string {
  return `${id.toLowerCase()}.share`;
}

function shareService(
  shell: Shell,
  project: string,
  group: string,
  rule: string,
): TargetSpec {
  return {
    name: SHARE_SERVICE,
    type: "app-extension",
    folders: [
      { path: path.join(project, "Generated", SHARE_SERVICE, "Sources") },
    ],
    files: [],
    products: [{ product: "NativiumShareExtension" }],
    settings: {
      PRODUCT_NAME: SHARE_SERVICE,
      PRODUCT_BUNDLE_IDENTIFIER: `${shell.id}.${SHARE_SERVICE}`,
    },
    info: {
      CFBundleDisplayName: shell.name,
      ...versionInfo(shell),
      NSExtension: {
        NSExtensionPointIdentifier: "com.apple.share-services",
        NSExtensionPrincipalClass: "$(PRODUCT_MODULE_NAME).ShareViewController",
        NSExtensionAttributes: { NSExtensionActivationRule: rule },
      },
      nativiumAppGroup: group,
      nativiumShareScheme: shareScheme(shell.id),
    },
    entitlements: { "com.apple.security.application-groups": [group] },
  };
}

function swiftPackages(
  packages: Array<SwiftPackage>,
): XcodeProject["packages"] {
  const out = new Map<string, XcodeProject["packages"][number]>();
  for (const item of packages) {
    const name = packageName(item.url);
    const entry = {
      kind: "remote" as const,
      repository: item.url,
      version:
        item.exact == null
          ? { "up-to-next-major-version": item.from ?? "1.0.0" }
          : { version: item.exact },
    };
    const existing = out.get(name);
    if (existing != null && JSON.stringify(existing) !== JSON.stringify(entry))
      throw new Error(
        `the Swift package ${name} is linked twice with different versions (${JSON.stringify(existing)} and ${JSON.stringify(entry)}); ask for one version`,
      );
    out.set(name, entry);
  }
  return [...out.values()];
}

function linkProperties(
  id: string,
  urlSchemes: Array<string> | undefined,
  isDev: boolean,
  isShared: boolean,
): Record<string, unknown> {
  const schemes = [
    ...(urlSchemes ?? []),
    ...(isDev ? [DEV_SCHEME] : []),
    ...(isShared ? [shareScheme(id)] : []),
  ];
  return {
    ...(schemes.length > 0 && {
      CFBundleURLTypes: [{ CFBundleURLName: id, CFBundleURLSchemes: schemes }],
    }),
    ...(isDev && {
      NSLocalNetworkUsageDescription:
        "Nativium connects to the dev server on your computer over your local network.",
    }),
  };
}

const EXTENSION: Record<string, string> = {
  application: "app",
  framework: "framework",
};

function productMembership(
  type: string,
  app: string,
  libraries: Array<string>,
): XcodeFile {
  if (type === LIBRARY) return { "target-membership": [`${app}/frameworks`] };
  if (type === "framework")
    return {
      "target-membership": libraries.map((name) => `${name}/frameworks`),
    };
  const embed = EMBED[type];
  if (embed == null) return {};
  return {
    "target-membership": [
      {
        "build-phase": `${app}/copy/${embed.name}`,
        "code-sign-on-copy": true,
        "header-preservation": "remove-on-copy",
      },
    ],
  };
}

function xcodeProject(
  project: string,
  [app, ...others]: [TargetSpec, ...Array<TargetSpec>],
  packages: XcodeProject["packages"],
  locales: Array<string>,
): XcodeProject {
  const files: Array<XcodeFile> = [];
  const products: Array<XcodeFile> = [];
  const targets: Array<XcodeTarget> = [];
  const libraries = others
    .filter((target) => target.type === LIBRARY)
    .map((target) => target.name);
  const copies = Object.entries(EMBED)
    .filter(([type]) => others.some((target) => target.type === type))
    .map(([, phase]) => ({ kind: "copy" as const, ...phase }));
  for (const target of [app, ...others]) {
    const isApp = target === app;
    const product =
      target.type === LIBRARY
        ? `lib${target.name}.a`
        : `${target.name}.${EXTENSION[target.type] ?? "appex"}`;
    for (const folder of target.folders)
      files.push({
        kind: "folder",
        path: projectPath(project, folder.path),
        "target-membership": [target.name],
      });
    for (const file of target.files)
      files.push({
        path: projectPath(project, file.path),
        ...(file.type != null && { type: file.type }),
        "target-membership": [`${target.name}/${file.phase}`],
      });
    products.push({
      path: `<PRODUCTS>/${product}`,
      id: objectId("product", target.name),
      index: false,
      ...productMembership(target.type, app.name, libraries),
    });
    targets.push({
      name: target.name,
      id: objectId("target", target.name),
      product: `Products/${product}`,
      "product-type": target.type,
      ...(isApp &&
        others.length > 0 && { dependencies: others.map(({ name }) => name) }),
      ...(target.type === LIBRARY && { dependencies: [IMPORTS] }),
      "build-phases": [
        "compile-sources",
        ...(target.type === LIBRARY ? [] : ["resources"]),
        "frameworks",
        ...(isApp ? copies : []),
      ],
      "package-product-members": target.products.map((item) => ({
        ...(item.package != null && { package: item.package }),
        "product-name": item.product,
        "build-phase": { "build-phase": "frameworks" },
      })),
      "build-settings": target.settings,
    });
  }
  return {
    "default-configuration": "Release",
    configurations: ["Debug", "Release"],
    localizations: { development: "en", supported: ["Base", ...locales] },
    packages,
    files: [...files, { kind: "group", name: "Products", children: products }],
    targets,
    "build-settings": { ...PROJECT_SETTINGS },
  };
}

function versionInfo(shell: Shell): Record<string, string> {
  return {
    CFBundleShortVersionString: shell.version.replace(/[+-].*/, ""),
    CFBundleVersion: String(shell.build),
  };
}

function appInfo(
  shell: Shell,
  group: string | null,
): Record<string, PlistValue> {
  const isDev = shell.stamp != null;
  const native = shell.linked.ios;
  return {
    CFBundleDisplayName: shell.name,
    ...versionInfo(shell),
    CADisableMinimumFrameDurationOnPhone: true,
    UILaunchScreen: {
      UIColorName: "LaunchBackground",
      UIImageName: "LaunchImage",
    },
    UIApplicationSceneManifest: { UIApplicationSupportsMultipleScenes: false },
    UISupportedInterfaceOrientations: [
      "UIInterfaceOrientationPortrait",
      "UIInterfaceOrientationLandscapeLeft",
      "UIInterfaceOrientationLandscapeRight",
    ],
    "UISupportedInterfaceOrientations~ipad": [
      "UIInterfaceOrientationPortrait",
      "UIInterfaceOrientationPortraitUpsideDown",
      "UIInterfaceOrientationLandscapeLeft",
      "UIInterfaceOrientationLandscapeRight",
    ],
    ...(native.backgroundModes != null && {
      UIBackgroundModes: native.backgroundModes,
    }),
    ...linkProperties(
      shell.id,
      native.urlSchemes,
      isDev,
      native.shareService != null,
    ),
    ITSAppUsesNonExemptEncryption: false,
    ...native.info,
    NSUserActivityTypes: activityTypes(native.info),
    ...(group != null && { nativiumAppGroup: group }),
    ...(shell.origin != null && { nativiumOrigin: shell.origin }),
    ...(shell.updates != null && { nativiumUpdates: shell.updates }),
    ...(shell.stamp != null && { nativiumSourceStamp: shell.stamp }),
    ...(shell.driver && { nativiumDriver: true }),
    ...((isDev || shell.driver) && {
      NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
    }),
  };
}

export function iosProject(
  shell: Shell,
  ios: Host,
  project: string,
): IosProject {
  const isDev = shell.stamp != null;
  const { linked } = shell;
  const native = linked.ios;
  const generated = path.join(project, "Generated");
  const locales = Object.keys(linked.localized);
  const group = native.appGroup ?? `group.${shell.id}`;
  const isGrouped =
    native.pushService === true ||
    native.shareService != null ||
    native.appGroup != null ||
    (native.extensions?.length ?? 0) > 0;
  const extensions = [
    ...(native.extensions ?? []).map((extension) =>
      extensionTarget(shell, extension, group),
    ),
    ...(native.pushService === true
      ? [pushService(shell, project, group, isDev || shell.driver)]
      : []),
    ...(native.shareService == null
      ? []
      : [shareService(shell, project, group, native.shareService)]),
  ];
  const entitlements = isGrouped
    ? {
        ...native.entitlements,
        "com.apple.security.application-groups": [group],
      }
    : native.entitlements;
  const packages = native.packages ?? [];
  const app: TargetSpec = {
    name: shell.product,
    type: "application",
    folders: [
      ...(locales.length > 0
        ? [{ path: path.join(generated, "Localized") }]
        : []),
      { path: isDev ? path.join(ios.directory, "DevApp", "App") : "Sources" },
    ],
    files: [
      { path: "Assets.xcassets", phase: "resources" },
      { path: path.join(generated, MODULES), phase: "compile-sources" },
      {
        path: path.join(generated, "PrivacyInfo.xcprivacy"),
        phase: "resources",
      },
      ...(native.resources ?? []).map((resource) => ({
        path: resource,
        phase: resource.endsWith(".metal")
          ? ("compile-sources" as const)
          : ("resources" as const),
      })),
      ...(isDev
        ? [path.join(project, "engine", DEV_ENGINE)]
            .filter((file) => existsSync(file))
            .map((file) => ({ path: file, phase: "resources" as const }))
        : [
            {
              path: BUNDLE_FOLDER,
              phase: "resources" as const,
              type: "folder",
            },
            ...(existsSync(path.join(project, "wasm", "code.s"))
              ? [{ path: "wasm/code.s", phase: "compile-sources" as const }]
              : []),
          ]),
      ...(native.frameworks ?? []).map((framework) => ({
        path: `<SDK>/System/Library/Frameworks/${framework.endsWith(".framework") ? framework : `${framework}.framework`}`,
        phase: "frameworks" as const,
      })),
    ],
    products: [
      { product: "Nativium" },
      ...linked.units.ios
        .filter(
          (product) =>
            !OPTIONAL_UNITS.has(product) ||
            existsSync(
              path.join(ios.directory, "Frameworks", `${product}.xcframework`),
            ),
        )
        .map((product) => ({ product })),
      ...productsOf(packages),
    ],
    settings: {
      PRODUCT_NAME: shell.product,
      ...(shell.product.toLowerCase() === BUNDLE_FOLDER && {
        EXECUTABLE_NAME: `${shell.product}Main`,
      }),
      PRODUCT_BUNDLE_IDENTIFIER: shell.id,
      ASSETCATALOG_COMPILER_APPICON_NAME: "AppIcon",
      ...native.settings,
      ...linkerSettings(native.settings, linked.packages),
    },
    info: appInfo(shell, isGrouped ? group : null),
    ...(entitlements != null && { entitlements }),
  };
  const spec: IosProject = {
    project: xcodeProject(
      project,
      [
        app,
        ...(linked.packages.length > 0
          ? [importsTarget(project, packages)]
          : []),
        ...linked.packages.map((item) => packageTarget(project, item)),
        ...extensions,
      ],
      [{ kind: "local", path: ios.directory }, ...swiftPackages(packages)],
      locales,
    ),
    plists: Object.fromEntries(
      [app, ...extensions].map((target) => [
        target.name,
        {
          info: target.info ?? {},
          ...(target.entitlements != null && {
            entitlements: target.entitlements,
          }),
        },
      ]),
    ),
  };
  shell.hooks?.ios?.(spec);
  return spec;
}

export function iosNeeds(
  { product }: Shell,
  { plists }: IosProject,
): Array<string> {
  const { info = {}, entitlements = {} } = plists[product] ?? {};
  return [
    ...Object.keys(info)
      .filter((key) => key.endsWith("UsageDescription"))
      .map((key) => `purpose:${key}`),
    ...Object.keys(entitlements).map((key) => `entitlement:${key}`),
  ];
}

function writeProject(shell: Shell, project: string, spec: IosProject): void {
  const generated = path.join(project, "Generated");
  for (const [name, { info, entitlements }] of Object.entries(spec.plists)) {
    const target = spec.project.targets.find((item) => item.name === name);
    if (target == null)
      throw new Error(
        `hooks.ios left plists for ${name}, which is not a target of the project`,
      );
    const folder = path.join(generated, "Targets", name);
    write(path.join(folder, "Info.plist"), plist({ ...BUNDLE_INFO, ...info }));
    target["build-settings"].INFOPLIST_FILE = path.join(folder, "Info.plist");
    if (entitlements == null) continue;
    write(path.join(folder, `${name}.entitlements`), plist(entitlements));
    target["build-settings"].CODE_SIGN_ENTITLEMENTS = path.join(
      folder,
      `${name}.entitlements`,
    );
  }
  const xcodeproj = path.join(project, `${shell.product}.xcodeproj`);
  for (const stale of ["project.pbxproj", "xcshareddata"])
    rmSync(path.join(xcodeproj, stale), { recursive: true, force: true });
  write(
    path.join(xcodeproj, "project.xcproj"),
    `${JSON.stringify(spec.project, null, 2)}\n`,
  );
}

export function generateIosProject(
  shell: Shell,
  ios: Host,
  project: string,
  spec = iosProject(shell, ios, project),
): Array<References> {
  const { linked } = shell;
  catalog(shell, project);
  const generated = path.join(project, "Generated");
  rmSync(path.join(generated, "Packages"), { recursive: true, force: true });
  if (linked.packages.length > 0)
    write(
      path.join(generated, IMPORTS, `${IMPORTS}.swift`),
      `enum ${IMPORTS} {}\n`,
    );
  const all = linked.packages.map((item) => {
    const directory = generatedFor(project, item);
    const { files, references } = swiftModule(item);
    for (const [name, text] of Object.entries(files))
      write(path.join(directory, name), text);
    return { ...references, file: path.join(directory, references.file) };
  });
  write(
    path.join(generated, MODULES),
    registration(linked.packages, linked.units.modules),
  );
  write(
    path.join(generated, "PrivacyInfo.xcprivacy"),
    plist(privacyManifest(linked.ios.privacy)),
  );
  rmSync(path.join(generated, "Localized"), { recursive: true, force: true });
  for (const [locale, strings] of Object.entries(linked.localized))
    write(
      path.join(generated, "Localized", `${locale}.lproj`, "InfoPlist.strings"),
      Object.entries(strings)
        .map(
          ([key, text]) =>
            `${JSON.stringify(key)} = ${JSON.stringify(text)};\n`,
        )
        .join(""),
    );
  const service = path.join(generated, PUSH_SERVICE, "Sources");
  rmSync(service, { recursive: true, force: true });
  if (linked.ios.pushService === true)
    write(
      path.join(service, "NotificationService.swift"),
      "import NativiumServiceExtension\n\nfinal class NotificationService: NativiumNotificationService, @unchecked Sendable {}\n",
    );
  const share = path.join(generated, SHARE_SERVICE, "Sources");
  rmSync(share, { recursive: true, force: true });
  if (linked.ios.shareService != null)
    write(
      path.join(share, "ShareViewController.swift"),
      "import NativiumShareExtension\n\nfinal class ShareViewController: NativiumShareViewController {}\n",
    );
  writeProject(shell, project, spec);
  return all;
}

function xcodebuild(
  shell: Shell,
  project: string,
  configuration: string,
  references: Array<References>,
  args: Array<string>,
): void {
  const ios = host("ios");
  runXcode(
    [
      "-project",
      path.join(project, `${shell.product}.xcodeproj`),
      "-scheme",
      shell.product,
      "-configuration",
      configuration,
      "-derivedDataPath",
      path.join(project, "build"),
      "-quiet",
      "ARCHS=arm64",
      ...xcodeCache([ios.checkout ?? ios.directory, shell.root]),
      ...args,
    ],
    project,
    (output) => explain(output, references),
  );
}

function swiftPackageLicenses(app: App, project: string): Array<License> {
  const packages = path.join(project, "build", "SourcePackages");
  runXcode(
    [
      "-resolvePackageDependencies",
      "-project",
      path.join(project, `${app.product}.xcodeproj`),
      "-scheme",
      app.product,
      "-derivedDataPath",
      path.join(project, "build"),
      "-quiet",
    ],
    project,
  );
  const state = JSON.parse(
    readFileSync(path.join(packages, "workspace-state.json"), "utf8"),
  ) as {
    object: {
      dependencies: Array<{
        packageRef: { kind: string; name: string };
        state: { checkoutState?: { version?: string; revision: string } };
        subpath: string;
      }>;
    };
  };
  return state.object.dependencies
    .filter((item) => item.packageRef.kind === "remoteSourceControl")
    .map((item) =>
      sourceLicense(
        item.packageRef.name,
        item.state.checkoutState?.version ??
          item.state.checkoutState?.revision ??
          "",
        path.join(packages, "checkouts", item.subpath),
      ),
    );
}

function hostPackageLicenses(ios: Host): Array<License> {
  return isPrebuilt(ios.directory)
    ? (JSON.parse(
        readFileSync(
          path.join(ios.directory, "Frameworks", "Host", "licenses.json"),
          "utf8",
        ),
      ) as Array<License>)
    : [];
}

function exportOptions(team: string): string {
  return plist({ method: "app-store-connect", teamID: team });
}

export async function buildIos(
  app: App,
  options: { simulator: boolean; team: string | undefined },
): Promise<Array<string>> {
  const release = lockHost("ios");
  try {
    return await buildIosApp(app, options);
  } finally {
    release();
  }
}

async function buildIosApp(
  app: App,
  { simulator, team }: { simulator: boolean; team: string | undefined },
): Promise<Array<string>> {
  const ios = host("ios");
  await prepare(ios, app);
  const project = path.join(app.root, ".nativium", "ios");
  const target = path.join(project, BUNDLE_FOLDER);
  stage(app.bundle, target, "ios");
  if (app.linked.families.includes("wasm")) {
    precompileWasm(app.bundle, target);
    embedNativeWasm(
      app.bundle,
      project,
      simulator ? "aarch64-apple-ios-sim" : "aarch64-apple-ios",
    );
  }
  write(
    path.join(project, "Sources", "main.swift"),
    "import Nativium\nimport UIKit\n\nregisterAppModules()\nUIApplicationMain(\n  CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(NativiumAppDelegate.self))\n",
  );
  const spec = iosProject(app, ios, project);
  const references = generateIosProject(app, ios, project, spec);
  stageLicenses(app.bundle, target, "ios", app.linked.units.ios, [
    ...swiftPackageLicenses(app, project),
    ...hostPackageLicenses(ios),
  ]);
  writeBundleManifest(app, "ios", target, iosNeeds(app, spec));
  const out = path.join(app.root, "dist", "ios");
  const derived = path.join(project, "build");
  if (team != null && !simulator) {
    const archive = path.join(derived, `${app.product}.xcarchive`);
    xcodebuild(app, project, "Release", references, [
      "-destination",
      "generic/platform=iOS",
      "-archivePath",
      archive,
      "-allowProvisioningUpdates",
      `DEVELOPMENT_TEAM=${team}`,
      "CODE_SIGN_STYLE=Automatic",
      "archive",
    ]);
    const options = path.join(derived, "ExportOptions.plist");
    write(options, exportOptions(team));
    run(
      "xcodebuild",
      [
        "-exportArchive",
        "-archivePath",
        archive,
        "-exportOptionsPlist",
        options,
        "-exportPath",
        path.join(out, "device"),
        "-allowProvisioningUpdates",
      ],
      project,
    );
    return [path.join(out, "device", `${app.product}.ipa`)];
  }
  xcodebuild(app, project, "Release", references, [
    "-destination",
    simulator ? "generic/platform=iOS Simulator" : "generic/platform=iOS",
    ...(simulator
      ? ["CODE_SIGN_IDENTITY=-", "CODE_SIGN_STYLE=Manual"]
      : ["CODE_SIGNING_ALLOWED=NO"]),
    "DEPLOYMENT_POSTPROCESSING=YES",
    "build",
  ]);
  const sdk = simulator ? "iphonesimulator" : "iphoneos";
  const folder = path.join(out, simulator ? "simulator" : "device");
  const copy = path.join(folder, `${app.product}.app`);
  rmSync(copy, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  cpSync(
    path.join(
      derived,
      "Build",
      "Products",
      `Release-${sdk}`,
      `${app.product}.app`,
    ),
    copy,
    { recursive: true, verbatimSymlinks: true },
  );
  return [copy];
}

export type Phone = { udid: string; team: string };

export async function buildIosDevApp(
  shell: Shell,
  phone?: Phone,
): Promise<string> {
  const release = lockHost("ios");
  try {
    return await buildIosDevShell(shell, phone);
  } finally {
    release();
  }
}

export function devBuildSettings(phone?: Phone): Array<string> {
  return phone == null
    ? [
        "-destination",
        "generic/platform=iOS Simulator",
        "CODE_SIGN_IDENTITY=-",
        "CODE_SIGN_STYLE=Manual",
      ]
    : [
        "-destination",
        `id=${phone.udid}`,
        "-allowProvisioningUpdates",
        `DEVELOPMENT_TEAM=${phone.team}`,
        "CODE_SIGN_STYLE=Automatic",
      ];
}

export function debuggerPackage(directory: string, project: string): string {
  if (
    !existsSync(
      path.join(directory, "Frameworks", "hermes-cdp", "hermesvm.xcframework"),
    )
  )
    return directory;
  const overlay = path.join(project, "package");
  rmSync(overlay, { recursive: true, force: true });
  mkdirSync(overlay, { recursive: true });
  for (const entry of readdirSync(directory))
    if (entry !== ".build" && entry !== ".swiftpm")
      symlinkSync(path.join(directory, entry), path.join(overlay, entry));
  writeFileSync(path.join(overlay, "CDP"), "");
  return overlay;
}

async function buildIosDevShell(shell: Shell, phone?: Phone): Promise<string> {
  const ios = host("ios");
  await prepare(ios, shell);
  const project = path.join(shell.root, ".nativium", "dev-ios");
  await devEngine(path.join(project, "engine"));
  const references = generateIosProject(
    shell,
    { ...ios, directory: debuggerPackage(ios.directory, project) },
    project,
  );
  xcodebuild(shell, project, "Debug", references, [
    ...devBuildSettings(phone),
    "build",
  ]);
  return path.join(
    project,
    "build",
    "Build",
    "Products",
    phone == null ? "Debug-iphonesimulator" : "Debug-iphoneos",
    `${shell.product}.app`,
  );
}
