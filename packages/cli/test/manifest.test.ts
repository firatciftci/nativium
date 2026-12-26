import type { AndroidConfig } from "@nativium/core/internal/specs";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it, vi } from "vitest";
import type { App } from "nativium/internal/build";
import {
  androidProject,
  appBuild,
  appManifest,
  backupWarnings,
  manifestOverlay,
  removeStale,
  replacedBackupRules,
  resources,
} from "#android";
import { androidResources, GENERATED_ANDROID, mergeConfig } from "#config";
import { iosProject } from "#ios";
import { cssColor, webApp } from "#manifest";
import { bundleApp } from "nativium/internal/build";

const HOST = { directory: "/hosts/ios", checkout: null, version: "0" };
const ROOT = fileURLToPath(
  new URL("fixtures/capabilities/manifest", import.meta.url),
);

const out = mkdtempSync(path.join(tmpdir(), "sn-manifest-"));
const app: App = await bundleApp(ROOT, { outDir: out, hasBytecode: false });

afterAll(() => {
  rmSync(out, { recursive: true, force: true });
});

function excluded(xml = ""): Array<string> {
  return [...xml.matchAll(/<exclude domain="(\w+)" path="([^"]+)" \/>/g)].map(
    ([, domain, file]) => `${domain}/${file}`,
  );
}

it("keeps secrets, cookies, permission answers, and scheduled notifications out of Android backups", () => {
  const manifest = appManifest(app);
  for (const attribute of [
    'android:dataExtractionRules="@xml/nativium_data_extraction_rules"',
    'android:fullBackupContent="@xml/nativium_backup_rules"',
    'tools:replace="android:dataExtractionRules,android:fullBackupContent"',
  ])
    expect(manifest).toContain(attribute);
  const own = { domain: "sharedpref" as const, path: "com.example.sdk.xml" };
  const linked = {
    ...app.linked,
    android: { ...app.linked.android, backupExclusions: [own] },
  };
  const files = resources({ ...app, linked });
  const kept = [
    "sharedpref/nativium-secure.xml",
    "sharedpref/nativium-cookies.xml",
    "sharedpref/nativium.permissions.xml",
    "sharedpref/nativium.notifications.xml",
    "sharedpref/nativium.notifications.triggers.xml",
    "root/app_webview",
    "sharedpref/com.example.sdk.xml",
  ];
  const modern = files["xml/nativium_data_extraction_rules.xml"] ?? "";
  for (const mode of ["cloud-backup", "device-transfer"])
    expect(
      excluded(
        new RegExp(`<${mode}>(.*)</${mode}>`, "s").exec(modern)?.[1] ?? "",
      ),
    ).toEqual(kept);
  expect(excluded(files["xml/nativium_backup_rules.xml"])).toEqual(kept);
});

const OWN_RULES = ["dataExtractionRules", "fullBackupContent"].map(
  (name) =>
    `\tandroid:${name}\n\t\tADDED from /app/AndroidManifest.xml:4:5-49\n`,
);

function sdkReport(folder: string): string {
  return OWN_RULES.map(
    (lines) =>
      `${lines}\t\tREJECTED from [com.example:sdk:1.2.0] ${folder}/AndroidManifest.xml:8:9-53\n`,
  ).join("");
}

function sdkFolder(name: string, rules: string): string {
  const folder = path.join(out, name);
  mkdirSync(path.join(folder, "res/xml"), { recursive: true });
  writeFileSync(
    path.join(folder, "AndroidManifest.xml"),
    '<manifest><application android:dataExtractionRules="@xml/sdk_rules" android:fullBackupContent="true" /></manifest>',
  );
  writeFileSync(path.join(folder, "res/xml/sdk_rules.xml"), rules);
  return folder;
}

function withExclusions(paths: Array<string>): App {
  const backupExclusions = paths.map((file) => ({
    domain: "sharedpref" as const,
    path: file,
  }));
  return {
    ...app,
    linked: {
      ...app.linked,
      android: { ...app.linked.android, backupExclusions },
    },
  };
}

it("names each SDK whose Android backup rules the app's own replace", () => {
  const report = [
    "application",
    "MERGED from [com.example:sdk:1.2.0] /sdk/AndroidManifest.xml:7:5-9:55",
    "\tandroid:label",
    "\t\tADDED from /app/AndroidManifest.xml:6:5-24",
    "\t\tREJECTED from [com.example:label:1.0.0] /label/AndroidManifest.xml:8:9-20",
    "\tandroid:fullBackupContent",
    "\t\tADDED from /app/AndroidManifest.xml:5:5-48",
    "\t\tREJECTED from [com.example:sdk:1.2.0] /sdk/AndroidManifest.xml:9:9-52",
    "\tandroid:dataExtractionRules",
    "\t\tADDED from /app/AndroidManifest.xml:4:5-49",
    "\t\tREJECTED from [com.example:sdk:1.2.0] /sdk/AndroidManifest.xml:8:9-53",
    "\t\tREJECTED from [com.example:other:2.0.0] /other/AndroidManifest.xml:8:9-53",
    "\ttools:replace",
    "\t\tADDED from /app/AndroidManifest.xml:7:5-74",
  ].join("\n");
  expect([...replacedBackupRules(report)]).toEqual([
    ["com.example:sdk:1.2.0", "/sdk/AndroidManifest.xml"],
    ["com.example:other:2.0.0", "/other/AndroidManifest.xml"],
  ]);
});

it("fails when the merger's report doesn't show the app's own backup rules", () => {
  for (const report of ["", ...OWN_RULES])
    expect(() => replacedBackupRules(report)).toThrow(
      "doesn't show the app's own Android backup rules",
    );
  expect(replacedBackupRules(OWN_RULES.join("")).size).toBe(0);
});

it("names the files an SDK keeps out of backups until the app lists them", () => {
  const report = sdkReport(
    sdkFolder(
      "listed",
      '<data-extraction-rules><cloud-backup><exclude domain="sharedpref" path="sdk.xml"/><exclude path="other.xml" domain="sharedpref" /></cloud-backup></data-extraction-rules>',
    ),
  );
  expect(backupWarnings(app, report)).toEqual([
    'com.example:sdk:1.2.0 keeps files out of Android backups, and the app\'s rules replace its rules. Add these to native.android.backupExclusions in vite.config.ts: {"domain":"sharedpref","path":"sdk.xml"}, {"domain":"sharedpref","path":"other.xml"}',
  ]);
  expect(backupWarnings(withExclusions(["sdk.xml"]), report)).toEqual([
    expect.not.stringContaining("sdk.xml"),
  ]);
  expect(
    backupWarnings(withExclusions(["sdk.xml", "other.xml"]), report),
  ).toEqual([]);
});

it("warns about an SDK's backup rules that it can't list as exclusions", () => {
  const includes = sdkFolder(
    "includes",
    '<data-extraction-rules><cloud-backup><include domain="file" path="keep" /></cloud-backup></data-extraction-rules>',
  );
  for (const folder of [includes, path.join(out, "missing")])
    expect(backupWarnings(app, sdkReport(folder))).toEqual([
      expect.stringContaining("has its own Android backup rules"),
    ]);
});

function mergedExclusions(entry: unknown): unknown {
  return mergeConfig(
    [
      {
        origin: "vite.config.ts",
        directory: ROOT,
        config: {
          android: {
            backupExclusions: [entry] as NonNullable<
              AndroidConfig["backupExclusions"]
            >,
          },
        },
      },
    ],
    {},
    [],
    null,
  ).android.backupExclusions;
}

it("refuses a backup exclusion that Android would ignore or that covers a whole domain", () => {
  for (const file of [
    undefined,
    "",
    ".",
    "..",
    "../sdk.xml",
    "a/./b",
    "a//b",
    "/sdk.xml",
    "folder/",
    "*.xml",
    "sdk?.xml",
  ]) {
    const entry = { domain: "sharedpref", path: file };
    expect(() => mergedExclusions(entry), String(file)).toThrow(
      `vite.config.ts has ${JSON.stringify(entry)} in native.android.backupExclusions; path must`,
    );
  }
  for (const domain of [undefined, "shared_prefs"])
    expect(() => mergedExclusions({ domain, path: "sdk.xml" })).toThrow(
      "in native.android.backupExclusions; domain must be one of database, external, file, root, sharedpref",
    );
  const entry = { domain: "file", path: "sdk/cache.v1" };
  expect(mergedExclusions(entry)).toEqual([entry]);
});

it("takes the app's name, icons, colors, and start URL from the manifest", () => {
  expect(app.name).toBe("Notes");
  expect(app.icon).toBe(path.join(ROOT, "public/icons/any.png"));
  expect(app.splash.background).toBe("#fafafa");
  expect(app.web).toMatchObject({
    name: "Field Notes",
    start: "https://app.example.com/notes/?source=app",
    theme: "#663399",
    display: "fullscreen",
    orientation: "portrait",
  });
  expect(app.web?.maskable).toBe(path.join(ROOT, "public/icons/maskable.png"));
});

function androidBuild(hasDebugKey: boolean): string {
  return appBuild(
    app,
    { ...HOST, directory: "/hosts/android" },
    androidProject(app),
    hasDebugKey,
  );
}

function signedWith(text: string): Array<string> {
  return Array.from(
    text.matchAll(/signingConfig = (.+)/g),
    ([, config = ""]) => config,
  );
}

it("signs an Android release with the app's own key, and with the debug key only when asked", () => {
  const release = androidBuild(false);
  expect(signedWith(release)).toEqual(['signingConfigs.getByName("release")']);
  expect(release).toContain('throw GradleException("No signing key: "');
  for (const name of [
    "nativiumKeystore",
    "nativiumKeystorePassword",
    "nativiumKeyAlias",
    "nativiumKeyPassword",
  ])
    expect(release).toContain(`key.getValue("${name}")`);
  expect(release).not.toContain('"debug"');
  expect(release).toContain(
    String.raw`-keystore \"${homedir().replaceAll("\\", "/")}/upload.jks\"`,
  );
  vi.stubEnv("GRADLE_USER_HOME", "/gradle");
  expect(androidBuild(false)).toContain(
    `${path.join("/gradle", "gradle.properties").replaceAll("\\", "\\\\")}:`,
  );
  vi.unstubAllEnvs();
  const debug = androidBuild(true);
  expect(signedWith(debug)).toEqual(['signingConfigs.getByName("debug")']);
  expect(debug).not.toContain("nativiumKeystore");
});

it("gives the app and its extensions the build number, and iOS a version without the suffix", () => {
  const android = { ...HOST, directory: "/hosts/android" };
  for (const [version, build] of [
    ["1.4.0-beta.1", 410],
    ["1.4.0-beta.2", 411],
    ["1.4.0", 412],
  ] as const) {
    const upload = { ...app, version, build };
    const { plists } = iosProject(upload, HOST, "/project");
    expect(Object.keys(plists)).toContain("NativiumShare");
    for (const [target, { info }] of Object.entries(plists))
      expect(info, `${target} ${version}`).toMatchObject({
        CFBundleShortVersionString: "1.4.0",
        CFBundleVersion: String(build),
      });
    const project = androidProject(upload);
    const gradle = appBuild(upload, android, project, false);
    expect(gradle).toContain(`versionCode = ${build}`);
    expect(gradle).toContain(`versionName = "${version}"`);
  }
});

it("writes the manifest's settings into the iOS project", () => {
  const target = iosProject(app, HOST, "/project").plists[app.product];
  expect(target?.info).toMatchObject({
    CFBundleDisplayName: "Notes",
    CFBundleDevelopmentRegion: "fr",
    UISupportedInterfaceOrientations: ["UIInterfaceOrientationPortrait"],
    UIStatusBarHidden: true,
    nativiumDisplay: "fullscreen",
    nativiumStartURL: "https://app.example.com/notes/?source=app",
    UIApplicationShortcutItems: [
      {
        UIApplicationShortcutItemType: "https://app.example.com/notes/new",
        UIApplicationShortcutItemTitle: "New",
        UIApplicationShortcutItemSubtitle: "Start a blank note",
      },
    ],
    nativiumProtocolHandlers: [
      { protocol: "web+notes", url: "https://app.example.com/notes/open?u=%s" },
      { protocol: "mailto", url: "https://app.example.com/notes/mail?to=%s" },
    ],
    CFBundleURLTypes: [
      {
        CFBundleURLName: "com.example.notes",
        CFBundleURLSchemes: ["web+notes", "mailto", "com.example.notes.share"],
      },
    ],
  });
  expect(target?.entitlements).toMatchObject({
    "com.apple.developer.associated-domains": [
      "applinks:app.example.com",
      "webcredentials:app.example.com",
    ],
  });
});

it("lets an iPhone app animate at a ProMotion display's full rate", () => {
  const target = iosProject(app, HOST, "/project").plists[app.product];
  expect(target?.info.CADisableMinimumFrameDurationOnPhone).toBe(true);
});

it("declares no non-exempt encryption unless the app says otherwise", () => {
  const plists = (ios: typeof app.linked.ios) =>
    iosProject({ ...app, linked: { ...app.linked, ios } }, HOST, "/project")
      .plists[app.product]?.info;
  expect(plists(app.linked.ios)?.ITSAppUsesNonExemptEncryption).toBe(false);
  expect(
    plists({
      ...app.linked.ios,
      info: { ...app.linked.ios.info, ITSAppUsesNonExemptEncryption: true },
    })?.ITSAppUsesNonExemptEncryption,
  ).toBe(true);
});

it("reserves the name of every Android resource that Nativium adds to each app", () => {
  const directory = path.join(out, "generated-res");
  const host = fileURLToPath(
    new URL("../../../hosts/android/src/main/res", import.meta.url),
  );
  const files = resources({ ...app, web: null });
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(directory, file)), { recursive: true });
    writeFileSync(path.join(directory, file), text);
  }
  const names = new Set([
    ...androidResources(directory),
    ...androidResources(host),
    "drawable/launch_image",
    "drawable/ic_launcher_image",
  ]);
  expect([...names].toSorted((a, b) => a.localeCompare(b))).toEqual(
    GENERATED_ANDROID.toSorted((a, b) => a.localeCompare(b)),
  );
});

it("writes the manifest's settings into the Android project", () => {
  const overlay = manifestOverlay(app, androidProject(app));
  expect(overlay).toContain('android:autoVerify="true"');
  expect(overlay).toContain(
    '<data android:scheme="https" android:host="app.example.com" android:pathPrefix="/notes/" />',
  );
  expect(overlay).toContain('<data android:scheme="web+notes" />');
  expect(overlay).toContain('<data android:scheme="mailto" />');
  expect(overlay).toContain(
    'android:name="dev.nativium.startURL" android:value="https://app.example.com/notes/?source=app"',
  );
  expect(overlay).toContain(
    'android:name="dev.nativium.display" android:value="fullscreen"',
  );
  const main = appManifest(app);
  expect(main).toContain('android:screenOrientation="portrait"');
  expect(main).toContain('android:launchMode="singleTask"');
  expect(main).toContain('android:resource="@xml/shortcuts"');
  const files = resources(app);
  expect(files["xml/shortcuts.xml"]).toContain(
    'android:data="https://app.example.com/notes/new"',
  );
  expect(files["values/strings.xml"]).toContain(
    '<string name="shortcut0_short">New</string>',
  );
  expect(files["values/themes.xml"]).toContain(
    '<item name="android:colorPrimary">#663399</item>',
  );
  expect(files["values/themes.xml"]).toContain(
    '<item name="android:forceDarkAllowed">false</item>',
  );
  expect(files["values/bools.xml"]).toContain(
    '<bool name="light_theme">true</bool>',
  );
  expect(files["values-night/bools.xml"]).toContain(
    '<bool name="light_theme">false</bool>',
  );
});

it("clears generated Kotlin and the modules of packages that are gone before it writes the Android project", () => {
  const project = path.join(out, "stale");
  const spec = "src/generated/kotlin/dev/nativium/specs/OldSpec.kt";
  for (const name of ["app", "Kept_00000000", "Gone_00000000"]) {
    mkdirSync(path.join(project, name, path.dirname(spec)), {
      recursive: true,
    });
    writeFileSync(path.join(project, name, spec), "");
    writeFileSync(path.join(project, name, "build.gradle.kts"), "");
  }
  mkdirSync(path.join(project, "gradle"));
  removeStale(project, ["Kept_00000000"]);
  const isKept = (file: string) => existsSync(path.join(project, file));
  expect(isKept(`app/${spec}`)).toBe(false);
  expect(isKept("app/build.gradle.kts")).toBe(true);
  expect(isKept(`Kept_00000000/${spec}`)).toBe(false);
  expect(isKept("Kept_00000000/build.gradle.kts")).toBe(true);
  expect(isKept("Gone_00000000")).toBe(false);
  expect(isKept("gradle")).toBe(true);
});

it("falls back to the document for a start URL on another origin and leaves localhost unlinked", () => {
  const web = webApp("/app/static/manifest.webmanifest", "https://localhost", {
    start_url: "https://elsewhere.example/",
    display: "minimal-ui",
    orientation: "sideways",
  });
  expect(web).toMatchObject({
    start: "https://localhost/",
    display: "minimal-ui",
    orientation: null,
    icon: null,
    label: null,
  });
  expect(web.native.ios?.entitlements).toBeUndefined();
  expect(web.native.android?.manifest?.intentFilters).toEqual([]);
});

it("reads CSS colors and rejects what isn't one", () => {
  expect(cssColor("hsl(120 100% 25%)", "theme_color")).toBe("#008000");
  expect(cssColor("#abc", "theme_color")).toBe("#aabbcc");
  expect(() => cssColor("currentcolor", "theme_color")).toThrow(
    'theme_color is "currentcolor"; use a hex, rgb(), hsl(), or named color',
  );
});

it("writes the Firebase values for the app's package from google-services.json", () => {
  const file = path.join(out, "google-services.json");
  writeFileSync(
    file,
    JSON.stringify({
      project_info: {
        project_number: "123",
        project_id: "check",
        storage_bucket: "check.app",
      },
      client: [
        {
          client_info: {
            mobilesdk_app_id: "1:123:android:other",
            android_client_info: { package_name: "com.example.other" },
          },
          api_key: [{ current_key: "other" }],
        },
        {
          client_info: {
            mobilesdk_app_id: "1:123:android:abc",
            android_client_info: { package_name: app.id },
          },
          api_key: [{ current_key: "key" }],
        },
      ],
    }),
  );
  const linked = {
    ...app.linked,
    android: { ...app.linked.android, googleServices: file },
  };
  const values = resources({ ...app, linked })["values/google-services.xml"];
  expect(values).toContain(
    '<string name="google_app_id" translatable="false">1:123:android:abc</string>',
  );
  expect(values).toContain(
    '<string name="gcm_defaultSenderId" translatable="false">123</string>',
  );
  expect(values).toContain(
    '<string name="google_api_key" translatable="false">key</string>',
  );
  expect(values).not.toContain("firebase_database_url");
  const other = { ...app, id: "com.example.missing", linked };
  expect(() => resources(other)).toThrow(
    "google-services.json has no Android app with the package name com.example.missing",
  );
});

it("lets the shell profile driver builds and only those", () => {
  expect(appManifest({ ...app, driver: true })).toContain(
    '<profileable android:shell="true" />',
  );
  expect(appManifest({ ...app, driver: false })).not.toContain("profileable");
});

const SHARE_TARGET = {
  action: "https://app.example.com/notes/share",
  method: "POST",
  enctype: "multipart/form-data",
  params: { title: "name", text: "description" },
  files: [
    { name: "photos", accept: ["image/*", ".heic"] },
    { name: "notes", accept: [".nts"] },
  ],
};

const FILE_HANDLERS = [
  {
    action: "https://app.example.com/notes/open-file",
    types: ["text/markdown", "application/x-notes"],
    extensions: [".md", ".nts"],
  },
];

it("adds a share extension and document types on iOS for the manifest's share target and file handlers", () => {
  const spec = iosProject(app, HOST, "/project");
  const info = spec.plists[app.product]?.info ?? {};
  expect(JSON.parse(String(info.nativiumShareTarget))).toEqual(SHARE_TARGET);
  expect(JSON.parse(String(info.nativiumFileHandlers))).toEqual(FILE_HANDLERS);
  expect(info.nativiumClientMode).toBe("focus-existing");
  expect(info.CFBundleDocumentTypes).toEqual([
    {
      CFBundleTypeName: "Files",
      CFBundleTypeRole: "Viewer",
      LSHandlerRank: "Alternate",
      LSItemContentTypes: [
        "net.daringfireball.markdown",
        "dev.nativium.type.application-x-notes",
        "dev.nativium.file.nts",
      ],
    },
  ]);
  expect(info.UTImportedTypeDeclarations).toEqual([
    {
      UTTypeIdentifier: "dev.nativium.type.application-x-notes",
      UTTypeConformsTo: ["public.data"],
      UTTypeTagSpecification: { "public.mime-type": ["application/x-notes"] },
    },
    {
      UTTypeIdentifier: "dev.nativium.file.nts",
      UTTypeConformsTo: ["public.data"],
      UTTypeTagSpecification: { "public.filename-extension": ["nts"] },
    },
  ]);
  expect(info.CFBundleURLTypes).toEqual([
    {
      CFBundleURLName: "com.example.notes",
      CFBundleURLSchemes: ["web+notes", "mailto", "com.example.notes.share"],
    },
  ]);
  const share = spec.plists.NativiumShare;
  expect(share?.info).toMatchObject({
    nativiumShareScheme: "com.example.notes.share",
    NSExtension: {
      NSExtensionPointIdentifier: "com.apple.share-services",
      NSExtensionAttributes: {
        NSExtensionActivationRule:
          'SUBQUERY(extensionItems, $e, SUBQUERY($e.attachments, $a, ANY $a.registeredTypeIdentifiers UTI-CONFORMS-TO "public.plain-text" OR ANY $a.registeredTypeIdentifiers UTI-CONFORMS-TO "public.image" OR ANY $a.registeredTypeIdentifiers UTI-CONFORMS-TO "public.heic" OR ANY $a.registeredTypeIdentifiers UTI-CONFORMS-TO "dev.nativium.file.nts" OR ANY $a.registeredTypeIdentifiers UTI-CONFORMS-TO "public.url").@count >= 1).@count >= 1',
      },
    },
  });
  expect(share?.entitlements).toEqual({
    "com.apple.security.application-groups": ["group.com.example.notes"],
  });
  expect(spec.plists[app.product]?.entitlements).toMatchObject({
    "com.apple.security.application-groups": ["group.com.example.notes"],
  });
});

it("adds share and view intent filters on Android for the manifest's share target and file handlers", () => {
  const overlay = manifestOverlay(app, androidProject(app));
  expect(overlay).toContain(
    '<action android:name="android.intent.action.SEND" />\n        <action android:name="android.intent.action.SEND_MULTIPLE" />',
  );
  for (const type of ["text/plain", "image/*", "image/heic"])
    expect(overlay).toContain(`<data android:mimeType="${type}" />`);
  expect(overlay).toContain('<data android:scheme="content" />');
  expect(overlay).toContain('<data android:mimeType="text/markdown" />');
  expect(overlay).toContain('<data android:mimeType="application/x-notes" />');
  expect(overlay).toContain(
    'android:name="dev.nativium.clientMode" android:value="focus-existing"',
  );
  expect(overlay).toContain('android:name="dev.nativium.shareTarget"');
  expect(overlay).toContain('android:name="dev.nativium.fileHandlers"');
});

function target(share: object): unknown {
  return webApp("/app/static/manifest.webmanifest", "https://localhost", {
    share_target: share,
  }).native.ios?.info?.nativiumShareTarget;
}

it("drops a share target that the spec rejects", () => {
  expect(target({ action: "/s", method: "PUT" })).toBeUndefined();
  expect(
    target({ action: "/s", method: "GET", enctype: "multipart/form-data" }),
  ).toBeUndefined();
  expect(
    target({
      action: "/s",
      method: "POST",
      params: { files: [{ name: "f", accept: "image/*" }] },
    }),
  ).toBeUndefined();
  expect(target({ action: "https://elsewhere.example/s" })).toBeUndefined();
  expect(JSON.parse(String(target({ params: { text: "t" } })))).toEqual({
    action: "https://localhost/manifest.webmanifest",
    method: "GET",
    enctype: "application/x-www-form-urlencoded",
    params: { text: "t" },
    files: [],
  });
});
