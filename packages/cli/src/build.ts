import type { BuildManifest, CallerTable } from "@nativium/core/internal/build";
import type { AppConfig } from "@nativium/core/internal/specs";
import type { Build, NativeApi } from "@nativium/vite/integration";
import type { PluginOption } from "vite";
import remapping from "@jridgewell/remapping";
import {
  BUILD_MANIFEST,
  CALLERS_PATH,
  PART_FAMILIES,
  PARTS_PATH,
  REALM_PATH,
  ROUTES,
} from "@nativium/core/internal/build";
import { RELEASE_DRIVER, RELEASE_PLATFORM } from "@nativium/core/internal/dev";
import { nativeApi } from "@nativium/vite/integration";
import { APP_FILES } from "@nativium/vite/internal/chunks";
import { findIntegrations } from "@nativium/vite/internal/integrations";
import { WEB_OUT_DIR } from "@nativium/vite/internal/plugins";
import {
  appendFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process, { env } from "node:process";
import { fileURLToPath } from "node:url";
import { createBuilder, loadConfigFromFile } from "vite";
import type { NativePlatform } from "./hosts.ts";
import type { Linked } from "./link.ts";
import type { WebApp } from "./manifest.ts";
import type { Updates } from "./updates.ts";
import { androidNeeds, androidProject, buildAndroid } from "./android.ts";
import { appStarts, CODE_IDS_SETUP, codeId, registerCode } from "./callers.ts";
import { hermesc, HERMESC_FLAGS } from "./engine.ts";
import { DEV_APP, host, runExplained } from "./hosts.ts";
import { buildIos, iosNeeds, iosProject } from "./ios.ts";
import { hasNativeCode, hasSpecs, link } from "./link.ts";
import { findManifest, webApp } from "./manifest.ts";
import { prerender } from "./prerender.ts";
import { writePrivacyDraft } from "./privacy.ts";
import { devStamp } from "./stamp.ts";
import {
  checkSequence,
  publicKeyOf,
  publishUpdate,
  updatesOf,
  writeBundleManifest,
} from "./updates.ts";

export { hermesc } from "./engine.ts";

export type Shell = {
  root: string;
  name: string;
  product: string;
  id: string;
  version: string;
  build: number;
  icon: string;
  splash: { image: string; background: string };
  origin: string | null;
  stamp: string | null;
  driver: boolean;
  linked: Linked;
  hooks: AppConfig["hooks"];
  web: WebApp | null;
  updates: Updates | null;
};
export type App = Shell & { bundle: string; sequence: number };

const ICON = fileURLToPath(new URL("../assets/icon.png", import.meta.url));
const SPLASH = fileURLToPath(new URL("../assets/splash.png", import.meta.url));
const PLUGIN = "nativium:native";

function slug(name: string): string {
  return name.replace(/^@[^/]+\//, "").replaceAll(/[^a-z0-9]/gi, "");
}

const JAVA_KEYWORDS = new Set(
  "abstract assert boolean break byte case catch char class const continue default do double else enum extends false final finally float for goto if implements import instanceof int interface long native new null package private protected public return short static strictfp super switch synchronized this throw throws transient true try void volatile while".split(
    " ",
  ),
);

export function idSegment(name: string): string {
  const segment = name.toLowerCase();
  if (/^\d/.test(segment)) return `app${segment}`;
  return JAVA_KEYWORDS.has(segment) ? `${segment}app` : segment;
}

function versionParts(version: string): {
  major: number;
  minor: number;
  patch: number;
} {
  const [major = 0, minor = 0, patch = 0] = version
    .split(/[.+-]/, 3)
    .map((part) => Math.trunc(Number(part)) || 0);
  return { major, minor, patch };
}

const HIGHEST_BUILD: Record<NativePlatform, number> = {
  ios: Number.MAX_SAFE_INTEGER,
  android: 2_100_000_000,
};
const SET_NUMBER =
  "or set the build number yourself with `app.buildNumber` or `--build-number`";

export function checkBuildNumber(
  value: unknown,
  source: string,
  platform: NativePlatform,
): number {
  const highest = HIGHEST_BUILD[platform];
  if (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 1 &&
    value <= highest
  )
    return value;
  const given =
    typeof value === "string"
      ? `the string ${JSON.stringify(value)}`
      : value == null
        ? "not a number"
        : JSON.stringify(value);
  throw new Error(
    `${source} is ${given}, but it must be a number: a whole one from 1 to ${highest}${platform === "android" ? ", the highest that Google Play takes" : ""}`,
  );
}

function flagNumber(flag: string, platform: NativePlatform): number {
  if (!/^\d+$/.test(flag))
    throw new Error(
      `--build-number takes only digits, such as 412, and not ${JSON.stringify(flag)}`,
    );
  return checkBuildNumber(Number(flag), "--build-number", platform);
}

function versionNumber(version: string): number {
  const { major, minor, patch } = versionParts(version);
  return Math.max(1, major * 1_000_000 + minor * 1000 + patch);
}

export function buildNumber(version: string, platform: NativePlatform): number {
  const { major, minor, patch } = versionParts(version);
  if (minor > 999 || patch > 999)
    throw new Error(
      `version ${version} in package.json would get another version's build number, which has three digits for the minor version and three for the patch version. Keep both at 999 or below, ${SET_NUMBER}`,
    );
  if (platform === "android" && major > 2099)
    throw new Error(
      `version ${version} in package.json is too high for Google Play, whose build numbers end at ${HIGHEST_BUILD.android}. Keep the major version at 2099 or below, such as 2026.12.25 for a date, ${SET_NUMBER}`,
    );
  return versionNumber(version);
}

export function sharedNumber(version: string, build: number): string | null {
  const plain = version.replace(/[+-].*/, "");
  if (plain === version || build !== versionNumber(version)) return null;
  return `version ${version} has the build number ${build}, which ${plain} also gets with any other suffix or none, and a store takes each number once. To upload more than one of them, set the build number yourself with \`app.buildNumber\` or \`--build-number\``;
}

const FIRST_VERSION = "1.0.0";
const WORKERS = "__nativium/workers.json";
const CHUNKS = "__nativium/chunks";
const MAIN = "main.js";

function compileFile(
  source: string,
  flags: Array<string>,
): { compiled: string; composed: string } | null {
  const output = source.replace(/\.m?js$/, ".hbc");
  runExplained(
    hermesc(),
    [
      ...HERMESC_FLAGS,
      "-output-source-map",
      ...flags,
      `-out=${output}`,
      source,
    ],
    path.dirname(source),
    (errors) =>
      errors.includes("Error encoding bytecode")
        ? [
            `${path.basename(source)} has a function that is too large to compile, most likely one with more than 65,536 variables that its inner functions use. All the code that the app doesn't load with \`import()\` is in one function, so load part of it with \`import()\``,
          ]
        : [],
  );
  if (!existsSync(`${source}.map`)) return null;
  const jsMap = readFileSync(`${source}.map`, "utf8");
  const compiled = readFileSync(`${output}.map`, "utf8");
  const composed = remapping(compiled, (file, { depth }) =>
    depth === 1 && path.basename(file) === path.basename(source) ? jsMap : null,
  ).toString();
  writeFileSync(`${output}.map`, composed);
  return { compiled, composed };
}

function prepend(script: string, code: string): void {
  writeFileSync(
    script,
    `"use strict";${code}\n${readFileSync(script, "utf8")}`,
  );
  const map = `${script}.map`;
  if (!existsSync(map)) return;
  const json = JSON.parse(readFileSync(map, "utf8")) as { mappings: string };
  writeFileSync(
    map,
    JSON.stringify({ ...json, mappings: `;${json.mappings}` }),
  );
}

function compileScripts(bundle: string): void {
  const chunks = path.join(bundle, CHUNKS);
  const scripts = [
    MAIN,
    ...(existsSync(chunks)
      ? readdirSync(chunks)
          .filter((file) => file.endsWith(".js"))
          .map((file) => `${CHUNKS}/${file}`)
      : []),
  ];
  const hasFrames = existsSync(path.join(bundle, REALM_PATH));
  const manifest = path.join(bundle, APP_FILES);
  const appFiles = new Set(
    existsSync(manifest)
      ? (JSON.parse(readFileSync(manifest, "utf8")) as Array<string>)
      : [],
  );
  if (hasFrames && appFiles.size === 0)
    throw new Error(
      `${manifest} is missing or empty, so the build can't tell the app's code from Nativium's. The \`nativium()\` plugin writes it; check that no other plugin removes or replaces it`,
    );
  rmSync(manifest, { force: true });
  const callers: CallerTable = {};
  for (const script of scripts) {
    const file = path.join(bundle, script);
    const id = codeId(readFileSync(file, "utf8"));
    if (hasFrames)
      prepend(
        file,
        `${script === MAIN ? CODE_IDS_SETUP : ""}${registerCode(script, id)}`,
      );
    const maps = compileFile(file, []);
    if (hasFrames && maps != null)
      callers[script] = [
        id,
        appStarts(maps.compiled, maps.composed, path.dirname(file), appFiles),
      ];
  }
  if (hasFrames)
    writeFileSync(
      path.join(bundle, CALLERS_PATH),
      `"use strict";globalThis.__nativium.callers = ${JSON.stringify(callers)};\n`,
    );
}

export function compile(bundle: string): void {
  compileScripts(bundle);
  const intl = path.join(bundle, "intl.js");
  if (existsSync(intl)) compileFile(intl, []);
  const manifest = path.join(bundle, WORKERS);
  const workers = existsSync(manifest)
    ? (JSON.parse(readFileSync(manifest, "utf8")) as Array<string>)
    : [];
  rmSync(manifest, { force: true });
  for (const worker of workers) {
    const source = path.join(bundle, worker);
    if (!existsSync(source)) continue;
    compileFile(source, ["-emit-async-break-check"]);
    rmSync(source);
  }
  const internal = path.join(bundle, path.dirname(WORKERS));
  if (!existsSync(internal)) return;
  for (const file of readdirSync(internal))
    if (file.endsWith(".js"))
      compileFile(path.join(internal, file), ["-emit-async-break-check"]);
}

async function pluginApi(plugins: PluginOption): Promise<NativeApi | null> {
  const resolved = await plugins;
  if (Array.isArray(resolved)) {
    for (const plugin of resolved) {
      const api = await pluginApi(plugin);
      if (api != null) return api;
    }
    return null;
  }
  if (resolved == null || resolved === false || resolved.name !== PLUGIN)
    return null;
  return (Reflect.get(resolved, "api") as NativeApi | undefined) ?? null;
}

export async function loadConfig(root: string): Promise<AppConfig> {
  const loaded = await loadConfigFromFile(
    { command: "serve", mode: "development" },
    undefined,
    root,
    "silent",
  );
  const api = await pluginApi(loaded?.config.plugins ?? []);
  return api?.config ?? {};
}

export function devAppId(
  root: string,
  platform: NativePlatform,
  isNative = hasSpecs(root),
): string {
  const manifest = JSON.parse(
    readFileSync(path.join(root, "package.json"), "utf8"),
  ) as { name?: string };
  const own = slug(manifest.name ?? path.basename(root)).toLowerCase();
  return own !== "" && isNative ? `${DEV_APP}.${idSegment(own)}` : DEV_APP;
}

export async function devShell(
  root: string,
  platform: NativePlatform,
  appConfig?: AppConfig,
): Promise<Shell> {
  const config = appConfig ?? (await loadConfig(root));
  const linked = link(root, { config });
  return {
    root,
    name: "Nativium",
    product: "DevApp",
    id: devAppId(root, platform, hasNativeCode(linked)),
    version: "1.0",
    build: 1,
    icon: ICON,
    splash: { image: SPLASH, background: "#ffffff" },
    origin: null,
    stamp: devStamp(platform, linked, root),
    driver: false,
    linked,
    hooks: config.hooks,
    web: null,
    updates: null,
  };
}

async function buildVite(
  root: string,
  outDir: string | undefined,
  mode = "production",
): Promise<Build> {
  const builder = await createBuilder({
    root,
    mode,
    ...(outDir != null && {
      plugins: [
        {
          name: "nativium:out-dir",
          enforce: "post",
          config: (config) => {
            const web = config.environments?.client?.build?.outDir;
            return {
              environments: {
                ...(config.build?.outDir == null &&
                  (web == null || web === WEB_OUT_DIR) && {
                    client: { build: { outDir: path.join(outDir, "web") } },
                  }),
                native: { build: { outDir: path.join(outDir, "native") } },
              },
            };
          },
        },
      ],
    }),
  });
  const api = nativeApi(builder.config.plugins);
  const native = builder.environments.native;
  if (api == null || native == null)
    throw new Error("the Vite config has no Nativium plugin; add `nativium()`");
  await builder.buildApp();
  return {
    root,
    outDir: path.resolve(root, native.config.build.outDir),
    hooks: api.config.hooks,
  };
}

function removeUnlinked(bundle: string, linked: Array<string>): void {
  for (const [name, families] of Object.entries(PART_FAMILIES))
    if (families.every((family) => !linked.includes(family)))
      rmSync(path.join(bundle, PARTS_PATH, `${name}.js`), { force: true });
  if (!linked.includes("frames"))
    for (const file of [REALM_PATH, `${REALM_PATH}.map`])
      rmSync(path.join(bundle, file), { force: true });
}

type BundleOptions = {
  hasDriver?: boolean;
  hasBytecode?: boolean;
  outDir?: string;
  origin?: string;
  platform?: NativePlatform;
  mode?: string | undefined;
  buildNumber?: number | undefined;
  sequence?: number | undefined;
};

export async function bundleApp(
  root: string,
  options: BundleOptions = {},
): Promise<App> {
  const nodeEnv = env.NODE_ENV;
  try {
    return await bundle(root, options);
  } finally {
    if (nodeEnv == null) delete env.NODE_ENV;
    else env.NODE_ENV = nodeEnv;
  }
}

function appManifest(root: string): { name?: string; version?: string } {
  return JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as {
    name?: string;
    version?: string;
  };
}

async function bundle(
  root: string,
  {
    hasDriver = false,
    hasBytecode = true,
    outDir,
    origin: originOverride,
    platform,
    mode,
    buildNumber: chosen,
    sequence = Math.floor(Date.now() / 1000),
  }: BundleOptions,
): Promise<App> {
  Reflect.set(globalThis, RELEASE_DRIVER, hasDriver);
  Reflect.set(globalThis, RELEASE_PLATFORM, platform);
  const integrations = await findIntegrations(path.resolve(root));
  const runner = integrations.find((item) => item.runner != null)?.runner;
  const start = integrations.find((item) => item.prerender != null)?.prerender;
  const built =
    runner == null
      ? await buildVite(root, outDir, mode)
      : await runner.build(root, { outDir, mode });
  const bundle = built.outDir;
  const {
    app: options,
    config,
    capabilities,
  } = JSON.parse(
    readFileSync(path.join(bundle, BUILD_MANIFEST), "utf8"),
  ) as BuildManifest;
  const manifest = appManifest(root);
  const version = manifest.version ?? FIRST_VERSION;
  const build =
    chosen ??
    (platform == null
      ? 1
      : options.buildNumber === undefined
        ? buildNumber(version, platform)
        : checkBuildNumber(options.buildNumber, "app.buildNumber", platform));
  const origin = (
    originOverride ??
    options.origin ??
    "https://localhost"
  ).replace(/\/+$/, "");
  if (!URL.canParse(origin))
    throw new Error(
      `the app's origin is ${JSON.stringify(origin)}, which isn't a URL. Set app.origin to its address, such as "https://example.com"`,
    );
  const manifestFile = findManifest(root);
  const web = manifestFile == null ? null : webApp(manifestFile, origin);
  const linked = link(root, {
    config,
    capabilities,
    extra:
      web == null
        ? []
        : [
            {
              origin: path.relative(root, web.file),
              directory: root,
              config: web.native,
            },
          ],
  });
  const main = path.join(bundle, MAIN);
  prepend(
    main,
    `globalThis[Symbol.for("nativium.families")] = ${JSON.stringify(linked.families)};`,
  );
  if (start != null)
    prepend(
      main,
      `globalThis.${ROUTES} = ${JSON.stringify(await prerender(built, start, origin))};`,
    );
  appendFileSync(main, '\n;globalThis[Symbol.for("nativium.started")]?.();\n');
  removeUnlinked(bundle, linked.families);
  if (hasBytecode) compile(bundle);
  const name =
    options.name ?? web?.label ?? manifest.name ?? path.basename(root);
  const product = slug(name) === "" ? "App" : slug(name);
  const icon =
    options.icon == null
      ? (web?.icon ?? ICON)
      : path.resolve(root, options.icon);
  const id = options.id ?? `com.example.${idSegment(product)}`;
  const updates = updatesOf(options.updates);
  return {
    root,
    name,
    product,
    id,
    origin,
    version,
    build,
    bundle,
    icon,
    splash: {
      image:
        options.splash?.image == null
          ? icon === ICON
            ? SPLASH
            : icon
          : path.resolve(root, options.splash.image),
      background: options.splash?.background ?? web?.background ?? "#ffffff",
    },
    stamp: null,
    driver: hasDriver,
    linked,
    hooks: built.hooks,
    web,
    updates,
    sequence,
  };
}

function flagSequence(text: string): number {
  const sequence = Number(text);
  if (!/^\d+$/.test(text) || sequence < 1 || !Number.isSafeInteger(sequence))
    throw new Error("--sequence takes a whole number from 1 to 2^53 - 1");
  return sequence;
}

export function describeBundle(app: App, platform: NativePlatform): void {
  const project = path.join(app.root, ".nativium", platform);
  const settings =
    platform === "ios"
      ? iosNeeds(app, iosProject(app, host("ios"), project))
      : androidNeeds(app, androidProject(app));
  writeBundleManifest(app, platform, app.bundle, settings);
}

export async function update(
  root: string,
  privateKey: string,
  {
    platform,
    sequence: chosen,
    ...options
  }: Pick<BundleOptions, "hasBytecode" | "mode" | "outDir"> & {
    platform: string | undefined;
    sequence: string | undefined;
  },
): Promise<string> {
  if (platform != null && platform !== "ios" && platform !== "android")
    throw new Error("usage: nativium update [ios|android] --key <file>");
  const platforms: Array<NativePlatform> =
    platform == null ? ["ios", "android"] : [platform];
  const out = path.join(options.outDir ?? path.join(root, "dist"), "update");
  rmSync(out, { recursive: true, force: true });
  const sequence =
    chosen == null ? Math.floor(Date.now() / 1000) : flagSequence(chosen);
  try {
    for (const target of platforms) {
      const app = await bundleApp(root, {
        ...options,
        platform: target,
        buildNumber: 1,
        sequence,
      });
      if (app.updates != null)
        await checkSequence(
          app.updates,
          { app: app.id, platform: target, sequence },
          {
            isSet: chosen != null,
            signer: app.updates.publicKeys.indexOf(publicKeyOf(privateKey)),
          },
        );
      describeBundle(app, target);
      publishUpdate(app.bundle, app.updates, privateKey, out);
    }
  } catch (error) {
    rmSync(out, { recursive: true, force: true });
    throw error;
  }
  return out;
}

export async function build(
  platform: string | undefined,
  options: {
    simulator: boolean;
    team: string | undefined;
    debugKey: boolean;
    driver: boolean;
    mode: string | undefined;
    buildNumber: string | undefined;
    sequence: string | undefined;
  },
): Promise<Array<string>> {
  if (platform !== "ios" && platform !== "android")
    throw new Error("usage: nativium build <ios|android>");
  const root = process.cwd();
  if (platform === "android")
    rmSync(path.join(root, "dist", "android"), {
      recursive: true,
      force: true,
    });
  const sequence =
    options.sequence == null ? undefined : flagSequence(options.sequence);
  const app = await bundleApp(root, {
    hasDriver: options.driver,
    platform,
    mode: options.mode,
    buildNumber:
      options.buildNumber == null
        ? undefined
        : flagNumber(options.buildNumber, platform),
    sequence,
  });
  if (app.updates != null)
    await checkSequence(
      app.updates,
      { app: app.id, platform, sequence: app.sequence },
      { isSet: sequence != null, signer: null },
    );
  const outputs =
    platform === "ios"
      ? await buildIos(app, options)
      : buildAndroid(app, options);
  const warning = sharedNumber(app.version, app.build);
  if (warning != null) console.warn(warning);
  return [...outputs, writePrivacyDraft(app, platform)];
}
