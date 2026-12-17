import type { AppConfig } from "@nativium/core/internal/specs";
import type {
  Build,
  Capabilities,
  NativeApi,
} from "@nativium/vite/integration";
import type { PluginOption } from "vite";
import remapping from "@jridgewell/remapping";
import {
  PART_FAMILIES,
  PARTS_PATH,
  ROUTES,
} from "@nativium/core/internal/build";
import { RELEASE_DRIVER } from "@nativium/core/internal/dev";
import { CAPABILITIES_FILE, nativeApi } from "@nativium/vite/integration";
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
import process from "node:process";
import { fileURLToPath } from "node:url";
import { createBuilder, loadConfigFromFile } from "vite";
import type { NativePlatform } from "./hosts.ts";
import type { Linked } from "./link.ts";
import type { WebApp } from "./manifest.ts";
import type { Updates } from "./updates.ts";
import { buildAndroid } from "./android.ts";
import { DEV_APP, host, installHermes, run } from "./hosts.ts";
import { buildIos } from "./ios.ts";
import { hasNativeCode, link } from "./link.ts";
import { findManifest, webApp } from "./manifest.ts";
import { prerender } from "./prerender.ts";
import { devStamp } from "./stamp.ts";
import {
  publishUpdate,
  runtimeVersion,
  writeBundleManifest,
} from "./updates.ts";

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
export type App = Shell & { bundle: string };

const ICON = fileURLToPath(new URL("../assets/icon.png", import.meta.url));
const SPLASH = fileURLToPath(new URL("../assets/splash.png", import.meta.url));
const PLUGIN = "nativium:native";
const HERMESC: Partial<Record<string, string>> = {
  "darwin-arm64": "osx-bin/hermesc",
  "darwin-x64": "osx-bin/hermesc",
  "linux-x64": "linux64-bin/hermesc",
  "win32-x64": "win64-bin/hermesc.exe",
  "win32-arm64": "win-arm64-bin/hermesc.exe",
};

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

function buildNumber(version: string): number {
  const [major = 0, minor = 0, patch = 0] = version
    .split(/[.+-]/, 3)
    .map((part) => Math.trunc(Number(part)) || 0);
  return Math.max(1, major * 1_000_000 + minor * 1000 + patch);
}

const hermesCheckouts = new Set<string>();

export function hermesc(): string {
  const platform = `${process.platform}-${process.arch}`;
  const bin = HERMESC[platform];
  if (bin == null) throw new Error(`hermesc has no build for ${platform}`);
  const { checkout } = host("android");
  if (checkout != null && !hermesCheckouts.has(checkout)) {
    installHermes(checkout);
    hermesCheckouts.add(checkout);
  }
  const own = fileURLToPath(new URL(`../hermesc/${bin}`, import.meta.url));
  if (!existsSync(own))
    throw new Error(
      `hermesc for ${platform} isn't installed at ${own}; a Mac's pnpm hermes builds it`,
    );
  return own;
}

const WORKERS = "__nativium/workers.json";
const CHUNKS = "__nativium/chunks";

function compileFile(source: string, flags: Array<string>): void {
  const output = source.replace(/\.m?js$/, ".hbc");
  run(
    hermesc(),
    [
      "-O",
      "-fno-inline",
      "-w",
      "-Xes6-block-scoping",
      "-Xenable-tdz",
      "-Xasync-generators",
      "-emit-binary",
      "-output-source-map",
      ...flags,
      `-out=${output}`,
      source,
    ],
    path.dirname(source),
  );
  if (!existsSync(`${source}.map`)) return;
  const jsMap = readFileSync(`${source}.map`, "utf8");
  const composed = remapping(
    readFileSync(`${output}.map`, "utf8"),
    (file, { depth }) =>
      depth === 1 && path.basename(file) === path.basename(source)
        ? jsMap
        : null,
  );
  writeFileSync(`${output}.map`, composed.toString());
}

function prepend(bundle: string, code: string): void {
  const main = path.join(bundle, "main.js");
  writeFileSync(main, `"use strict";${code}\n${readFileSync(main, "utf8")}`);
  const map = `${main}.map`;
  if (!existsSync(map)) return;
  const json = JSON.parse(readFileSync(map, "utf8")) as { mappings: string };
  writeFileSync(
    map,
    JSON.stringify({ ...json, mappings: `;${json.mappings}` }),
  );
}

export function compile(bundle: string): void {
  compileFile(path.join(bundle, "main.js"), []);
  const chunks = path.join(bundle, CHUNKS);
  if (existsSync(chunks))
    for (const file of readdirSync(chunks))
      if (file.endsWith(".js")) compileFile(path.join(chunks, file), []);
  const intl = path.join(bundle, "intl.js");
  if (existsSync(intl)) compileFile(intl, []);
  const manifest = path.join(bundle, WORKERS);
  const workers = existsSync(manifest)
    ? (JSON.parse(readFileSync(manifest, "utf8")) as Array<string>)
    : [];
  rmSync(manifest, { force: true });
  for (const worker of workers) {
    const source = path.join(bundle, worker);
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
  linked: Linked = link(root),
): string {
  const manifest = JSON.parse(
    readFileSync(path.join(root, "package.json"), "utf8"),
  ) as { name?: string };
  const own = slug(manifest.name ?? path.basename(root)).toLowerCase();
  return own !== "" && hasNativeCode(linked)
    ? `${DEV_APP}.${idSegment(own)}`
    : DEV_APP;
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
    id: devAppId(root, platform, linked),
    version: "1.0",
    build: 1,
    icon: ICON,
    splash: { image: SPLASH, background: "#ffffff" },
    origin: null,
    stamp: devStamp(platform, linked),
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
): Promise<Build> {
  const builder = await createBuilder({
    root,
    mode: "production",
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
  return { root, outDir: path.resolve(root, native.config.build.outDir), api };
}

export async function bundleApp(
  root: string,
  {
    hasDriver = false,
    hasBytecode = true,
    outDir,
    origin: originOverride,
  }: {
    hasDriver?: boolean;
    hasBytecode?: boolean;
    outDir?: string;
    origin?: string;
  } = {},
): Promise<App> {
  Reflect.set(globalThis, RELEASE_DRIVER, hasDriver);
  const integrations = await findIntegrations(path.resolve(root));
  const runner = integrations.find((item) => item.runner != null)?.runner;
  const start = integrations.find((item) => item.prerender != null)?.prerender;
  const built =
    runner == null
      ? await buildVite(root, outDir)
      : await runner.build(root, { outDir });
  const { api, outDir: bundle } = built;
  const options = api.app;
  const capabilities = JSON.parse(
    readFileSync(path.join(built.root, CAPABILITIES_FILE), "utf8"),
  ) as Capabilities;
  const origin = (
    originOverride ??
    options.origin ??
    "https://localhost"
  ).replace(/\/+$/, "");
  const manifestFile = findManifest(root);
  const web = manifestFile == null ? null : webApp(manifestFile, origin);
  const linked = link(root, {
    config: api.config,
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
  prepend(
    bundle,
    `globalThis[Symbol.for("nativium.families")] = ${JSON.stringify(linked.families)};`,
  );
  if (start != null)
    prepend(
      bundle,
      `globalThis.${ROUTES} = ${JSON.stringify(await prerender(built, start))};`,
    );
  appendFileSync(
    path.join(bundle, "main.js"),
    '\n;globalThis[Symbol.for("nativium.started")]?.();\n',
  );
  for (const [name, family] of Object.entries(PART_FAMILIES))
    if (!linked.families.includes(family))
      rmSync(path.join(bundle, PARTS_PATH, `${name}.js`), { force: true });
  if (hasBytecode) compile(bundle);
  writeBundleManifest(bundle, runtimeVersion(linked));
  const manifest = JSON.parse(
    readFileSync(path.join(root, "package.json"), "utf8"),
  ) as { name?: string; version?: string };
  const name =
    options.name ?? web?.label ?? manifest.name ?? path.basename(root);
  const product = slug(name) === "" ? "App" : slug(name);
  const version = manifest.version ?? "1.0.0";
  const icon =
    options.icon == null
      ? (web?.icon ?? ICON)
      : path.resolve(root, options.icon);
  return {
    root,
    name,
    product,
    id: options.id ?? `com.example.${idSegment(product)}`,
    origin,
    version,
    build: buildNumber(version),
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
    hooks: api.config.hooks,
    web,
    updates: options.updates ?? null,
  };
}

export async function update(
  privateKey: string,
  hasDriver: boolean,
): Promise<string> {
  const root = process.cwd();
  const app = await bundleApp(root, { hasDriver });
  const out = path.join(root, "dist", "update");
  publishUpdate(app.bundle, app.updates, privateKey, out);
  return out;
}

export async function build(
  platform: string | undefined,
  options: { simulator: boolean; team: string | undefined; driver: boolean },
): Promise<Array<string>> {
  if (platform !== "ios" && platform !== "android")
    throw new Error("usage: nativium build <ios|android>");
  const app = await bundleApp(process.cwd(), { hasDriver: options.driver });
  return platform === "ios" ? buildIos(app, options) : buildAndroid(app);
}
