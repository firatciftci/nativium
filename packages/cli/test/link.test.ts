import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { kotlinSpecs, link, swiftSpecs } from "#link";

const SPEC = `import { defineModule } from "@nativium/core/native";
export interface Clock { now(): number }
export default defineModule<Clock>("Clock", {});
`;

const roots: Array<string> = [];

function app(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), "sn-link-"));
  roots.push(root);
  const all = { "package.json": JSON.stringify({ name: "fixture" }), ...files };
  for (const [name, text] of Object.entries(all)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  }
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

it("finds specs and the classes that implement them", () => {
  const linked = link(
    app({
      "src/clock.native.ts": SPEC,
      "ios/Clock.swift": "final class SystemClock: NSObject, ClockSpec {}\n",
      "android/dev/example/Clock.kt":
        "package dev.example\n\nclass SystemClock : ClockSpec() {}\n",
    }),
  );
  expect(
    linked.specs.map((entry) => [entry.spec.name, entry.ios, entry.android]),
  ).toEqual([["Clock", "SystemClock", "dev.example.SystemClock"]]);
  expect(swiftSpecs(linked)[0]).toMatchObject({
    name: "ClockSpec.swift",
    type: "SystemClock",
  });
  expect(kotlinSpecs(linked)[0]).toMatchObject({
    name: "dev/nativium/specs/ClockSpec.kt",
    type: "dev.example.SystemClock",
  });
  expect(linked.files.some((file) => file.endsWith("clock.native.ts"))).toBe(
    true,
  );
});

it("reports a platform without an implementation", () => {
  const linked = link(
    app({
      "src/clock.native.ts": SPEC,
      "ios/Clock.swift": "final class SystemClock: ClockSpec {}\n",
      "android/.keep": "",
    }),
  );
  expect(() => kotlinSpecs(linked)).toThrow(
    /Clock .* has no Android implementation/,
  );
  expect(swiftSpecs(linked)).toHaveLength(1);
});

it("rejects two implementations of one spec", () => {
  expect(() =>
    link(
      app({
        "src/clock.native.ts": SPEC,
        "ios/A.swift": "final class A: ClockSpec {}\n",
        "ios/B.swift": "final class B: ClockSpec {}\n",
        "android/.keep": "",
      }),
    ),
  ).toThrow("A and B both implement ClockSpec; keep one");
});

it("rejects two modules with one name", () => {
  expect(() =>
    link(
      app({
        "src/a.native.ts": SPEC,
        "src/b.native.ts": SPEC,
        "ios/.keep": "",
        "android/.keep": "",
      }),
    ),
  ).toThrow(/two native modules are named Clock/);
});

const VIEW = `import { defineView, type Event } from "@nativium/core/native";
export interface Dial { props: { level: number }; events: { turn: Event<{ level: number }> } }
export default defineView<Dial>("Dial", { web: async () => import("./dial.web.ts") });
`;

it("finds the kind of each view's implementation", () => {
  const swiftui = link(
    app({
      "src/dial.native.ts": VIEW,
      "ios/Dial.swift": "struct DialContent: DialContentSpec {}\n",
      "android/dev/example/Dial.kt":
        "package dev.example\n\nobject DialContent : DialContentSpec {}\n",
    }),
  );
  expect(swiftui.specs[0]).toMatchObject({
    ios: "DialViewModule",
    android: "dev.nativium.specs.DialViewModule",
    views: {
      ios: { kind: "swiftui", type: "DialContent" },
      android: {
        kind: "compose",
        type: "dev.example.DialContent",
        isObject: true,
      },
    },
  });
  expect(swiftui.android.compose).toBe(true);
  expect(swiftSpecs(swiftui)[0]?.text).toContain(
    "HostingView(DialContent(props: model, events: events))",
  );
  const uikit = link(
    app({
      "src/dial.native.ts": VIEW,
      "ios/Dial.swift": "final class DialView: UIView, DialViewSpec {}\n",
      "android/dev/example/Dial.kt":
        "package dev.example\n\nclass DialView(context: Context, events: DialEvents) : View(context), DialViewSpec {}\n",
    }),
  );
  expect(uikit.specs[0]?.views).toEqual({
    ios: { kind: "uikit", type: "DialView" },
    android: { kind: "view", type: "dev.example.DialView", isObject: false },
  });
  expect(uikit.android.compose).toBeUndefined();
  expect(kotlinSpecs(uikit)[0]?.text).toContain(
    "dev.example.DialView(nativeContext(), events)",
  );
});

it("reports a view without an implementation", () => {
  const linked = link(
    app({ "src/dial.native.ts": VIEW, "ios/.keep": "", "android/.keep": "" }),
  );
  expect(() => swiftSpecs(linked)).toThrow(
    /the native view Dial .* has no iOS implementation/,
  );
});

it("links nothing for an app without native code", () => {
  const linked = link(
    app({ "src/main.ts": 'document.body.textContent = "hi";' }),
  );
  expect(linked.specs).toEqual([]);
  expect(linked.ios.sources).toEqual([]);
});

const CAPABILITIES = { families: {}, linked: [], specs: [] };

function library(
  name: string,
  config: object,
  spec?: string,
): Record<string, string> {
  const base = `node_modules/${name}`;
  return {
    [`${base}/package.json`]: JSON.stringify({ name, nativium: config }),
    ...(spec != null && {
      [`${base}/src/clock.native.ts`]: spec,
      [`${base}/ios/Clock.swift`]: "final class SystemClock: ClockSpec {}\n",
      [`${base}/android/Clock.kt`]: "class SystemClock : ClockSpec() {}\n",
    }),
  };
}

function withDependencies(names: Array<string>): string {
  return JSON.stringify({
    name: "fixture",
    dependencies: Object.fromEntries(names.map((name) => [name, "*"])),
  });
}

it("links a library's spec, sources, and configuration only when the app imports the spec", () => {
  const root = app({
    "package.json": withDependencies(["clock"]),
    ...library("clock", { ios: { info: { ClockKey: true } } }, SPEC),
  });
  const unused = link(root, { capabilities: CAPABILITIES });
  expect(unused.specs).toEqual([]);
  expect(unused.ios.sources).toEqual([]);
  expect(unused.ios.info).toBeUndefined();
  const used = link(root, {
    capabilities: { ...CAPABILITIES, specs: ["Clock"] },
  });
  expect(used.specs.map((entry) => entry.spec.name)).toEqual(["Clock"]);
  expect(used.ios.info).toEqual({ ClockKey: true });
});

function view(name: string): string {
  return `import { defineView } from "@nativium/core/native";\nexport interface ${name} { props: { on: boolean } }\nexport default defineView<${name}>("${name}");\n`;
}

it("links only the native files of the specs that the app uses", () => {
  const base = "node_modules/kit";
  const root = app({
    "package.json": withDependencies(["kit"]),
    [`${base}/package.json`]: JSON.stringify({ name: "kit", nativium: {} }),
    [`${base}/src/toggle.native.ts`]: view("Toggle"),
    [`${base}/src/stepper.native.ts`]: view("Stepper"),
    [`${base}/ios/Toggle.swift`]:
      "struct ToggleContent: ToggleContentSpec {}\n",
    [`${base}/ios/Stepper.swift`]:
      "struct StepperContent: StepperContentSpec {}\n",
    [`${base}/ios/Shared.swift`]: "extension Color {}\n",
    [`${base}/android/Toggle.kt`]:
      "object ToggleContent : ToggleContentSpec {}\n",
    [`${base}/android/Stepper.kt`]:
      "object StepperContent : StepperContentSpec {}\n",
  });
  const linked = link(root, {
    capabilities: { ...CAPABILITIES, specs: ["Toggle"] },
  });
  expect(linked.specs.map((entry) => entry.spec.name)).toEqual(["Toggle"]);
  expect(linked.excluded.map((file) => path.relative(root, file))).toEqual([
    `${base}/ios/Stepper.swift`,
    `${base}/android/Stepper.kt`,
  ]);
  expect(
    linked.files
      .filter((file) => /\.(?:swift|kt)$/.test(file))
      .map((file) => path.relative(root, file)),
  ).toEqual([
    `${base}/ios/Shared.swift`,
    `${base}/ios/Toggle.swift`,
    `${base}/android/Toggle.kt`,
  ]);
  expect(link(root).excluded).toEqual([]);
});

it("merges configuration from the app and its libraries", () => {
  const linked = link(
    app({
      "package.json": withDependencies(["a", "b"]),
      ...library("a", {
        ios: { backgroundModes: ["audio"], info: { Nested: { a: 1 } } },
        android: { manifest: { permissions: ["android.permission.VIBRATE"] } },
      }),
      ...library("b", {
        ios: {
          backgroundModes: ["audio", "fetch"],
          info: { Nested: { b: 2 } },
        },
        android: { manifest: { permissions: ["android.permission.VIBRATE"] } },
      }),
    }),
    {
      config: {
        native: { ios: { info: { ITSAppUsesNonExemptEncryption: false } } },
      },
      capabilities: CAPABILITIES,
    },
  );
  expect(linked.ios.backgroundModes).toEqual(["audio", "fetch"]);
  expect(linked.ios.info).toEqual({
    ITSAppUsesNonExemptEncryption: false,
    Nested: { a: 1, b: 2 },
  });
  expect(linked.android.manifest?.permissions).toEqual([
    "android.permission.VIBRATE",
  ]);
});

it("names both sources and the key when two set one value differently", () => {
  expect(() =>
    link(
      app({
        "package.json": withDependencies(["a", "b"]),
        ...library("a", { ios: { settings: { ENABLE_BITCODE: "NO" } } }),
        ...library("b", { ios: { settings: { ENABLE_BITCODE: "YES" } } }),
      }),
    ),
  ).toThrow(
    'ios.settings.ENABLE_BITCODE is "NO" in a\'s package.json and "YES" in b\'s package.json; set it in one place',
  );
});

it("resolves a library's paths against its own directory", () => {
  const root = app({
    "package.json": withDependencies(["widgets"]),
    ...library("widgets", {
      ios: { extensions: [{ kind: "widget", sources: "ios/Widget" }] },
    }),
  });
  expect(link(root).ios.extensions).toEqual([
    {
      kind: "widget",
      sources: path.join(root, "node_modules/widgets/ios/Widget"),
    },
  ]);
});
