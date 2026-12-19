import { a11yFlows, a11yPages, a11yTables, appFlows } from "#oracle/a11y-pages";
import { APP_FOLDERS } from "./app-folders.ts";
type Suite = {
  script: string;
  args?: Array<string>;
  units?: Record<string, Array<string>>;
  minutes: number;
  guards: string;
  platforms: Array<"ios" | "android">;
  inputs: Array<string>;
  covers: Array<string>;
  control: string;
};

export const CANARY = "a11y";

const A11Y = [
  "hosts/ios/Sources/Nativium/Accessibility.swift",
  "hosts/android/src/main/kotlin/dev/nativium/Accessibility.kt",
  "packages/core/src/a11y.ts",
  "packages/core/src/dom/**",
  "crates/core/src/a11y/**",
  "tools/oracle/src/a11y-pages.ts",
  "tools/oracle/ax-snapshot/**",
  "scripts/a11y-*.ts",
  "scripts/device-a11y.ts",
];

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
  "crates/core/src/**",
  "packages/core/src/**",
  "packages/cli/src/**",
  "packages/vite/src/**",
  "hosts/ios/Sources/Nativium/**",
  "hosts/ios/DevApp/**",
  "hosts/android/src/main/**",
  "hosts/android/devapp/**",
];

export const SUITES: Record<string, Suite> = {
  apps: {
    script: "scripts/apps-device.ts",
    minutes: 60,
    guards:
      "the ladder, framework, and corpus apps start and run their flows on the device",
    platforms: ["ios", "android"],
    inputs: [
      ...ENGINE,
      "apps/**",
      "frameworks/**",
      "pnpm-lock.yaml",
      "scripts/app-folders.ts",
      "scripts/apps-device.ts",
      "scripts/packed-app.ts",
    ],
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
    inputs: [
      ...A11Y,
      "tools/oracle/platform/a11y-android.json",
      "tools/oracle/platform/a11y-ios.json",
      "tools/oracle/platform/a11y-flows-android.json",
      "tools/oracle/platform/a11y-tables-ios.json",
      "frameworks/lit/**",
    ],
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
    inputs: [...A11Y, "tools/oracle/platform/a11y-apps-*.json"],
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
    inputs: [
      "hosts/ios/Sources/Nativium/{Paint,Compositor,NodeView,Renderer,Images,SvgView,CanvasView,Transitions}.swift",
      "hosts/android/src/main/kotlin/dev/nativium/{Paint,Compositor,NodeView,Images,SvgView,CanvasView,Transitions}.kt",
      "crates/core/src/**",
      "apps/lab/**",
      "scripts/device-paint.ts",
    ],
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
    inputs: [
      "hosts/ios/Sources/Nativium/{TextSelection,TextEngine,ContentEditor}.swift",
      "hosts/android/src/main/kotlin/dev/nativium/{TextSelection,TextField,ContentEditor}.kt",
      "packages/core/src/dom/**",
      "apps/lab/**",
      "scripts/device-selection.ts",
    ],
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
    inputs: [
      "hosts/ios/Sources/Nativium/{TextEngine,Fonts}.swift",
      "hosts/android/src/main/kotlin/dev/nativium/{TextDecor,TextField,Fonts,Typesetter,FontTables}.kt",
      "crates/core/src/**",
      "apps/lab/**",
      "scripts/device-text.ts",
    ],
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
    inputs: [
      "packages/ui/**",
      "tools/twins/**",
      "apps/lab/**",
      "scripts/ui-twins.ts",
    ],
    covers: ["packages/ui/**"],
    control: 'an extra button named "planted fault" in the navigation bar case',
  },
  wasm: {
    script: "scripts/wasm-device.ts",
    minutes: 40,
    guards:
      "WebAssembly packages run in the dev app and a release build, isolated and not",
    platforms: ["ios", "android"],
    inputs: [
      "crates/wasm/**",
      "hosts/android/wasm/**",
      "packages/core/src/web/parts/wasm.ts",
      "packages/core/src/web/parts/wasm/**",
      "packages/core/test/fixtures/wasm-packages/**",
      "scripts/wasm-device.ts",
    ],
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
    inputs: [
      "crates/webrtc/**",
      "hosts/android/webrtc/**",
      "packages/core/src/web/parts/webrtc.ts",
      "packages/core/src/web/parts/webrtc/**",
      "scripts/webrtc/**",
    ],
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
    inputs: [
      "hosts/ios/Sources/Nativium/{App,Restoration}.swift",
      "hosts/android/src/main/kotlin/dev/nativium/{Restoration,DeviceName,NativiumActivity}.kt",
      "hosts/ios/DevApp/**",
      "hosts/android/devapp/**",
      "apps/counter/**",
      "scripts/windows-device.ts",
    ],
    covers: [
      "hosts/ios/Sources/Nativium/{App,Restoration}.swift",
      "hosts/android/src/main/kotlin/dev/nativium/{Restoration,DeviceName,NativiumActivity}.kt",
    ],
    control: "an extra tap in the second window",
  },
};

export function inputsOf(name: string): Array<string> {
  const suite = SUITES[name];
  if (suite == null) throw new Error(`unknown suite ${name}`);
  return [
    ...(name === CANARY ? LAYER : []),
    ...suite.inputs,
    ...Object.values(suite.units ?? {}).flat(),
  ];
}

export function sharedInputsOf(name: string): Array<string> {
  const suite = SUITES[name];
  if (suite == null) throw new Error(`unknown suite ${name}`);
  return [...(name === CANARY ? LAYER : []), ...suite.inputs];
}

export function ownFilesOf(name: string): Array<string> {
  return sharedInputsOf(name).filter(
    (glob) => glob.startsWith("scripts/") || glob.startsWith("tools/"),
  );
}
