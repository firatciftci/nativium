import type { License } from "@nativium/core/internal/build";
import type {
  AndroidComponent,
  AndroidProject,
  IntentFilter,
} from "@nativium/core/internal/specs";
import {
  COMPOSE_PACKAGE,
  generateComposeSupport,
  kotlinName,
} from "@nativium/core/internal/specs";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import process, { env } from "node:process";
import { pathToFileURL } from "node:url";
import type { App, Shell } from "./build.ts";
import type { Host } from "./hosts.ts";
import type { LinkedPackage, References } from "./link.ts";
import { devEngine } from "./engine.ts";
import {
  DEV_APP,
  escapeXml,
  host,
  installHermes,
  licenseIdentifier,
  lockHost,
  runExplained,
  stage,
  stageLicenses,
  write,
} from "./hosts.ts";
import { explain, hasCompose, kotlinModule, sourcesOf } from "./link.ts";
import { writeHostSpecs } from "./specs.ts";
import { writeBundleManifest } from "./updates.ts";
import { precompileAndroidWasm } from "./wasm.ts";

const ABIS =
  'providers.gradleProperty("nativiumAbis").getOrElse("arm64-v8a,x86_64").split(",")';

export const COMPILE_SDK = 37;
export const NDK_VERSION = "30.0.16248370";
const LOCATION = path.join(".gradle", "nativium-location");
const BUILD_STATE = [".gradle", ".kotlin", ".cxx", "build"];

export function forgetMovedBuild(project: string): void {
  const location = path.resolve(project);
  const stamp = path.join(location, LOCATION);
  if (existsSync(stamp) && readFileSync(stamp, "utf8") !== location) {
    const modules = readdirSync(location, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => path.join(location, entry.name));
    for (const directory of [location, ...modules])
      for (const state of BUILD_STATE)
        rmSync(path.join(directory, state), { recursive: true, force: true });
  }
  write(stamp, location);
}

function gradle(
  android: Host,
  project: string,
  tasks: Array<string>,
  references: Array<References> = [],
): void {
  forgetMovedBuild(project);
  if (android.checkout != null) forgetMovedBuild(android.directory);
  runExplained(
    path.join(
      project,
      process.platform === "win32" ? "gradlew.bat" : "gradlew",
    ),
    [...tasks, "--no-daemon", "--quiet"],
    project,
    (output) => explain(output, references),
  );
}

const MAVEN_LICENSES = `
tasks.register("nativiumLicenses") {
  doLast {
    val parser = javax.xml.parsers.DocumentBuilderFactory.newInstance().newDocumentBuilder()
    fun text(element: org.w3c.dom.Element, tag: String): String =
      element.getElementsByTagName(tag).item(0)?.textContent?.trim() ?: ""
    fun licenses(coordinates: String, depth: Int): List<Map<String, String>> {
      val file = configurations.detachedConfiguration(dependencies.create("$coordinates@pom")).resolve().singleOrNull()
      if (file == null || depth > 4) return emptyList()
      val root = parser.parse(file).documentElement
      val found = root.getElementsByTagName("license")
      if (found.length > 0)
        return (0 until found.length).map {
          val license = found.item(it) as org.w3c.dom.Element
          mapOf("name" to text(license, "name"), "url" to text(license, "url"))
        }
      val parent = root.getElementsByTagName("parent").item(0) as? org.w3c.dom.Element ?: return emptyList()
      return licenses("\${text(parent, "groupId")}:\${text(parent, "artifactId")}:\${text(parent, "version")}", depth + 1)
    }
    val entries = configurations.getByName("releaseRuntimeClasspath").incoming.resolutionResult.allComponents
      .mapNotNull { it.id as? org.gradle.api.artifacts.component.ModuleComponentIdentifier }
      .filter { it.group != "dev.nativium" && it.group != "com.facebook.hermes" }
      .sortedBy { "\${it.group}:\${it.module}" }
      .map { mapOf("name" to "\${it.group}:\${it.module}", "version" to it.version, "licenses" to licenses("\${it.group}:\${it.module}:\${it.version}", 0)) }
    val output = layout.buildDirectory.file("nativium/maven-licenses.json").get().asFile
    output.parentFile.mkdirs()
    output.writeText(groovy.json.JsonOutput.toJson(entries))
  }
}
`;

function scriptsIn(directory: string): Array<string> {
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(directory, entry.name, "build.gradle.kts"))
    .filter((script) => existsSync(script));
}

function buildScripts(android: Host, project: string): Array<string> {
  const scripts = [
    path.join(project, "settings.gradle.kts"),
    ...scriptsIn(project),
  ];
  if (android.checkout == null) return scripts;
  return [
    ...scripts,
    path.join(android.directory, "build.gradle.kts"),
    ...scriptsIn(android.directory),
  ];
}

function collectMavenLicenses(android: Host, project: string): void {
  const hash = createHash("sha256");
  for (const script of buildScripts(android, project))
    hash.update(script).update(readFileSync(script));
  const key = hash.digest("hex");
  const stamp = path.join(
    project,
    "app",
    "build",
    "nativium",
    "maven-licenses.key",
  );
  if (
    existsSync(stamp) &&
    readFileSync(stamp, "utf8") === key &&
    existsSync(path.join(path.dirname(stamp), "maven-licenses.json"))
  )
    return;
  gradle(android, project, [":app:nativiumLicenses"]);
  writeFileSync(stamp, key);
}

function mavenLicenses(project: string): Array<License> {
  const entries = JSON.parse(
    readFileSync(
      path.join(project, "app", "build", "nativium", "maven-licenses.json"),
      "utf8",
    ),
  ) as Array<{
    name: string;
    version: string;
    licenses: Array<{ name: string; url: string }>;
  }>;
  return entries.map((entry) => ({
    name: entry.name,
    version: entry.version,
    identifier:
      entry.licenses
        .map((license) => licenseIdentifier(license.name) ?? license.name)
        .join(" AND ") || "NOASSERTION",
    text: entry.licenses
      .map((license) =>
        [license.name, license.url].filter((part) => part !== "").join("\n"),
      )
      .join("\n\n"),
  }));
}

const ENGINE_ASSETS = "src/engine";

function kotlinString(text: string): string {
  return JSON.stringify(text).replaceAll("$", String.raw`\$`);
}

function kotlinPath(file: string): string {
  return kotlinString(file.replaceAll("\\", "/"));
}

const APP_NAMESPACE = "dev.nativium.app";
const COMPOSE_MODULE = "NativiumCompose";
const COMPOSE_UI = "androidx.compose.ui:ui:1.12.1";
const COMPOSE_PLUGIN = "org.jetbrains.kotlin.plugin.compose";
const GENERATED = "src/generated/kotlin";

function modulesOf({ linked }: Shell): Array<string> {
  return [
    ...(linked.packages.some((item) => hasCompose(item))
      ? [COMPOSE_MODULE]
      : []),
    ...linked.packages.map((item) => item.module),
  ];
}

function settings(shell: Shell, android: Host): string {
  const maven = (folder: string): string =>
    `maven { url = uri(${JSON.stringify(pathToFileURL(path.join(android.directory, folder)).href)}) }`;
  const local = android.checkout == null ? `\n    ${maven("maven")}` : "";
  const included =
    android.checkout == null
      ? ""
      : `includeBuild(${kotlinPath(android.directory)})\n`;
  const hermes = `exclusiveContent {\n      forRepository { ${maven(android.checkout == null ? "maven" : "hermes")} }\n      filter { includeGroup("com.facebook.hermes") }\n    }`;
  return `pluginManagement {\n  repositories {\n    google()\n    mavenCentral()\n    gradlePluginPortal()\n  }\n}\n\ndependencyResolutionManagement {\n  repositories {\n    ${hermes}\n    google()\n    mavenCentral()${local}\n  }\n}\n\nrootProject.name = ${JSON.stringify(shell.product)}\n\ninclude(":app")\n${modulesOf(
    shell,
  )
    .map((name) => `include(${JSON.stringify(`:${name}`)})\n`)
    .join("")}${included}`;
}

const APPLICATION = "dev.nativium.generated.ModulesApplication";
const KOTLIN = "2.5.0";

export function registration(
  packages: Array<Pick<LinkedPackage, "namespace">>,
): string {
  const body = packages
    .map(
      (item) =>
        `\n    ${kotlinName(item.namespace)}.NativiumModules.register()`,
    )
    .join("");
  return `package dev.nativium.generated\n\nimport android.app.Application\n\nclass ModulesApplication : Application() {\n  override fun onCreate() {\n    super.onCreate()${body}\n  }\n}\n`;
}

function attributes(
  values: Record<string, string | boolean | undefined>,
): string {
  return Object.entries(values)
    .filter(([, value]) => value != null)
    .map(([name, value]) => ` ${name}="${escapeXml(String(value))}"`)
    .join("");
}

function intentBody(filter: IntentFilter, inner: string): string {
  const lines = [
    ...filter.actions.map(
      (name) => `${inner}<action${attributes({ "android:name": name })} />`,
    ),
    ...(filter.categories ?? []).map(
      (name) => `${inner}<category${attributes({ "android:name": name })} />`,
    ),
    ...(filter.data ?? []).map(
      (data) =>
        `${inner}<data${attributes({
          "android:scheme": data.scheme,
          "android:host": data.host,
          "android:pathPrefix": data.pathPrefix,
          "android:mimeType": data.mimeType,
        })} />`,
    ),
  ];
  return `${lines.join("\n")}\n`;
}

function intentFilter(filter: IntentFilter, indent: string): string {
  return `${indent}<intent-filter${attributes({ "android:autoVerify": filter.autoVerify })}>\n${intentBody(filter, `${indent}  `)}${indent}</intent-filter>\n`;
}

function metadata(
  values: Record<string, string> | undefined,
  indent: string,
): string {
  return Object.entries(values ?? {})
    .map(
      ([name, value]) =>
        `${indent}<meta-data${attributes({ "android:name": name, "android:value": value })} />\n`,
    )
    .join("");
}

function component(tag: string, item: AndroidComponent): string {
  const body = [
    ...(item.intentFilters ?? []).map((filter) =>
      intentFilter(filter, " ".repeat(6)),
    ),
    metadata(item.metaData, " ".repeat(6)),
  ].join("");
  const open = `    <${tag}${attributes({
    "android:name": item.name,
    "android:exported": item.exported ?? false,
    "android:permission": item.permission,
    "android:authorities": item.authorities,
    "android:foregroundServiceType": item.foregroundServiceType,
  })}`;
  return body === "" ? `${open} />\n` : `${open}>\n${body}    </${tag}>\n`;
}

export function androidProject(shell: Shell): AndroidProject {
  const { android } = shell.linked;
  const project: AndroidProject = {
    manifest: structuredClone(android.manifest ?? {}),
    gradle: {
      plugins: android.plugins ?? [],
      dependencies: [
        ...shell.linked.units.android.map((unit) => `dev.nativium:${unit}`),
        ...(android.dependencies ?? []),
      ],
      proguard: android.proguard ?? [],
    },
  };
  if (shell.linked.families.includes("apple-sign-in"))
    (project.manifest.intentFilters ??= []).push({
      actions: ["android.intent.action.VIEW"],
      categories: [
        "android.intent.category.DEFAULT",
        "android.intent.category.BROWSABLE",
      ],
      data: [{ scheme: `${shell.id.toLowerCase()}.auth` }],
    });
  shell.hooks?.android?.(project);
  return project;
}

export function androidNeeds(
  { linked }: Shell,
  { manifest }: AndroidProject,
): Array<string> {
  const blocked = new Set(linked.android.blockedPermissions);
  return (manifest.permissions ?? [])
    .map((permission) =>
      typeof permission === "string" ? permission : permission.name,
    )
    .filter((name) => !blocked.has(name))
    .map((name) => `permission:${name}`);
}

export function manifestOverlay(
  shell: Shell,
  { manifest }: AndroidProject,
): string {
  const blocked = new Set(shell.linked.android.blockedPermissions);
  const requested = new Map<string, number | undefined>();
  const declared = manifest.permissions ?? [];
  for (const permission of declared) {
    const { name, maxSdkVersion } =
      typeof permission === "string" ? { name: permission } : permission;
    if (blocked.has(name)) continue;
    const known = requested.get(name);
    if (!requested.has(name)) requested.set(name, maxSdkVersion);
    else if (known != null && maxSdkVersion != null)
      requested.set(name, Math.max(known, maxSdkVersion));
    else requested.set(name, undefined);
  }
  const permissions = [
    ...[...requested].map(
      ([name, maxSdkVersion]) =>
        `  <uses-permission${attributes({ "android:name": name, "android:maxSdkVersion": maxSdkVersion?.toString() })} />\n`,
    ),
    ...[...blocked].map(
      (name) =>
        `  <uses-permission${attributes({ "android:name": name, "tools:node": "remove" })} />\n`,
    ),
  ].join("");
  const features = (manifest.features ?? [])
    .map(
      (feature) =>
        `  <uses-feature${attributes({ "android:name": feature.name, "android:required": feature.required ?? true })} />\n`,
    )
    .join("");
  const queries =
    (manifest.queries ?? []).length === 0
      ? ""
      : `  <queries>\n${(manifest.queries ?? [])
          .map((query) =>
            "package" in query
              ? `    <package${attributes({ "android:name": query.package })} />\n`
              : `    <intent>\n${intentBody(query.intent, " ".repeat(6))}    </intent>\n`,
          )
          .join("")}  </queries>\n`;
  const activity =
    (manifest.intentFilters ?? []).length === 0
      ? ""
      : `    <activity android:name="dev.nativium.NativiumActivity" android:exported="true">\n${(manifest.intentFilters ?? []).map((filter) => intentFilter(filter, " ".repeat(6))).join("")}    </activity>\n`;
  const components = [
    ...(manifest.services ?? []).map((item) => component("service", item)),
    ...(manifest.receivers ?? []).map((item) => component("receiver", item)),
    ...(manifest.providers ?? []).map((item) => component("provider", item)),
  ].join("");
  return `<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android"\n  xmlns:tools="http://schemas.android.com/tools">\n${permissions}${features}${queries}  <application android:name="${APPLICATION}">\n${metadata(manifest.metaData, " ".repeat(4))}${activity}${components}  </application>\n</manifest>\n`;
}

const JAVA = `  compileOptions {\n    sourceCompatibility = JavaVersion.VERSION_17\n    targetCompatibility = JavaVersion.VERSION_17\n  }`;

function engineDependency(android: Host): string {
  return android.checkout == null
    ? `dev.nativium:nativium:${android.version}`
    : "dev.nativium:nativium";
}

function pluginLines(plugins: Array<{ id: string }>): string {
  return plugins
    .map((plugin) => `\n  id(${JSON.stringify(plugin.id)})`)
    .join("");
}

function libraryBuild({
  namespace,
  plugins = [],
  sources = [],
  resources = [],
  isCompose,
  dependencies,
}: {
  namespace: string;
  plugins?: Array<{ id: string }>;
  sources?: Array<string>;
  resources?: Array<string>;
  isCompose: boolean;
  dependencies: Array<string>;
}): string {
  const applied = [...(isCompose ? [{ id: COMPOSE_PLUGIN }] : []), ...plugins];
  const folders = [
    ...[GENERATED, ...sources].map(
      (directory) => `\n    kotlin.srcDir(${kotlinPath(directory)})`,
    ),
    ...resources.map(
      (directory) => `\n    res.srcDir(${kotlinPath(directory)})`,
    ),
  ].join("");
  const compose = isCompose
    ? "\n  buildFeatures {\n    compose = true\n  }\n"
    : "";
  return `plugins {\n  id("com.android.library")${pluginLines(applied)}\n}\n\nandroid {\n  namespace = ${JSON.stringify(namespace)}\n  compileSdk = ${COMPILE_SDK}\n\n  defaultConfig {\n    minSdk = 28\n  }\n\n  sourceSets.getByName("main") {${folders}\n  }\n${compose}\n${JAVA}\n}\n\ndependencies {${dependencies.map((line) => `\n  ${line}`).join("")}\n}\n`;
}

function versioned(shell: Shell, android: Host, item: string): string {
  return android.checkout == null &&
    shell.linked.units.android.some((unit) => item === `dev.nativium:${unit}`)
    ? `${item}:${android.version}`
    : item;
}

function packageBuild(
  shell: Shell,
  android: Host,
  linked: LinkedPackage,
  model: AndroidProject,
): string {
  const isCompose = hasCompose(linked);
  const isOwn = linked.directory === shell.root;
  const { plugins, dependencies } = isOwn ? model.gradle : linked.android;
  return libraryBuild({
    namespace: linked.namespace,
    plugins,
    sources: [sourcesOf(linked, "android")],
    resources: linked.android.resources,
    isCompose,
    dependencies: [
      `implementation(${JSON.stringify(engineDependency(android))})`,
      ...(isCompose ? [`implementation(project(":${COMPOSE_MODULE}"))`] : []),
      ...dependencies.map(
        (item) =>
          `implementation(${JSON.stringify(versioned(shell, android, item))})`,
      ),
    ],
  });
}

function noKey(): string {
  const keystore = `${homedir().replaceAll("\\", "/")}/upload.jks`;
  const gradle = env.GRADLE_USER_HOME ?? path.join(homedir(), ".gradle");
  return [
    `An app signed with another key can't update this one later, so the build stops instead of choosing a key. Set all four in ${path.join(gradle, "gradle.properties")}:`,
    "",
    `nativiumKeystore=${keystore}`,
    "nativiumKeystorePassword=...",
    "nativiumKeyAlias=upload",
    "nativiumKeyPassword=...",
    "",
    `To make a key, run keytool -genkeypair -keystore "${keystore}" -alias upload -keyalg RSA -keysize 2048 -validity 10000`,
    "Keep it out of the project, so it's never committed.",
    "To try the release app without one, run nativium build android --debug-key",
  ].join("\n");
}

function releaseKey(): string {
  return `
  signingConfigs {
    create("release") {
      val key = listOf("nativiumKeystore", "nativiumKeystorePassword", "nativiumKeyAlias", "nativiumKeyPassword")
        .associateWith { providers.gradleProperty(it).orNull.orEmpty() }
      val missing = key.filterValues { it.isBlank() }.keys
      if (missing.isNotEmpty())
        throw GradleException("No signing key: " + missing.joinToString() + (if (missing.size == 1) " has" else " have") + " no value. " + ${kotlinString(noKey())})
      storeFile = file(key.getValue("nativiumKeystore"))
      storePassword = key.getValue("nativiumKeystorePassword")
      keyAlias = key.getValue("nativiumKeyAlias")
      keyPassword = key.getValue("nativiumKeyPassword")
    }
  }
`;
}

export function appBuild(
  shell: Shell,
  android: Host,
  project: AndroidProject,
  hasDebugKey: boolean,
): string {
  const isDev = shell.stamp != null;
  const { linked } = shell;
  const devapp = path.join(android.directory, "devapp", "src", "main");
  const kotlin = [...(isDev ? [path.join(devapp, "kotlin")] : []), GENERATED]
    .map((directory) => `\n    kotlin.srcDir(${kotlinPath(directory)})`)
    .join("");
  const devSources = isDev
    ? `\n    manifest.srcFile(${kotlinPath(path.join(devapp, "AndroidManifest.xml"))})\n    res.srcDir(${kotlinPath(path.join(devapp, "res"))})\n    assets.srcDir(${kotlinPath(ENGINE_ASSETS)})`
    : "";
  const resources = (linked.android.resources ?? [])
    .map((directory) => `\n    res.srcDir(${kotlinPath(directory)})`)
    .join("");
  const sources = `\n  sourceSets.getByName("main") {${devSources}${resources}${kotlin}\n  }\n  sourceSets.getByName("${isDev ? "debug" : "release"}") {\n    manifest.srcFile("src/generated/AndroidManifest.xml")\n  }\n`;
  const dependencies = [
    ...[
      engineDependency(android),
      ...project.gradle.dependencies.map((item) =>
        versioned(shell, android, item),
      ),
    ].map((item) => JSON.stringify(item)),
    ...linked.packages.map((item) => `project(":${item.module}")`),
  ]
    .map((item) => `\n  implementation(${item})`)
    .join("");
  const proguard = project.gradle.proguard
    .map((file) => `, file(${kotlinPath(file)})`)
    .join("");
  const release = isDev
    ? `\n  androidResources {\n    noCompress += "hbc"\n  }\n`
    : `${hasDebugKey ? "" : releaseKey()}\n  buildTypes {\n    release {\n      isMinifyEnabled = true\n      isShrinkResources = true\n      proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt")${proguard})\n      signingConfig = signingConfigs.getByName("${hasDebugKey ? "debug" : "release"}")\n    }\n  }\n\n  androidResources {\n    val assets = file("src/main/assets")\n    noCompress += fileTree(assets).matching { include("**/main.hbc") }.map { it.relativeTo(assets).invariantSeparatorsPath }\n    ignoreAssetsPatterns += listOf("!.svn", "!.git", "!.ds_store", "!*.scc", ".*", "!CVS", "!thumbs.db", "!picasa.ini", "!*~")\n  }\n`;
  return `plugins {\n  id("com.android.application")${pluginLines(project.gradle.plugins)}\n}\n\nandroid {\n  namespace = ${JSON.stringify(isDev ? DEV_APP : APP_NAMESPACE)}\n  compileSdk = ${COMPILE_SDK}\n  ndkVersion = "${NDK_VERSION}"\n\n  defaultConfig {\n    applicationId = ${JSON.stringify(shell.id)}\n    minSdk = 28\n    targetSdk = 37\n    versionCode = ${shell.build}\n    versionName = ${JSON.stringify(shell.stamp ?? shell.version)}\n    ndk {\n      abiFilters += ${ABIS}\n    }\n  }\n${sources}${release}\n  packaging {\n    jniLibs {\n      pickFirsts += "**/libc++_shared.so"\n    }\n  }\n\n${JAVA}\n}\n\ndependencies {${dependencies}\n}\n${isDev ? "" : MAVEN_LICENSES}`;
}

export function appManifest(shell: Shell): string {
  const orientation =
    shell.web?.orientation == null
      ? ""
      : `\n      android:screenOrientation="${shell.web.orientation}"`;
  const shortcuts =
    (shell.web?.shortcuts ?? []).length === 0
      ? ""
      : '\n      <meta-data\n        android:name="android.app.shortcuts"\n        android:resource="@xml/shortcuts" />';
  const metadata = [
    ...(shell.driver ? ['    <profileable android:shell="true" />'] : []),
    `    <meta-data\n      android:name="dev.nativium.origin"\n      android:value="${escapeXml(shell.origin ?? "")}" />`,
    ...(shell.driver
      ? [
          '    <meta-data\n      android:name="dev.nativium.driver"\n      android:value="true" />',
        ]
      : []),
    ...(shell.updates == null
      ? []
      : [
          `    <meta-data\n      android:name="dev.nativium.updates"\n      android:value="${escapeXml(JSON.stringify(shell.updates))}" />`,
        ]),
  ].join("\n");
  return `<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools">\n\n  <uses-permission android:name="android.permission.INTERNET" />\n\n  <application\n    android:dataExtractionRules="@xml/nativium_data_extraction_rules"\n    android:fullBackupContent="@xml/nativium_backup_rules"\n    android:icon="@mipmap/ic_launcher"\n    android:label="@string/app_name"\n    android:theme="@style/Theme.App"\n    tools:replace="android:dataExtractionRules,android:fullBackupContent"${shell.driver || shell.linked.families.includes("local-network") ? '\n    android:usesCleartextTraffic="true"' : ""}>\n${metadata}\n    <activity\n      android:name="dev.nativium.NativiumActivity"\n      android:configChanges="orientation|screenSize|screenLayout|smallestScreenSize|uiMode|fontScale|density|keyboard|keyboardHidden"\n      android:launchMode="singleTask"${orientation}\n      android:exported="true">\n      <intent-filter>\n        <action android:name="android.intent.action.MAIN" />\n        <category android:name="android.intent.category.LAUNCHER" />\n      </intent-filter>${shortcuts}\n    </activity>\n  </application>\n</manifest>\n`;
}

function theme(items: string): string {
  return `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n  <style name="Theme.App" parent="@android:style/Theme.DeviceDefault.Light.NoActionBar">\n    <item name="android:windowLightStatusBar">true</item>\n    <item name="android:windowLightNavigationBar">true</item>\n    <item name="android:forceDarkAllowed">false</item>\n    <item name="android:isLightTheme">@bool/light_theme</item>\n${items}  </style>\n</resources>\n`;
}

function lightTheme(isLight: boolean): string {
  return `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n  <bool name="light_theme">${isLight}</bool>\n</resources>\n`;
}

function resourceText(text: string): string {
  return escapeXml(text).replaceAll("'", String.raw`\'`);
}

function shortcutsXml(shell: Shell): Record<string, string> {
  const shortcuts = shell.web?.shortcuts ?? [];
  if (shortcuts.length === 0) return {};
  const items = shortcuts
    .map(
      (shortcut) =>
        `  <shortcut\n    android:shortcutId="${shortcut.id}"\n    android:enabled="true"\n    android:shortcutShortLabel="@string/${shortcut.id}_short"\n    android:shortcutLongLabel="@string/${shortcut.id}_long">\n    <intent\n      android:action="android.intent.action.VIEW"\n      android:targetPackage="${escapeXml(shell.id)}"\n      android:targetClass="dev.nativium.NativiumActivity"\n      android:data="${escapeXml(shortcut.url)}" />\n  </shortcut>\n`,
    )
    .join("");
  return {
    "xml/shortcuts.xml": `<?xml version="1.0" encoding="utf-8"?>\n<shortcuts xmlns:android="http://schemas.android.com/apk/res/android">\n${items}</shortcuts>\n`,
  };
}

type GoogleServices = {
  project_info?: {
    project_number?: string;
    project_id?: string;
    storage_bucket?: string;
    firebase_url?: string;
  };
  client?: Array<{
    client_info?: {
      mobilesdk_app_id?: string;
      android_client_info?: { package_name?: string };
    };
    api_key?: Array<{ current_key?: string }>;
  }>;
};

function googleServices(shell: Shell): Record<string, string> {
  const file = shell.linked.android.googleServices;
  if (file == null) return {};
  const parsed = JSON.parse(readFileSync(file, "utf8")) as GoogleServices;
  const client = parsed.client?.find(
    (item) => item.client_info?.android_client_info?.package_name === shell.id,
  );
  if (client == null)
    throw new Error(
      `${path.basename(file)} has no Android app with the package name ${shell.id}`,
    );
  const project = parsed.project_info ?? {};
  const values: Record<string, string | undefined> = {
    google_app_id: client.client_info?.mobilesdk_app_id,
    gcm_defaultSenderId: project.project_number,
    project_id: project.project_id,
    google_api_key: client.api_key?.[0]?.current_key,
    google_crash_reporting_api_key: client.api_key?.[0]?.current_key,
    google_storage_bucket: project.storage_bucket,
    firebase_database_url: project.firebase_url,
  };
  const strings = Object.entries(values)
    .filter((entry): entry is [string, string] => entry[1] != null)
    .map(
      ([name, value]) =>
        `  <string name="${name}" translatable="false">${escapeXml(value)}</string>\n`,
    )
    .join("");
  return {
    "values/google-services.xml": `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n${strings}</resources>\n`,
  };
}

function backupRules(shell: Shell): Record<string, string> {
  const folder = path.join(
    host("android").directory,
    "devapp/src/main/res/xml",
  );
  const exclusions = (shell.linked.android.backupExclusions ?? []).map(
    ({ domain, path: file }) =>
      `<exclude${attributes({ domain, path: file })} />`,
  );
  return Object.fromEntries(
    ["nativium_backup_rules.xml", "nativium_data_extraction_rules.xml"].map(
      (name) => [
        `xml/${name}`,
        readFileSync(path.join(folder, name), "utf8").replaceAll(
          /^( *)<\/(?:cloud-backup|device-transfer|full-backup-content)>$/gm,
          (end, indent: string) =>
            [...exclusions.map((item) => `${indent}  ${item}`), end].join("\n"),
        ),
      ],
    ),
  );
}

type Exclusion = { domain: string; path: string };

function excludedIn(xml: string): Array<Exclusion> {
  const found: Array<Exclusion> = [];
  for (const [, text = ""] of xml.matchAll(/<exclude\s([^>]*)>/g)) {
    const domain = /\bdomain\s*=\s*["']([^"']*)["']/.exec(text)?.[1];
    const file = /\bpath\s*=\s*["']([^"']*)["']/.exec(text)?.[1];
    if (domain != null && file != null) found.push({ domain, path: file });
  }
  return found;
}

function backupRulesOf(manifest: string): Array<Exclusion> | null {
  if (!existsSync(manifest)) return null;
  const rules = readFileSync(manifest, "utf8").matchAll(
    /android:(?:dataExtractionRules|fullBackupContent)\s*=\s*["']([^"']*)["']/g,
  );
  const found: Array<Exclusion> = [];
  for (const [, value = ""] of rules) {
    if (value === "true") continue;
    const name = /^@xml\/(\w+)$/.exec(value)?.[1];
    const file = path.join(path.dirname(manifest), "res/xml", `${name}.xml`);
    if (name == null || !existsSync(file)) return null;
    const xml = readFileSync(file, "utf8").replaceAll(/<!--[\s\S]*?-->/g, "");
    if (xml.includes("<include")) return null;
    found.push(...excludedIn(xml));
  }
  return found;
}

export function replacedBackupRules(report: string): Map<string, string> {
  const found = new Map<string, string>();
  const own = new Set<string>();
  let attribute = "";
  for (const line of report.split(/\r?\n/)) {
    attribute = /^\t(\S+)$/.exec(line)?.[1] ?? attribute;
    if (
      attribute !== "android:dataExtractionRules" &&
      attribute !== "android:fullBackupContent"
    )
      continue;
    if (/^\t\tADDED from [^[]/.test(line)) own.add(attribute);
    const [, sdk, manifest] =
      /^\t\tREJECTED from \[([^\]]+)\] (.+?):\d+:\d+-/.exec(line) ?? [];
    if (sdk != null && manifest != null) found.set(sdk, manifest);
  }
  if (own.size !== 2)
    throw new Error(
      "Gradle's manifest merger report doesn't show the app's own Android backup rules, so this build can't tell which SDKs' rules they replace",
    );
  return found;
}

export function backupWarnings(shell: Shell, report: string): Array<string> {
  const covered = excludedIn(Object.values(backupRules(shell)).join("\n"));
  const isCovered = (rule: Exclusion): boolean =>
    covered.some(
      (item) =>
        item.domain === rule.domain &&
        `${rule.path}/`.startsWith(`${item.path}/`),
    );
  const warnings: Array<string> = [];
  for (const [sdk, manifest] of replacedBackupRules(report)) {
    const rules = backupRulesOf(manifest);
    if (rules == null) {
      warnings.push(
        `${sdk} has its own Android backup rules, and the app's rules replace them. If it keeps files out of backups, list those files in native.android.backupExclusions in vite.config.ts.`,
      );
      continue;
    }
    const missing = new Set(
      rules
        .filter((rule) => !isCovered(rule))
        .map((rule) => JSON.stringify(rule)),
    );
    if (missing.size > 0)
      warnings.push(
        `${sdk} keeps files out of Android backups, and the app's rules replace its rules. Add these to native.android.backupExclusions in vite.config.ts: ${[...missing].join(", ")}`,
      );
  }
  return warnings;
}

export function resources(shell: Shell): Record<string, string> {
  const labels = (shell.web?.shortcuts ?? [])
    .map(
      (shortcut) =>
        `  <string name="${shortcut.id}_short">${resourceText(shortcut.label)}</string>\n  <string name="${shortcut.id}_long">${resourceText(shortcut.long)}</string>\n`,
    )
    .join("");
  const primary =
    shell.web?.theme == null
      ? ""
      : `    <item name="android:colorPrimary">${shell.web.theme}</item>\n`;
  return {
    ...shortcutsXml(shell),
    ...googleServices(shell),
    ...backupRules(shell),
    "values/strings.xml": `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n  <string name="app_name">${resourceText(shell.name)}</string>\n${labels}</resources>\n`,
    "values/colors.xml": `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n  <color name="launch_background">${escapeXml(shell.splash.background)}</color>\n</resources>\n`,
    "values/bools.xml": lightTheme(true),
    "values-night/bools.xml": lightTheme(false),
    "values/themes.xml": theme(
      `    <item name="android:windowBackground">@drawable/launch</item>\n${primary}`,
    ),
    "values-v31/themes.xml": theme(
      `    <item name="android:windowBackground">@drawable/launch</item>\n    <item name="android:windowSplashScreenBackground">@color/launch_background</item>\n${primary}`,
    ),
    "drawable/launch.xml": `<?xml version="1.0" encoding="utf-8"?>\n<layer-list xmlns:android="http://schemas.android.com/apk/res/android">\n  <item android:drawable="@color/launch_background" />\n  <item\n    android:width="80dp"\n    android:height="80dp"\n    android:gravity="center"\n    android:drawable="@drawable/launch_image" />\n</layer-list>\n`,
    "mipmap-anydpi/ic_launcher.xml": `<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n  <background android:drawable="@android:color/white" />\n  <foreground>\n    <inset\n      android:drawable="@drawable/ic_launcher_image"\n      android:inset="16.7%" />\n  </foreground>\n</adaptive-icon>\n`,
  };
}

export function pinGradle(android: Host, project: string): void {
  for (const file of [
    "gradlew",
    "gradlew.bat",
    "gradle/wrapper",
    "gradle/gradle-daemon-jvm.properties",
  ])
    cpSync(path.join(android.directory, file), path.join(project, file), {
      recursive: true,
    });
}

export function removeStale(project: string, modules: Array<string>): void {
  const kept = new Set(["app", ...modules]);
  const entries = readdirSync(project);
  for (const entry of entries) {
    const directory = path.join(project, entry);
    if (kept.has(entry))
      rmSync(path.join(directory, GENERATED), { recursive: true, force: true });
    else if (existsSync(path.join(directory, "build.gradle.kts")))
      rmSync(directory, { recursive: true });
  }
}

function generate(
  shell: Shell,
  android: Host,
  project: string,
  hasDebugKey = false,
  model = androidProject(shell),
): Array<References> {
  if (android.checkout != null) {
    installHermes(android.checkout);
    writeHostSpecs(android.checkout);
  }
  const hostProperties = readFileSync(
    path.join(android.directory, "gradle.properties"),
    "utf8",
  );
  const properties = [
    "org.gradle.caching=true",
    ...hostProperties
      .split(/\r?\n/)
      .filter((line) => !line.startsWith("hermesVersion=")),
  ].join("\n");
  const { packages } = shell.linked;
  const modules = modulesOf(shell);
  if (existsSync(project)) removeStale(project, modules);
  const plugins = new Map<string, string | undefined>();
  const applied = [
    ...(modules.includes(COMPOSE_MODULE)
      ? [{ id: COMPOSE_PLUGIN, version: KOTLIN }]
      : []),
    ...model.gradle.plugins,
    ...packages.flatMap((item) => item.android.plugins),
  ];
  for (const { id, version } of applied)
    plugins.set(id, version ?? plugins.get(id));
  const references: Array<References> = [];
  const libraries: Record<string, string> = {};
  for (const item of packages) {
    const found = kotlinModule(item);
    const directory = `${item.module}/${GENERATED}`;
    libraries[`${item.module}/build.gradle.kts`] = packageBuild(
      shell,
      android,
      item,
      model,
    );
    for (const [name, text] of Object.entries(found.files))
      libraries[`${directory}/${name}`] = text;
    references.push({
      ...found.references,
      file: path.join(project, directory, found.references.file),
    });
  }
  const files: Record<string, string> = {
    "settings.gradle.kts": settings(shell, android),
    "build.gradle.kts": `plugins {\n  id("com.android.application") version "9.5.3" apply false\n  id("org.jetbrains.kotlin.android") version ${JSON.stringify(KOTLIN)} apply false\n  id("com.android.library") version "9.5.3" apply false${[...plugins].map(([id, version]) => `\n  id(${JSON.stringify(id)})${version == null ? "" : ` version ${JSON.stringify(version)}`} apply false`).join("")}\n}\n`,
    "app/src/generated/AndroidManifest.xml": manifestOverlay(shell, model),
    "app/src/generated/kotlin/dev/nativium/generated/ModulesApplication.kt":
      registration(packages),
    ...libraries,
    ...(modules.includes(COMPOSE_MODULE) && {
      [`${COMPOSE_MODULE}/build.gradle.kts`]: libraryBuild({
        namespace: COMPOSE_PACKAGE,
        isCompose: true,
        dependencies: [
          `implementation(${JSON.stringify(engineDependency(android))})`,
          `api(${JSON.stringify(COMPOSE_UI)})`,
        ],
      }),
      [`${COMPOSE_MODULE}/${GENERATED}/NativeCompose.kt`]:
        generateComposeSupport(),
    }),
    "gradle.properties": properties,
    "app/build.gradle.kts": appBuild(shell, android, model, hasDebugKey),
  };
  for (const [file, text] of Object.entries(files))
    write(path.join(project, file), text);
  pinGradle(android, project);
  if (shell.stamp != null) return references;
  const main = path.join(project, "app", "src", "main");
  const res = path.join(main, "res");
  rmSync(res, { recursive: true, force: true });
  write(path.join(main, "AndroidManifest.xml"), appManifest(shell));
  const generated = Object.entries(resources(shell));
  for (const [file, text] of generated) write(path.join(res, file), text);
  mkdirSync(path.join(res, "drawable-nodpi"), { recursive: true });
  cpSync(
    shell.web?.maskable ?? shell.icon,
    path.join(res, "drawable-nodpi", "ic_launcher_image.png"),
  );
  cpSync(
    shell.splash.image,
    path.join(res, "drawable-nodpi", "launch_image.png"),
  );
  return references;
}

export function buildAndroid(
  app: App,
  options: { debugKey: boolean },
): Array<string> {
  const release = lockHost("android");
  try {
    return buildAndroidApp(app, options);
  } finally {
    release();
  }
}

function buildAndroidApp(
  app: App,
  { debugKey }: { debugKey: boolean },
): Array<string> {
  const android = host("android");
  const project = path.join(app.root, ".nativium", "android");
  const model = androidProject(app);
  const references = generate(app, android, project, debugKey, model);
  const assets = path.join(project, "app", "src", "main", "assets", "app");
  stage(app.bundle, assets, "android");
  collectMavenLicenses(android, project);
  stageLicenses(
    app.bundle,
    assets,
    "android",
    app.linked.units.android,
    mavenLicenses(project),
  );
  if (app.linked.families.includes("wasm"))
    precompileAndroidWasm(app.bundle, assets);
  writeBundleManifest(app, "android", assets, androidNeeds(app, model));
  gradle(
    android,
    project,
    [":app:assembleRelease", ":app:bundleRelease"],
    references,
  );
  const outputs = path.join(project, "app", "build", "outputs");
  const report = path.join(
    outputs,
    "logs",
    "manifest-merger-release-report.txt",
  );
  const warnings = backupWarnings(app, readFileSync(report, "utf8"));
  for (const warning of warnings) console.warn(warning);
  const out = path.join(app.root, "dist", "android");
  mkdirSync(out, { recursive: true });
  const apk = path.join(out, `${app.product}.apk`);
  const aab = path.join(out, `${app.product}.aab`);
  cpSync(path.join(outputs, "apk", "release", "app-release.apk"), apk);
  cpSync(path.join(outputs, "bundle", "release", "app-release.aab"), aab);
  return [apk, aab];
}

export async function buildAndroidDevApp(
  shell: Shell,
  abis: Array<string> = [],
): Promise<string> {
  const release = lockHost("android");
  try {
    return await buildAndroidDevShell(shell, abis);
  } finally {
    release();
  }
}

async function buildAndroidDevShell(
  shell: Shell,
  abis: Array<string>,
): Promise<string> {
  const android = host("android");
  const project = path.join(shell.root, ".nativium", "dev-android");
  await devEngine(path.join(project, "app", ENGINE_ASSETS));
  const references = generate(shell, android, project);
  gradle(
    android,
    project,
    [
      ":app:assembleDebug",
      ...(abis.length > 0 ? [`-PnativiumAbis=${abis.join(",")}`] : []),
    ],
    references,
  );
  return path.join(
    project,
    "app",
    "build",
    "outputs",
    "apk",
    "debug",
    "app-debug.apk",
  );
}
