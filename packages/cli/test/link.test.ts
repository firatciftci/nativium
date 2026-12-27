import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, expect, it } from "vitest";
import type { Linked, LinkedPackage } from "#link";
import { registration } from "#android";
import {
  explain,
  isIOSSource,
  kotlinModule,
  link as linkWith,
  swiftModule,
} from "#link";
import { devStamp } from "#stamp";

function moduleSpec(
  name = "Clock",
  options = `ios: "SystemClock", android: "SystemClock"`,
): string {
  return `import { defineModule } from "@nativium/core/native";
export interface ${name} { now(): number }
export default defineModule<${name}>("${name}", { ${options} });
`;
}

function named(name: string): string {
  return moduleSpec(name, `ios: "${name}Module", android: "${name}Module"`);
}

const SPEC = moduleSpec();
const NATIVE = { android: { namespace: "dev.example" } };

function link(
  root: string,
  options: Parameters<typeof linkWith>[1] = {},
): Linked {
  return linkWith(root, { config: { native: NATIVE }, ...options });
}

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

const DIAL = (
  options: string,
): string => `import { defineView, type Event } from "@nativium/core/native";
export interface Dial { props: { level: number }; events: { turn: Event<{ level: number }> } }
export default defineView<Dial>("Dial", { ${options}, web: async () => import("./dial.web.ts") });
`;

const CAPABILITIES = { families: {}, linked: [], specs: [] };
const FOLDERS = { "ios/.keep": "", "android/.keep": "" };

function first(root: string): LinkedPackage {
  const [found] = link(root).packages;
  if (found == null) throw new Error("nothing linked");
  return found;
}

it("gives a package its own Swift module and Kotlin package, with the implementations its specs name", () => {
  const root = app({ "src/clock.native.ts": SPEC, ...FOLDERS });
  const found = first(root);
  expect(found.module).toMatch(/^Fixture_[0-9a-f]{8}$/);
  expect(found.specs.map(({ spec }) => spec.name)).toEqual(["fixture/Clock"]);
  const swift = swiftModule(found).files;
  expect(Object.keys(swift)).toEqual([
    "Implementations+Nativium.swift",
    "ClockSpec+Nativium.swift",
  ]);
  expect(swift["Implementations+Nativium.swift"]).toContain(
    "public func registerNativium() {\n  registerNativeModules(SystemClock.self as any ClockSpec.Type)\n}\n",
  );
  const kotlin = kotlinModule(found).files;
  expect(Object.keys(kotlin)).toEqual([
    "dev/example/NativiumModules.kt",
    "dev/example/ClockSpec.kt",
  ]);
  expect(kotlin["dev/example/ClockSpec.kt"]).toContain("package dev.example\n");
  expect(kotlin["dev/example/NativiumModules.kt"]).toContain(
    "  private fun module0(): ClockSpec = dev.example.SystemClock()\n",
  );
  expect(kotlin["dev/example/NativiumModules.kt"]).toContain(
    '    registerNativeModules("fixture/Clock" to { module0() })\n',
  );
  expect(link(root).files).toContain(path.join(root, "src/clock.native.ts"));
});

const linkingSpec = (code: string) => () =>
  link(app({ "src/clock.native.ts": code, ...FOLDERS }));

const linkingPackage = (name: string, nativium: object) => () =>
  link(
    app({
      "package.json": withDependencies([name]),
      ...library(name, {}, SPEC),
      [`node_modules/${name}/package.json`]: JSON.stringify({ name, nativium }),
    }),
  );

const linkingApp = (namespace?: string, own?: string) => () =>
  linkWith(
    app({
      "package.json": JSON.stringify({
        name: "todos",
        ...(own != null && { nativium: { android: { namespace: own } } }),
      }),
      "src/clock.native.ts": SPEC,
      ...FOLDERS,
    }),
    { config: namespace == null ? {} : { native: { android: { namespace } } } },
  );

it("names the package, the file, and the fix when a spec names no implementation", () => {
  expect(linkingSpec(moduleSpec("Clock", 'android: "SystemClock"'))).toThrow(
    'fixture: src/clock.native.ts names no iOS implementation of fixture/Clock; add ios: "ClockModule" to its options',
  );
  expect(linkingSpec(moduleSpec("Clock", 'ios: "SystemClock"'))).toThrow(
    'fixture: src/clock.native.ts names no Android implementation of fixture/Clock; add android: "ClockModule" to its options',
  );
  expect(
    linkingSpec(
      'import { defineView } from "@nativium/core/native";\nexport interface Dial { props: { on: boolean } }\nexport default defineView<Dial>("Dial");\n',
    ),
  ).toThrow('add ios: { uikit: "DialView" } to its options');
});

it("explains a compiler error about an implementation, and only that", () => {
  const found = first(app({ "src/clock.native.ts": SPEC, ...FOLDERS }));
  const swift = swiftModule(found).references;
  const kotlin = kotlinModule(found).references;
  const generated = path.resolve("/out dir/NativiumModules.kt");
  const all = [
    { ...swift, file: "/out dir/Implementations+Nativium.swift" },
    { ...kotlin, file: generated },
  ];
  const [swiftLine] = swift.problems.keys();
  const [kotlinLine] = kotlin.problems.keys();
  expect(
    explain(
      `/out dir/Implementations+Nativium.swift:${swiftLine}:25: error: cannot find 'SystemClock' in scope\n  registerNativeModules(SystemClock.self as any ClockSpec.Type)\n                        ^~~~~~~~~~~\n`,
      all,
    ),
  ).toEqual([
    "fixture: src/clock.native.ts names SystemClock as the iOS implementation of Clock. It must be a class that implements ClockSpec, in the package's ios folder; add it there, or correct the spec. The compiler says: cannot find 'SystemClock' in scope",
  ]);
  expect(
    explain(
      `e: ${pathToFileURL(generated).href}:${kotlinLine}:45 Unresolved reference 'SystemClock'.\n`,
      all,
    ),
  ).toEqual([
    "fixture: src/clock.native.ts names SystemClock as the Android implementation of Clock. It must be a class that extends ClockSpec() and takes no arguments, in the package dev.example under the android folder; add it there, or correct the spec. The compiler says: Unresolved reference 'SystemClock'.",
  ]);
  expect(
    explain(
      `/app/ios/Clock.swift:${swiftLine}:3: error: type 'SystemClock' does not conform to protocol 'ClockSpec'\ne: ${pathToFileURL(path.resolve("/app/android/Clock.kt")).href}:${kotlinLine}:1 Unresolved reference 'x'.\n/out dir/Implementations+Nativium.swift:1:1: error: other\n`,
      all,
    ),
  ).toEqual([]);
});

it("rejects two specs of one package that generate one type", () => {
  expect(() =>
    link(app({ "src/a.native.ts": SPEC, "src/b.native.ts": SPEC, ...FOLDERS })),
  ).toThrow(
    "fixture: src/a.native.ts and src/b.native.ts both generate the type ClockSpec",
  );
});

it("asks a package with native code for a namespace of its own", () => {
  expect(linkingPackage("@acme/clock", {})).toThrow(
    /^@acme\/clock has native code and no Android namespace; add "nativium": \{ "android": \{ "namespace": "com\.example\.acmeclock" \} \} to .*package\.json$/,
  );
  const using = (namespace: string) =>
    linkingPackage("@acme/clock", { android: { namespace } });
  expect(using("clock")).toThrow(
    /can't use the Android namespace "clock", because a namespace is two or more names with dots between them; set nativium\.android\.namespace in .*package\.json to a Kotlin package of its own, such as "com\.example\.acmeclock"$/,
  );
  expect(using("dev.nativium.specs")).toThrow("because Nativium uses it");
  expect(using("com.native.clock")).toThrow(
    `because Android doesn't accept the Java keyword "native" in one`,
  );
});

it("suggests only namespaces that it accepts", () => {
  for (const name of ["@3d/camera", "native", "@acme/clock"]) {
    const suggested = new Set<string>();
    const root = app({
      "package.json": withDependencies([name]),
      [`node_modules/${name}/package.json`]: JSON.stringify({ name }),
    });
    for (const attempt of [
      linkingPackage(name, {}),
      linkingPackage(name, { android: { namespace: "x" } }),
      () =>
        link(root, {
          capabilities: { ...CAPABILITIES, specs: [`${name}/Clock`] },
        }),
    ])
      try {
        attempt();
      } catch (error) {
        const [, found = ""] =
          /"(com\.example\.\w+)"/.exec(String(error)) ?? [];
        suggested.add(found);
      }
    const [namespace = ""] = suggested;
    expect(suggested.size).toBe(1);
    expect(linkingPackage(name, { android: { namespace } })).not.toThrow();
  }
});

it("takes an app's namespace from vite.config.ts", () => {
  expect(linkingApp("com.todos")().packages[0]?.namespace).toBe("com.todos");
  expect(linkingApp()).toThrow(
    'todos has native code and no Android namespace; add native: { android: { namespace: "com.example.todos" } } to nativium() in vite.config.ts',
  );
  expect(linkingApp(undefined, "com.todos")).toThrow(
    'add native: { android: { namespace: "com.todos" } } to nativium() in vite.config.ts, since the one in package.json is for the apps that install a package',
  );
  expect(linkingApp(undefined, "com.native")).toThrow(
    'namespace: "com.example.todos"',
  );
  expect(linkingApp("todos")).toThrow(
    "set native.android.namespace in vite.config.ts to a Kotlin package of its own",
  );
  expect(linkingApp("com.todos", "com.todos")).not.toThrow();
  expect(linkingApp("com.todos", "com.other")).toThrow(
    'todos\'s Android namespace is "com.todos" in vite.config.ts and "com.other" in package.json; an app sets it only in vite.config.ts',
  );
});

it("writes a Kotlin implementation's full name, with keywords in backticks", () => {
  const native = { android: { namespace: "in.acme.object" } };
  const files = (code: string): Record<string, string> => {
    const [found] = link(app({ "src/clock.native.ts": code, ...FOLDERS }), {
      config: { native },
    }).packages;
    if (found == null) throw new Error("nothing linked");
    return kotlinModule(found).files;
  };
  const module = files(
    moduleSpec("Clock", 'ios: "SystemClock", android: "audio.SystemClock"'),
  );
  expect(Object.keys(module)).toContain("in/acme/object/ClockSpec.kt");
  expect(module["in/acme/object/ClockSpec.kt"]).toContain(
    "\npackage `in`.acme.`object`\n",
  );
  expect(module["in/acme/object/NativiumModules.kt"]).toContain(
    "\npackage `in`.acme.`object`\n",
  );
  expect(module["in/acme/object/NativiumModules.kt"]).toContain(
    "  private fun module0(): ClockSpec = `in`.acme.`object`.audio.SystemClock()\n",
  );
  const view = files(
    DIAL('ios: { uikit: "DialView" }, android: { view: "Dials.Round" }'),
  );
  expect(view["in/acme/object/DialSpec.kt"]).toContain(
    "`in`.acme.`object`.Dials.Round(nativeContext(), events)",
  );
  const content = files(
    DIAL('ios: { uikit: "DialView" }, android: { compose: "ui.DialContent" }'),
  );
  expect(content["in/acme/object/DialSpec.kt"]).toContain(
    "DialContentSpec = `in`.acme.`object`.ui.DialContent\n",
  );
  expect(content["in/acme/object/NativiumModules.kt"]).toContain(
    "DialContentSpec = `in`.acme.`object`.ui.DialContent\n",
  );
  expect(registration([{ namespace: "in.acme.object" }])).toContain(
    "\n    `in`.acme.`object`.NativiumModules.register()",
  );
});

it("rebuilds the dev app when the app's namespace or Android resources change", () => {
  const root = app({ "src/clock.native.ts": SPEC, ...FOLDERS });
  const stamp = (android: { namespace: string; resources?: Array<string> }) =>
    devStamp("android", link(root, { config: { native: { android } } }), root);
  const before = stamp({ namespace: "com.todos" });
  expect(stamp({ namespace: "com.todos" })).toBe(before);
  expect(stamp({ namespace: "com.tasks" })).not.toBe(before);
  expect(stamp({ namespace: "com.todos", resources: ["res"] })).not.toBe(
    before,
  );
});

it("links native code of an app without a name", () => {
  const found = first(
    app({ "package.json": "{}", "src/clock.native.ts": SPEC, ...FOLDERS }),
  );
  expect(found.name).toBe("app");
  expect(found.specs[0]?.spec.name).toBe("app/Clock");
});

it("says where a package's native code goes when its folder is missing", () => {
  expect(() =>
    link(app({ "src/clock.native.ts": SPEC, "ios/.keep": "" })),
  ).toThrow(
    /fixture has native modules and no .*[/\\]android folder; put its Kotlin code there/,
  );
});

it.each([
  ["/app/ios", "/"],
  [String.raw`C:\app\ios`, "\\"],
])("tells source code from a resource in %s", (folder, separator) => {
  const isSource = (...names: Array<string>): boolean =>
    isIOSSource([folder, ...names].join(separator));
  expect(isSource(".keep")).toBe(true);
  expect(isSource("Views", "Clock.swift")).toBe(true);
  expect(isSource("Clock.xcassets", "Contents.json")).toBe(false);
  expect(isSource(".hidden", "sound.wav")).toBe(false);
});

it("asks for a resource in the ios folder to be listed", () => {
  expect(() =>
    link(
      app({
        "src/clock.native.ts": SPEC,
        ...FOLDERS,
        "ios/Clock.xcassets/Contents.json": "{}",
      }),
    ),
  ).toThrow(
    /fixture: ios\/Clock\.xcassets\/Contents\.json isn't source code, .* list it in nativium\.ios\.resources/,
  );
});

it("generates the kind of view that the spec names", () => {
  const rich = first(
    app({
      "src/dial.native.ts": DIAL(
        'ios: { swiftui: "DialContent" }, android: { compose: "DialContent" }',
      ),
      ...FOLDERS,
    }),
  );
  expect(swiftModule(rich).files["DialSpec+Nativium.swift"]).toContain(
    "HostingView(DialContent(props: model, events: events))",
  );
  expect(swiftModule(rich).files["Implementations+Nativium.swift"]).toContain(
    "  _ = DialContent.self as any DialContentSpec.Type\n  registerNativeModules(DialViewModule.self)\n",
  );
  expect(kotlinModule(rich).files["dev/example/NativiumModules.kt"]).toContain(
    "  private fun content0(): DialContentSpec = dev.example.DialContent\n",
  );
  const plain = first(
    app({
      "src/dial.native.ts": DIAL(
        'ios: { uikit: "DialView" }, android: { view: "DialView" }',
      ),
      ...FOLDERS,
    }),
  );
  expect(swiftModule(plain).files["Implementations+Nativium.swift"]).toContain(
    "  _ = DialView.self as any DialViewSpec.Type\n",
  );
  expect(kotlinModule(plain).files["dev/example/DialSpec.kt"]).toContain(
    "dev.example.DialView(nativeContext(), events)",
  );
  expect(kotlinModule(plain).files["dev/example/NativiumModules.kt"]).toContain(
    "  private fun view0(context: android.content.Context, events: DialEvents): android.view.View = dev.example.DialView(context, events)\n  private fun spec0(context: android.content.Context, events: DialEvents): DialViewSpec = dev.example.DialView(context, events)\n",
  );
});

it("checks each native class that a spec declares", () => {
  const found = first(
    app({
      "src/deck.native.ts": `import { defineModule, NativeObject } from "@nativium/core/native";
export declare class Track extends NativeObject { constructor(title: string); play(): void }
export interface Deck { current(): Track }
export default defineModule<Deck>("Deck", { ios: "DeckModule", android: "DeckModule" });
`,
      ...FOLDERS,
    }),
  );
  expect(swiftModule(found).files["Implementations+Nativium.swift"]).toContain(
    "  _ = Track.self as any TrackSpec.Type\n",
  );
  const { files, references } = kotlinModule(found);
  expect(files["dev/example/NativiumModules.kt"]).toContain(
    "  private fun class0x0(title: String): TrackSpec = Track(title)\n",
  );
  expect([...references.problems.values()].at(-1)).toBe(
    "fixture: src/deck.native.ts declares the class Track, whose Android implementation has the same name. It must be a class that extends TrackSpec() and takes (title: String), in the package dev.example under the android folder; add it there, or correct the spec.",
  );
});

it("links nothing for an app without native code", () => {
  const linked = link(
    app({ "src/main.ts": 'document.body.textContent = "hi";' }),
  );
  expect(linked.packages).toEqual([]);
});

function library(
  name: string,
  config: { ios?: object; android?: object },
  spec?: string,
  version = "1.0.0",
): Record<string, string> {
  const base = `node_modules/${name}`;
  const android = {
    ...(spec != null && { namespace: `${name.replaceAll(/\W/g, "")}.code` }),
    ...config.android,
  };
  return {
    [`${base}/package.json`]: JSON.stringify({
      name,
      version,
      nativium: { ...config, android },
    }),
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
  expect(unused.packages).toEqual([]);
  expect(unused.ios.info).toBeUndefined();
  const used = link(root, {
    capabilities: { ...CAPABILITIES, specs: ["clock/Clock"] },
  });
  expect(used.packages.map((item) => item.name)).toEqual(["clock"]);
  expect(used.ios.info).toEqual({ ClockKey: true });
});

it("registers only the specs that the app uses, and compiles the whole package", () => {
  const base = "node_modules/kit";
  const root = app({
    "package.json": withDependencies(["kit"]),
    [`${base}/package.json`]: JSON.stringify({ name: "kit", nativium: NATIVE }),
    [`${base}/src/toggle.native.ts`]: named("Toggle"),
    [`${base}/src/stepper.native.ts`]: named("Stepper"),
    [`${base}/ios/Kit.swift`]: "",
    [`${base}/android/Kit.kt`]: "",
  });
  const [kit] = link(root, {
    capabilities: { ...CAPABILITIES, specs: ["kit/Toggle"] },
  }).packages;
  if (kit == null) throw new Error("nothing linked");
  const swift = swiftModule(kit).files;
  expect(Object.keys(swift)).toContain("StepperSpec+Nativium.swift");
  expect(swift["Implementations+Nativium.swift"]).toContain(
    "  _ = StepperModule.self as any StepperSpec.Type\n  registerNativeModules(ToggleModule.self as any ToggleSpec.Type)\n",
  );
  const registered = kotlinModule(kit).files["dev/example/NativiumModules.kt"];
  expect(registered).toContain('registerNativeModules("kit/Toggle"');
  expect(registered).not.toContain('registerNativeModules("kit/Stepper"');
});

it("links two packages that share a module name, a class name, and a type", () => {
  const packages = link(
    app({
      "package.json": withDependencies(["@east/clock", "@west/clock"]),
      ...library("@east/clock", {}, SPEC),
      ...library("@west/clock", {}, SPEC),
    }),
  ).packages;
  expect(packages.map(({ specs }) => specs[0]?.spec.name)).toEqual([
    "@east/clock/Clock",
    "@west/clock/Clock",
  ]);
  expect(packages.map(({ module }) => module)).toEqual([
    expect.stringMatching(/^EastClock_[0-9a-f]{8}$/),
    expect.stringMatching(/^WestClock_[0-9a-f]{8}$/),
  ]);
});

it("keeps what compiles a package's code in its own module", () => {
  const linked = link(
    app({
      "package.json": withDependencies(["a", "b"]),
      ...library(
        "a",
        {
          ios: { settings: { SWIFT_STRICT_MEMORY_SAFETY: "YES" } },
          android: { dependencies: ["com.example:a:1"] },
        },
        SPEC,
      ),
      ...library(
        "b",
        { ios: { settings: { SWIFT_STRICT_MEMORY_SAFETY: "NO" } } },
        SPEC,
      ),
    }),
  );
  expect(linked.ios.settings).toBeUndefined();
  expect(linked.android.dependencies).toBeUndefined();
  expect(linked.packages.map(({ ios }) => ios.settings)).toEqual([
    { SWIFT_STRICT_MEMORY_SAFETY: "YES" },
    { SWIFT_STRICT_MEMORY_SAFETY: "NO" },
  ]);
  expect(linked.packages[0]?.android.dependencies).toEqual(["com.example:a:1"]);
});

it("names both packages when they use one namespace", () => {
  const android = { namespace: "com.acme" };
  expect(() =>
    link(
      app({
        "package.json": withDependencies(["a", "b"]),
        ...library("a", { android }, SPEC),
        ...library("b", { android }, SPEC),
      }),
    ),
  ).toThrow("a and b both use the Android namespace com.acme");
});

function linkClocks(version: string): Linked {
  const copy = library("clock", {}, SPEC, version);
  return link(
    app({
      "package.json": withDependencies(["clock", "old-clock"]),
      ...library("clock", {}, SPEC, "2.0.0"),
      ...Object.fromEntries(
        Object.entries(copy).map(([file, text]) => [
          file.replace("clock/", "old-clock/"),
          text,
        ]),
      ),
    }),
  );
}

it("names both versions when two of one package are installed, and counts one version once", () => {
  expect(() => linkClocks("1.0.0")).toThrow(
    /^the app has two versions of clock, 2\.0\.0 \(.*node_modules[/\\]clock\) and 1\.0\.0 \(.*node_modules[/\\]old-clock\).*pnpm's overrides/,
  );
  expect(linkClocks("2.0.0").packages).toHaveLength(1);
});

const plugins = (version: string) => ({
  android: { plugins: [{ id: "com.google.devtools.ksp", version }] },
});

it("names both packages when they ask for two versions of one Gradle plugin", () => {
  expect(() =>
    link(
      app({
        "package.json": withDependencies(["a", "b"]),
        ...library("a", plugins("1"), SPEC),
        ...library("b", plugins("2"), SPEC),
      }),
    ),
  ).toThrow(
    "a uses version 1 of the Gradle plugin com.google.devtools.ksp and b uses 2",
  );
});

const strings = (text: string): string =>
  `<resources>\n  <string name="title">${text}</string>\n  <style name="T"><item name="android:gravity">top</item></style>\n</resources>\n`;

it("names both packages when they add one resource to the app", () => {
  const android = { resources: ["res"] };
  const linking = (files: Record<string, string>) => () =>
    link(
      app({
        "package.json": withDependencies(["a", "b"]),
        ...library(
          "a",
          { android, ios: { resources: ["Icons.xcassets"] } },
          SPEC,
        ),
        ...library(
          "b",
          { android, ios: { resources: ["Art.xcassets"] } },
          SPEC,
        ),
        ...files,
      }),
    );
  expect(
    linking({
      "node_modules/a/res/values/strings.xml": strings("A"),
      "node_modules/b/res/values-fr/text.xml": strings("B"),
    }),
  ).toThrow(
    "a's package.json and b's package.json both add the Android resource string/title",
  );
  expect(
    linking({
      "node_modules/a/res/values/strings.xml": strings("A"),
      "node_modules/b/res/values/strings.xml": `<resources><!-- ${strings("B")} --></resources>`,
    }),
  ).not.toThrow();
  const item = `<resources>\n  <item name='title' format="float" type="dimen">1</item>\n  <item type="id" name="title" />\n</resources>`;
  expect(
    linking({
      "node_modules/a/res/values/dimens.xml": item,
      "node_modules/b/res/values/dimens.xml": item,
    }),
  ).toThrow("both add the Android resource dimen/title");
  expect(
    linking({
      "node_modules/a/res/values/arrays.xml": item.replace("dimen", "array"),
      "node_modules/b/res/values/arrays.xml":
        '<resources><string-array name="title" /></resources>',
    }),
  ).toThrow("both add the Android resource array/title");
  expect(linking({ "node_modules/a/res/drawable/launch.xml": "" })).toThrow(
    "Nativium and a's package.json both add the Android resource drawable/launch",
  );
  expect(
    linking({
      "node_modules/a/res/drawable/mark.xml": "",
      "node_modules/b/res/drawable-hdpi/mark.9.png": "",
    }),
  ).toThrow("both add the Android resource drawable/mark");
  expect(
    linking({
      "node_modules/a/Icons.xcassets/mark.imageset/Contents.json": "{}",
      "node_modules/b/Art.xcassets/mark.imageset/Contents.json": "{}",
    }),
  ).toThrow("both add the iOS resource mark.imageset");
  expect(
    linking({
      "node_modules/a/res/values/strings.xml": strings("A"),
      "node_modules/a/res/values-fr/strings.xml": strings("A"),
      "node_modules/a/Icons.xcassets/mark.imageset/Contents.json": "{}",
      "node_modules/b/Art.xcassets/other.imageset/Contents.json": "{}",
    }),
  ).not.toThrow();
});

it("says so when the app uses the native code of a package that doesn't declare any", () => {
  const root = app({
    "package.json": withDependencies(["clock"]),
    "node_modules/clock/package.json": JSON.stringify({ name: "clock" }),
  });
  expect(() =>
    link(root, { capabilities: { ...CAPABILITIES, specs: ["clock/Clock"] } }),
  ).toThrow(
    "the app uses the native module clock/Clock, and clock has no nativium field in its package.json",
  );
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
