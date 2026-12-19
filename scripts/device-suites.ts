import { a11yFlows, a11yPages, a11yTables, appFlows } from "#oracle/a11y-pages";
import { APP_FOLDERS } from "./app-folders.ts";
import { AREAS, globsOf } from "./areas.ts";
type Suite = {
  script: string;
  args?: Array<string>;
  units?: Record<string, Array<string>>;
  minutes: number;
  guards: string;
  platforms: Array<"ios" | "android">;
  reads: { areas: Array<string>; files: Array<string> };
  env: Array<string>;
  covers: Array<string>;
  control: string;
};

const A11Y_COVERS = [
  "hosts/ios/Sources/Nativium/Accessibility.swift",
  "hosts/android/src/main/kotlin/dev/nativium/Accessibility.kt",
  "packages/core/src/a11y.ts",
  "crates/core/src/a11y/**",
];

const LAYER = [
  "scripts/device.ts",
  "scripts/device-run.ts",
  "scripts/device-health.ts",
  "scripts/device-keys.ts",
  "scripts/areas.ts",
  "scripts/test-trace.ts",
  "scripts/device-suites.ts",
  "scripts/heavy.ts",
  "scripts/infra.ts",
  "scripts/toolchain.ts",
  "scripts/simctl.ts",
  "scripts/adb.ts",
  "scripts/build-dev-ios.ts",
  "scripts/build-dev-android.ts",
];

const ENGINE = [
  "hermes",
  "crates/core",
  "crates/crypto",
  "crates/gl",
  "crates/gpu",
  "crates/node",
  "vendor/resvg",
  "vendor/taffy",
  "hosts/ios",
  "hosts/android",
  "packages/core",
  "packages/cli",
  "packages/vite",
  "tools/oracle",
];

const ENGINE_FILES = [
  "scripts/gpu/**",
  "scripts/hermes.ts",
  "scripts/ios-frameworks.ts",
  "scripts/build-android-core.ts",
  "scripts/binding.ts",
  "scripts/build-node.ts",
  "scripts/expectations.ts",
];

function under(folder: string): Array<string> {
  return Object.keys(AREAS).filter((area) => area.startsWith(`${folder}/`));
}

export const SUITES: Record<string, Suite> = {
  apps: {
    script: "scripts/apps-device.ts",
    minutes: 60,
    guards:
      "the ladder, framework, and corpus apps start and run their flows on the device",
    platforms: ["ios", "android"],
    reads: {
      areas: [
        ...ENGINE,
        ...under("apps"),
        ...under("frameworks"),
        ...under("packages"),
      ],
      files: [
        "scripts/app-folders.ts",
        "scripts/apps-device.ts",
        "scripts/packed-app.ts",
      ],
    },
    env: [],
    units: Object.fromEntries(
      Object.entries(APP_FOLDERS).map(([name, folder]) => [
        name,
        [`${folder}/**`],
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
      areas: [...ENGINE, "frameworks/lit", "apps/lab"],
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
      areas: [...ENGINE],
      files: ["scripts/a11y-*.ts", "scripts/device-a11y.ts"],
    },
    env: [],
    units: Object.fromEntries(
      Object.entries(appFlows).map(([name, flow]) => [
        name,
        [`${flow.app}/**`],
      ]),
    ),
    covers: A11Y_COVERS,
    control: 'an extra button named "planted fault" first in the feed app',
  },
  paint: {
    script: "scripts/device-paint.ts",
    minutes: 30,
    guards: "the lab's paint pages draw the same pixels as the reference",
    platforms: ["ios", "android"],
    reads: {
      areas: [...ENGINE, "apps/lab"],
      files: ["scripts/device-paint.ts"],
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
      "text selection highlights and handles match Chromium on the lab's selection pages",
    platforms: ["ios", "android"],
    reads: {
      areas: [...ENGINE, "apps/lab"],
      files: ["scripts/device-selection.ts"],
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
      areas: [...ENGINE, "apps/lab"],
      files: ["scripts/device-text.ts"],
    },
    env: ["SN_CHROMIUM_APK"],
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
      "@nativium/ui controls match hand-written native twins in tree and pixels",
    platforms: ["ios", "android"],
    reads: {
      areas: [...ENGINE, "packages/ui", "tools/twins", "apps/lab"],
      files: ["scripts/ui-twins.ts"],
    },
    env: ["NATIVIUM_DISPLAY"],
    covers: ["packages/ui/**"],
    control: 'an extra button named "planted fault" in the navigation bar case',
  },
  wasm: {
    script: "scripts/wasm-device.ts",
    minutes: 40,
    guards:
      "WebAssembly packages run in the dev app and a release build, isolated and not",
    platforms: ["ios", "android"],
    reads: {
      areas: [...ENGINE, "crates/wasm", "vendor/wasmtime", "apps/counter"],
      files: ["scripts/wasm-device.ts"],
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
    reads: {
      areas: [...ENGINE, "crates/webrtc", "apps/lab"],
      files: ["scripts/webrtc/**"],
    },
    env: ["SN_WPT_ONLY"],
    covers: [
      "crates/webrtc/**",
      "hosts/android/webrtc/**",
      "packages/core/src/web/parts/webrtc.ts",
      "packages/core/src/web/parts/webrtc/**",
    ],
    units: { "wpt-1": [], "wpt-2": [], calls: [] },
    control: "the data channel's message changes on the way",
  },
  windows: {
    script: "scripts/windows-device.ts",
    minutes: 20,
    guards:
      "two windows of one app keep their own state and both connect by name",
    platforms: ["ios", "android"],
    reads: {
      areas: [...ENGINE, "apps/counter"],
      files: ["scripts/windows-device.ts"],
    },
    env: [],
    covers: [
      "hosts/ios/Sources/Nativium/{App,Restoration}.swift",
      "hosts/android/src/main/kotlin/dev/nativium/{Restoration,DeviceName,NativiumActivity}.kt",
    ],
    control: "an extra tap in the second window",
  },
};

export function readsOf(name: string, unit?: string): Array<string> {
  const suite = SUITES[name];
  if (suite == null) throw new Error(`unknown suite ${name}`);
  return [
    ...globsOf(suite.reads.areas),
    ...LAYER,
    ...ENGINE_FILES,
    ...suite.reads.files,
    ...(unit == null ? [] : (suite.units?.[unit] ?? [])),
  ];
}

export function ownFilesOf(name: string): Array<string> {
  const suite = SUITES[name];
  if (suite == null) throw new Error(`unknown suite ${name}`);
  return [...LAYER, ...suite.reads.files];
}
