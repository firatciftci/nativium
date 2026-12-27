import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { a11yFlows, a11yPages, a11yTables, appFlows } from "#oracle/a11y-pages";
import { APP_FOLDERS } from "./app-folders.ts";
import { AREAS, globsOf } from "./areas.ts";
export type Suite = {
  script: string;
  args?: Array<string>;
  units?: Record<string, Array<string>>;
  skips?: { ios?: Array<string>; android?: Array<string> };
  minutes: number;
  memory?: { ios?: number; android?: number };
  guards: string;
  platforms: Array<"ios" | "android">;
  phones?: { ios?: string; android?: string };
  reads: { areas: Array<string>; files: Array<string> };
  env: Array<string>;
  paths?: Array<string>;
  covers: Array<string>;
  control: string;
  controlUnit?: string;
};

const A11Y_COVERS = [
  "hosts/ios/Sources/Nativium/Accessibility.swift",
  "hosts/android/src/main/kotlin/dev/nativium/Accessibility.kt",
  "packages/core/src/a11y.ts",
  "crates/core/src/a11y/**",
];

const LAYER = [
  "scripts/device.ts",
  "scripts/app-errors.ts",
  "scripts/device-run.ts",
  "scripts/build-memory.ts",
  "scripts/android-sdk.ts",
  "scripts/app-folders.ts",
  "scripts/device-health.ts",
  "scripts/device-keys.ts",
  "scripts/areas.ts",
  "scripts/test-trace.ts",
  "scripts/device-suites.ts",
  "scripts/device-plants.ts",
  "scripts/expectations.ts",
  "scripts/scheduler/limits.ts",
  "scripts/device-prep.ts",
  "scripts/infra.ts",
  "scripts/process-group.ts",
  "scripts/toolchain.ts",
  "scripts/simctl.ts",
  "scripts/adb.ts",
  "packages/cli/src/leases.ts",
  "scripts/build-dev-ios.ts",
  "scripts/build-dev-android.ts",
  "scripts/android-cores.ts",
  "scripts/dev-engine.ts",
  "scripts/scheduler/plant.ts",
];

const ENGINE = [
  "hermes",
  "crates/core",
  "crates/crypto",
  "crates/gl",
  "crates/gpu",
  "crates/layer",
  "crates/audio",
  "crates/recorder",
  "crates/webp",
  "crates/wasm",
  "crates/webrtc",
  "crates/node",
  "vendor/resvg",
  "vendor/taffy",
  "vendor/wasmtime",
  "hosts/ios",
  "hosts/android",
  "packages/core",
  "packages/cli",
  "packages/create",
  "packages/vite",
  "tools/oracle",
];

const ENGINE_FILES = [
  "scripts/gpu/**",
  "scripts/hermes.ts",
  "scripts/depot-tools.ts",
  "scripts/hermes-licenses.ts",
  "scripts/binding-targets.ts",
  "scripts/host-features.ts",
  "scripts/local-paths.ts",
  "scripts/ios-frameworks.ts",
  "scripts/build-android-core.ts",
  "scripts/binding.ts",
  "scripts/build-node.ts",
  "scripts/build-android-decoders.ts",
  "scripts/build-codecs.ts",
  "scripts/licenses.ts",
  "scripts/packaged.ts",
  "scripts/webrtc/build.ts",
  "scripts/webrtc/unit.ts",
  "scripts/build-codecs.ts",
  "scripts/packaged.ts",
  "scripts/webrtc/build.ts",
  "scripts/webrtc/unit.ts",
  "scripts/licenses.ts",
  "scripts/licenses/**",
  "scripts/gn-licenses.ts",
  "LICENSE",
  "AGENTS.md",
  "CLAUDE.md",
  "scripts/pack-sources.ts",
  "scripts/try-packages.ts",
];

const root = path.resolve(import.meta.dirname, "..");

type Manifest = {
  name?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

function manifestOf(folder: string): Manifest {
  const file = path.join(root, folder, "package.json");
  return existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as Manifest)
    : {};
}

const WORKSPACE = new Map(
  Object.keys(AREAS)
    .filter((area) => area.startsWith("packages/"))
    .map((area) => [manifestOf(area).name ?? "", area]),
);

export function appAreas(folder: string): Array<string> {
  const found = new Set([folder]);
  const pending = [folder];
  while (pending.length > 0) {
    const {
      dependencies = {},
      devDependencies = {},
      peerDependencies = {},
    } = manifestOf(pending.pop() ?? "");
    const declared = Object.entries({
      ...peerDependencies,
      ...dependencies,
      ...devDependencies,
    });
    for (const [name, version] of declared) {
      const dependency = WORKSPACE.get(name);
      if (
        dependency == null ||
        found.has(dependency) ||
        !version.startsWith("workspace:")
      )
        continue;
      found.add(dependency);
      pending.push(dependency);
    }
  }
  return [...found];
}

const ROOT_AREAS = appAreas(".").filter((area) => area !== ".");

function appReads(folder: string): Array<string> {
  return [
    ...appAreas(folder).map((area) => `${area}/**`),
    ...(folder === "apps/examples" ? ["documentation/docs/*/examples/**"] : []),
  ];
}

function onlyIn(names: object, ...others: Array<object>): Array<string> {
  return Object.keys(names).filter((name) =>
    others.every((other) => !Object.keys(other).includes(name)),
  );
}

function under(folder: string): Array<string> {
  return Object.keys(AREAS).filter((area) => area.startsWith(`${folder}/`));
}

export const SUITES: Record<string, Suite> = {
  apps: {
    script: "scripts/apps-device.ts",
    minutes: 60,
    memory: { android: 11_700 },
    guards:
      "the ladder, framework, and corpus apps start and run their flows on the device",
    platforms: ["ios", "android"],
    phones: { android: "sn-pixel-6a" },
    reads: {
      areas: [
        ...ENGINE,
        ...under("apps"),
        ...under("frameworks"),
        ...under("packages"),
      ],
      files: [
        "scripts/app-flow.ts",
        "scripts/app-folders.ts",
        "scripts/apps-device.ts",
        "scripts/packed-app.ts",
        "scripts/release-build.ts",
      ],
    },
    env: [],
    units: Object.fromEntries(
      Object.entries(APP_FOLDERS).map(([name, folder]) => [
        name,
        appReads(folder),
      ]),
    ),
    covers: [
      "packages/core/src/{renderer,binding,connection,native-bridge,host}.ts",
      "packages/core/src/dev/**",
      "packages/cli/src/**",
      "packages/vite/src/**",
      "hosts/ios/Sources/Nativium/{App,NativiumView,Renderer,HubSession,LaunchHost,Transport}.swift",
      "hosts/ios/DevApp/**",
      "hosts/android/src/main/kotlin/dev/nativium/{NativiumActivity,NativiumView,NativeHost,HubSocket,LaunchHost,DevApi}.kt",
      "hosts/android/devapp/**",
    ],
    control: "the counter's button stops counting",
  },
  a11y: {
    script: "scripts/device-a11y.ts",
    minutes: 40,
    guards:
      "the accessibility tree of the a11y pages, tables, and flows matches Safari on iOS and Chrome on Android",
    platforms: ["ios", "android"],
    reads: {
      areas: [...ENGINE, "frameworks/lit", ...appAreas("apps/lab")],
      files: ["scripts/a11y-*.ts", "scripts/device-a11y.ts"],
    },
    env: [],
    units: Object.fromEntries(
      [
        ...Object.keys(a11yPages),
        ...Object.keys(a11yTables),
        ...Object.keys(a11yFlows),
      ].map((name) => [name, []]),
    ),
    skips: {
      ios: onlyIn(a11yFlows, a11yPages, a11yTables),
      android: onlyIn(a11yTables, a11yPages, a11yFlows),
    },
    covers: A11Y_COVERS,
    control: 'an extra button named "planted fault" on the first page',
  },
  "a11y-apps": {
    script: "scripts/device-a11y.ts",
    minutes: 180,
    args: ["--apps"],
    guards:
      "the accessibility tree of every ladder app, framework app, and corpus app through its flow matches Safari on iOS and Chrome on Android",
    platforms: ["ios", "android"],
    reads: {
      areas: [...ENGINE, ...under("packages")],
      files: [
        "scripts/a11y-*.ts",
        "scripts/device-a11y.ts",
        "documentation/docs/**",
      ],
    },
    env: [],
    units: Object.fromEntries(
      Object.entries(appFlows).map(([name, flow]) => [
        name,
        appReads(flow.app),
      ]),
    ),
    covers: A11Y_COVERS,
    control: 'an extra button named "planted fault" first in the feed app',
    controlUnit: "feed",
  },
  paint: {
    script: "scripts/device-paint.ts",
    minutes: 30,
    guards: "the lab's paint pages draw the same pixels as the reference",
    platforms: ["ios", "android"],
    reads: {
      areas: [...ENGINE, ...appAreas("apps/lab")],
      files: ["scripts/device-paint.ts", "scripts/paint-probes.ts"],
    },
    env: [],
    covers: [
      "hosts/ios/Sources/Nativium/{Paint,Compositor,NodeView,Renderer,Images,SvgView,CanvasView,Transitions}.swift",
      "hosts/android/src/main/kotlin/dev/nativium/{Paint,Compositor,NodeView,Images,SvgView,CanvasView,Transitions}.kt",
    ],
    control: "a painted box changes color",
  },
  selection: {
    script: "scripts/device-selection.ts",
    minutes: 30,
    guards:
      "text selection highlights match Safari and Chrome on the lab's selection pages",
    platforms: ["ios", "android"],
    reads: {
      areas: [...ENGINE, ...appAreas("apps/lab")],
      files: ["scripts/device-selection.ts", "scripts/text-structure.ts"],
    },
    env: [],
    covers: [
      "hosts/ios/Sources/Nativium/{TextSelection,ContentEditor}.swift",
      "hosts/android/src/main/kotlin/dev/nativium/{TextSelection,ContentEditor}.kt",
    ],
    control: "the native selection starts six characters early",
  },
  text: {
    script: "scripts/device-text.ts",
    minutes: 30,
    guards:
      "line breaks, baselines, and boxes of the lab's text blocks match Safari and Chrome",
    platforms: ["ios", "android"],
    reads: {
      areas: [...ENGINE, ...appAreas("apps/lab")],
      files: [
        "scripts/device-text.ts",
        "scripts/text-structure.ts",
        "scripts/fonts/**",
      ],
    },
    env: ["SN_CHROMIUM_APK"],
    paths: ["SN_CHROMIUM_APK"],
    covers: [
      "hosts/ios/Sources/Nativium/{TextEngine,Fonts}.swift",
      "hosts/android/src/main/kotlin/dev/nativium/{TextDecor,TextField,Fonts,Typesetter,FontTables}.kt",
    ],
    control: "a text block's font size changes",
  },
  twins: {
    script: "scripts/ui-twins.ts",
    minutes: 40,
    guards:
      "@nativium/ui controls match hand-written native twins, and form controls the browser, in their accessibility trees, in the colors each control is drawn in, and in most of the screen's pixels",
    platforms: ["ios", "android"],
    reads: {
      areas: [...ENGINE, "tools/twins", ...appAreas("apps/lab")],
      files: [
        "scripts/side-by-side.ts",
        "scripts/twin-judge.ts",
        "scripts/ui-twins.ts",
        "scripts/a11y-actions.ts",
        "scripts/a11y-snapshot.ts",
      ],
    },
    env: ["NATIVIUM_DISPLAY"],
    covers: ["packages/ui/**"],
    control: 'an extra button named "planted fault" in the navigation bar case',
  },
  updates: {
    script: "scripts/updates-device.ts",
    minutes: 20,
    guards:
      "an over-the-air update is installed only when its signature, its files, and what it needs are right, and one that crashes goes back",
    platforms: ["ios", "android"],
    reads: { areas: ENGINE, files: ["scripts/updates-device.ts"] },
    env: [],
    covers: [
      "crates/core/src/updates.rs",
      "hosts/ios/Sources/Nativium/BundleUpdates.swift",
      "hosts/android/src/main/kotlin/dev/nativium/BundleUpdates.kt",
      "packages/cli/src/updates.ts",
    ],
    control: "an update whose text changed after it was signed",
  },
  wasm: {
    script: "scripts/wasm-device.ts",
    minutes: 40,
    memory: { android: 12_100 },
    guards:
      "WebAssembly packages run in the dev app and a release build, isolated and not",
    platforms: ["ios", "android"],
    phones: { android: "sn-pixel-6a" },
    reads: {
      areas: [...ENGINE, ...appAreas("apps/counter")],
      files: [
        "scripts/release-build.ts",
        "scripts/wasm-device.ts",
        "scripts/wasm-files.ts",
      ],
    },
    env: [],
    covers: [
      "crates/wasm/**",
      "hosts/android/wasm/**",
      "packages/core/src/web/parts/wasm.ts",
      "packages/core/src/web/parts/wasm/**",
    ],
    control: "a package's export returns a wrong value",
  },
  webrtc: {
    script: "scripts/webrtc/device.ts",
    minutes: 30,
    guards:
      "a data channel and a media track connect between the device and Chromium",
    platforms: ["ios", "android"],
    phones: { android: "sn-pixel-6a" },
    reads: {
      areas: [...ENGINE, ...appAreas("apps/lab")],
      files: ["scripts/webrtc/**"],
    },
    env: ["SN_WPT_ONLY", "SN_WPT_RESOURCES"],
    covers: [
      "crates/webrtc/**",
      "hosts/android/webrtc/**",
      "packages/core/src/web/parts/webrtc.ts",
      "packages/core/src/web/parts/webrtc/**",
    ],
    units: { "wpt-1": [], "wpt-2": [], "wpt-3": [], calls: [], reload: [] },
    control:
      "the data channel's message changes on the way, and a WPT file hangs with two peer connections open before two files that must still match",
  },
  typing: {
    script: "scripts/typing-device.ts",
    minutes: 20,
    guards:
      "every key typed while JavaScript works reaches the field, the page, and the caret, in order, and on iOS frames show in the order they were made and never on a page that replaced theirs",
    platforms: ["ios", "android"],
    reads: {
      areas: [...ENGINE, ...appAreas("apps/lab")],
      files: ["scripts/typing-device.ts"],
    },
    env: [],
    covers: [
      "hosts/ios/Sources/Nativium/{Controls,FormsHost}.swift",
      "hosts/android/src/main/kotlin/dev/nativium/TextField.kt",
    ],
    control:
      "a stale value from JavaScript shown over newer keys, and on iOS an undo sent as an edit and an old caret request kept over JavaScript's caret",
  },
  windows: {
    script: "scripts/windows-device.ts",
    minutes: 20,
    guards:
      "two windows of one app keep their own state and both connect by name, and an isolated frame and a sign-in survive the end of their web process",
    platforms: ["ios", "android"],
    reads: {
      areas: [...ENGINE, ...appAreas("apps/counter")],
      files: [
        "scripts/windows-device.ts",
        "scripts/web-process.ts",
        "scripts/system-taps.ts",
      ],
    },
    env: [],
    covers: [
      "hosts/ios/Sources/Nativium/{App,Frames,Restoration}.swift",
      "hosts/android/src/main/kotlin/dev/nativium/{Restoration,DeviceName,NativiumActivity,Frames,IdentityHost,SurvivingWebViewClient}.kt",
    ],
    control: "an extra tap in the second window",
  },
};

export function readsOf(name: string, unit?: string): Array<string> {
  const suite = SUITES[name];
  if (suite == null) throw new Error(`unknown suite ${name}`);
  return [
    ...globsOf([...suite.reads.areas, ...ROOT_AREAS]),
    ...LAYER,
    ...ENGINE_FILES,
    ...suite.reads.files,
    ...(unit == null ? [] : (suite.units?.[unit] ?? [])),
  ];
}

export function unitNames(
  name: string,
  platform: "ios" | "android",
): Array<string> {
  const { units = {}, skips = {} } = SUITES[name] ?? {};
  return Object.keys(units).filter(
    (unit) => skips[platform]?.includes(unit) !== true,
  );
}

export function ownFilesOf(name: string): Array<string> {
  const suite = SUITES[name];
  if (suite == null) throw new Error(`unknown suite ${name}`);
  return [...LAYER, ...suite.reads.files];
}
