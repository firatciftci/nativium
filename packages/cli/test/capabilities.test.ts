import type { BuildManifest } from "@nativium/core/internal/build";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";
import type { App } from "nativium/internal/build";
import { androidProject, appManifest, manifestOverlay } from "#android";
import { iosProject, plist, privacyManifest, requiredReasons } from "#ios";
import { privacyDraft } from "#privacy";
import { bundleApp } from "nativium/internal/build";

const EXTENSION = path.resolve("/app/ios/NotificationService");
const HOST = { directory: "/hosts/ios", checkout: null, version: "0" };

const outs: Array<string> = [];

afterEach(() => {
  for (const out of outs.splice(0))
    rmSync(out, { recursive: true, force: true });
});

function fixture(name: string): string {
  return fileURLToPath(
    new URL(`fixtures/capabilities/${name}`, import.meta.url),
  );
}

async function build(name: string): Promise<App> {
  const out = mkdtempSync(path.join(tmpdir(), "sn-capabilities-"));
  outs.push(out);
  return bundleApp(fixture(name), { outDir: out, hasBytecode: false });
}

function declarations(app: App): {
  info: string;
  manifest: string;
  dependencies: string;
} {
  const project = iosProject(app, HOST, "/project");
  return {
    info: JSON.stringify(project.plists[app.product]?.info),
    manifest: manifestOverlay(app, androidProject(app)),
    dependencies: JSON.stringify(
      project.project.targets.find(({ name }) => name === app.product)?.[
        "package-product-members"
      ],
    ),
  };
}

it("links a family the app uses, with its purpose string and permissions", async () => {
  const app = await build("used");
  expect(app.linked.families).toEqual(["geolocation"]);
  const { capabilities } = JSON.parse(
    readFileSync(path.join(app.bundle, "nativium.json"), "utf8"),
  ) as BuildManifest;
  expect(capabilities.families.geolocation).toEqual([
    { file: "src/main.ts", line: 1, column: 0 },
  ]);
  const { info, manifest, dependencies } = declarations(app);
  expect(dependencies).toContain('{"product-name":"NativiumGeolocation"');
  expect(info).toContain(
    '"NSLocationWhenInUseUsageDescription":"Show nearby stores"',
  );
  expect(info).not.toContain("NSCameraUsageDescription");
  expect(app.linked.localized).toEqual({
    en: { NSLocationWhenInUseUsageDescription: "Show nearby stores" },
    fr: {
      NSLocationWhenInUseUsageDescription: "Afficher les magasins proches",
    },
  });
  expect(manifest).toContain("android.permission.ACCESS_FINE_LOCATION");
  expect(manifest).not.toContain("android.permission.CAMERA");
  expect(manifest).not.toContain("android.permission.POST_NOTIFICATIONS");
  expect(manifest).toContain(
    '<uses-permission android:name="android.permission.READ_PHONE_STATE" tools:node="remove" />',
  );
  expect(manifest).toContain(
    '<meta-data android:name="com.vendor.key" android:value="abc" />',
  );
  const main = readFileSync(path.join(app.bundle, "main.js"), "utf8");
  expect(main.split("\n", 1)[0]).toBe(
    '"use strict";globalThis[Symbol.for("nativium.families")] = ["geolocation"];',
  );
}, 60_000);

it("fails a build whose family has no purpose string, naming the call site", async () => {
  await expect(build("missing")).rejects.toThrow(
    'geolocation needs a purpose string on iOS; add permissions: { "geolocation": "Why the app needs it" } to nativium() in vite.config.ts (the app uses it at src/main.ts:1:1)',
  );
}, 60_000);

it("links nothing for an app that uses no family", async () => {
  const app = await build("unused");
  expect(app.linked.families).toEqual([]);
  const parts = readdirSync(path.join(app.bundle, "__nativium"));
  expect(parts).toContain("streams.js");
  for (const name of [
    "recorder",
    "wasm",
    "webaudio",
    "webgl",
    "webgpu",
    "webrtc",
  ])
    expect(parts).not.toContain(`${name}.js`);
  const { info, manifest, dependencies } = declarations(app);
  expect(dependencies).not.toContain("NativiumGeolocation");
  expect(info).not.toContain("UsageDescription");
  expect(manifest).not.toContain("uses-permission");
}, 60_000);

it("links the GL and WebP units only for an app that asks for a WebGL context", async () => {
  const app = await build("webgl");
  expect(app.linked.families).toEqual(["canvas", "gl"]);
  expect(app.linked.units).toEqual({
    ios: ["NativiumWebP", "NativiumGL"],
    android: ["gl"],
    modules: [],
  });
  const project = iosProject(app, HOST, "/project");
  expect(JSON.stringify(project.project.targets[0])).toContain(
    '"product-name":"NativiumGL"',
  );
  const unused = await build("unused");
  expect(unused.linked.units).toEqual({ ios: [], android: [], modules: [] });
}, 60_000);

it("links the GPU unit only for an app that uses navigator.gpu", async () => {
  const app = await build("webgpu");
  expect(app.linked.families).toEqual(["webgpu"]);
  expect(app.linked.units).toEqual({
    ios: ["NativiumGPU", "NativiumWebP"],
    android: ["gpu"],
    modules: [],
  });
}, 60_000);

it("links the GPU unit for an app that uses navigator.gpu only in a worker", async () => {
  const app = await build("webgpu-worker");
  expect(app.linked.families).toEqual(["webgpu"]);
  expect(app.linked.units.ios).toEqual(["NativiumGPU", "NativiumWebP"]);
}, 60_000);

it("links push and its Android unit for an app that reads registration.pushManager", async () => {
  const app = await build("push");
  expect(app.linked.families).toEqual(["push"]);
  expect(app.linked.units).toEqual({
    ios: ["NativiumSubtle"],
    android: ["push", "subtle"],
    modules: [],
  });
  const { info, manifest, dependencies } = declarations(app);
  expect(info).toContain('"UIBackgroundModes":["remote-notification"]');
  expect(manifest).toContain("android.permission.POST_NOTIFICATIONS");
  expect(dependencies).not.toContain("NativiumGL");
}, 60_000);

it("links the Web Crypto unit only for an app that uses crypto.subtle", async () => {
  const app = await build("web-crypto");
  expect(app.linked.families).toEqual(["web-crypto"]);
  expect(app.linked.units).toEqual({
    ios: ["NativiumSubtle"],
    android: ["subtle"],
    modules: [],
  });
  expect(androidProject(app).gradle.dependencies).toContain(
    "dev.nativium:subtle",
  );
}, 60_000);

it("links the Android video decoders only for an app that uses media elements", async () => {
  const app = await build("media");
  expect(app.linked.families).toEqual(["media"]);
  expect(app.linked.units).toEqual({
    ios: [],
    android: ["decoders"],
    modules: [],
  });
  expect(androidProject(app).gradle.dependencies).toContain(
    "dev.nativium:decoders",
  );
  const unused = await build("unused");
  expect(androidProject(unused).gradle.dependencies).not.toContain(
    "dev.nativium:decoders",
  );
}, 60_000);

it("asks for READ_CONTACTS only below Android 17 for an app that uses the Contact Picker", async () => {
  const app = await build("contacts");
  expect(app.linked.families).toEqual(["contacts"]);
  const { info, manifest } = declarations(app);
  expect(manifest).toContain(
    '<uses-permission android:name="android.permission.READ_CONTACTS" android:maxSdkVersion="36" />',
  );
  expect(info).not.toContain("NSContactsUsageDescription");
  const project = androidProject(app);
  project.manifest.permissions = [
    ...(project.manifest.permissions ?? []),
    "android.permission.READ_CONTACTS",
  ];
  const merged = manifestOverlay(app, project);
  expect(merged.match(/READ_CONTACTS/g)).toHaveLength(1);
  expect(merged).toContain(
    '<uses-permission android:name="android.permission.READ_CONTACTS" />',
  );
}, 60_000);

it("declares local network access, and lets plain http through, for an app that uses the local network", async () => {
  const app = await build("local-network");
  expect(app.linked.families).toEqual(["local-network"]);
  const { info, manifest } = declarations(app);
  expect(info).toContain(
    '"NSLocalNetworkUsageDescription":"Find your printer"',
  );
  expect(manifest).toContain("android.permission.ACCESS_LOCAL_NETWORK");
  expect(appManifest(app)).toContain('android:usesCleartextTraffic="true"');
  const other = await build("contacts");
  expect(declarations(other).info).not.toContain("NSLocalNetwork");
  expect(declarations(other).manifest).not.toContain("ACCESS_LOCAL_NETWORK");
  expect(appManifest(other)).not.toContain("usesCleartextTraffic");
}, 60_000);

it("links Sign in with Apple with its entitlement on iOS and its callback scheme on Android", async () => {
  const app = await build("apple-sign-in");
  expect(app.linked.families).toEqual(["apple-sign-in"]);
  const project = iosProject(app, HOST, "/project");
  expect(project.plists[app.product]?.entitlements).toEqual({
    "com.apple.developer.applesignin": ["Default"],
  });
  const { manifest, dependencies } = declarations(app);
  expect(dependencies).toContain('{"product-name":"NativiumAppleSignIn"');
  expect(manifest).toContain(
    `<data android:scheme="${app.id.toLowerCase()}.auth" />`,
  );
  expect(manifest).toContain(
    '<activity android:name="dev.nativium.NativiumActivity" android:exported="true">',
  );
  const unused = await build("unused");
  expect(manifestOverlay(unused, androidProject(unused))).not.toContain(
    ".auth",
  );
}, 60_000);

it("links a family the analysis can't see when capabilities.include names it", async () => {
  const app = await build("dynamic");
  expect(app.linked.families).toEqual(["geolocation"]);
  expect(declarations(app).info).toContain(
    '"NSLocationWhenInUseUsageDescription":"Show nearby stores"',
  );
}, 60_000);

it("writes entitlements, the privacy manifest, extensions, and hook changes into the projects", async () => {
  const app = await build("used");
  const linked = {
    ...app.linked,
    ios: {
      ...app.linked.ios,
      extensions: [
        { kind: "notification-service" as const, sources: EXTENSION },
      ],
    },
  };
  const project = iosProject({ ...app, linked }, HOST, "/project");
  const [target, extension] = project.project.targets;
  expect(project.plists[app.product]?.entitlements).toEqual({
    "com.apple.developer.associated-domains": ["applinks:example.com"],
    "com.apple.security.application-groups": [`group.${app.id}`],
  });
  expect(project.plists[app.product]?.info).toMatchObject({
    nativiumAppGroup: `group.${app.id}`,
    nativiumAppID: app.id,
  });
  expect(target?.dependencies).toEqual(["NotificationService"]);
  expect(target?.["build-phases"]).toContainEqual({
    kind: "copy",
    name: "Embed Foundation Extensions",
    "bundle-base-path": "plugins-directory",
  });
  expect(extension).toMatchObject({
    name: "NotificationService",
    "product-type": "app-extension",
    "build-settings": {
      PRODUCT_BUNDLE_IDENTIFIER: `${app.id}.NotificationService`,
    },
  });
  expect(project.project.files).toContainEqual({
    kind: "folder",
    path: EXTENSION,
    "target-membership": ["NotificationService"],
  });
  expect(project.plists.NotificationService).toMatchObject({
    info: { nativiumAppGroup: `group.${app.id}`, nativiumAppID: app.id },
    entitlements: {
      "com.apple.security.application-groups": [`group.${app.id}`],
    },
  });
  expect(project.project["build-settings"].SWIFT_STRICT_CONCURRENCY).toBe(
    "complete",
  );
  const privacy = plist(privacyManifest(app.linked.ios.privacy));
  expect(privacy).toContain("<key>NSPrivacyTracking</key>\n  <false />");
  expect(privacy).toContain(
    "<string>NSPrivacyAccessedAPICategoryUserDefaults</string>",
  );
  expect(manifestOverlay(app, androidProject(app))).toContain(
    '<uses-feature android:name="android.hardware.location.gps" android:required="false" />',
  );
}, 60_000);

it("writes a spec's purpose strings under the keys its package names, letting the app override them", async () => {
  const { info } = declarations(await build("declared"));
  expect(info).toContain(
    '"NSContactsUsageDescription":"Invite people from your address book"',
  );
  expect(info).toContain(
    '"NSCalendarsFullAccessUsageDescription":"Plan your week"',
  );
  expect(info).not.toContain("purposes");
}, 60_000);

it("declares a reason for each required-reason API a binary imports", () => {
  expect(
    requiredReasons(["_malloc", "_stat$INODE64", "_mach_absolute_time"]),
  ).toEqual([
    { type: "NSPrivacyAccessedAPICategoryFileTimestamp", reasons: ["C617.1"] },
    { type: "NSPrivacyAccessedAPICategorySystemBootTime", reasons: ["35F9.1"] },
  ]);
  expect(requiredReasons(["_statfs", "_statistics"])).toEqual([
    { type: "NSPrivacyAccessedAPICategoryDiskSpace", reasons: ["E174.1"] },
  ]);
  const host = plist(privacyManifest());
  expect(host).toContain(
    "<string>NSPrivacyAccessedAPICategoryDiskSpace</string>\n      <key>NSPrivacyAccessedAPITypeReasons</key>\n      <array>\n        <string>E174.1</string>",
  );
  expect(plist(privacyManifest({}, []))).toContain(
    "<key>NSPrivacyAccessedAPITypes</key>\n  <array>\n  </array>",
  );
});

it("drafts each store's privacy answers from the families the app uses", async () => {
  const app = await build("used");
  const { capabilities } = JSON.parse(
    readFileSync(path.join(app.bundle, "nativium.json"), "utf8"),
  ) as BuildManifest;
  const ios = privacyDraft(capabilities.families, "ios");
  expect(ios).toContain(
    "| Precise Location, Coarse Location | geolocation | `src/main.ts:1` |",
  );
  expect(ios).toContain("ITSAppUsesNonExemptEncryption");
  const android = privacyDraft(capabilities.families, "android");
  expect(android).toContain(
    "| Precise location, Approximate location | geolocation | `src/main.ts:1` |",
  );
  expect(android).not.toContain("ITSAppUsesNonExemptEncryption");
  expect(privacyDraft({}, "android")).toContain(
    "Your app's code calls no web API that reads personal data.",
  );
});
