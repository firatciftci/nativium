import type { Shell } from "nativium/internal/build";
import type { Host, NativePlatform } from "nativium/internal/hosts";
import { execFileSync } from "node:child_process";
import {
  constants,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { lockDirectory } from "#cli/hosts";
import { TEMPLATES } from "#create/create";
import { cdpKey, hermesKey } from "./hermes.ts";
import { root } from "./pack-sources.ts";
import { addModules, pinnedPnpm, pnpm, run } from "./packed-app.ts";
import { digest, treeHash } from "./test-store.ts";
import { tryPackages } from "./try-packages.ts";

const PLATFORMS = ["web", "ios", "android"] as const;
const PACK = "pack";
const MODULES = "modules";
const KEPT = 2;
const home = path.join(homedir(), ".cache", "nativium");
const cache = path.join(home, "packages");

function stamps(folder: string): string {
  if (!existsSync(folder)) return `${folder} absent\n`;
  let text = "";
  const entries = readdirSync(folder, { withFileTypes: true });
  for (const entry of entries) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "src" && entry.name !== "build") text += stamps(file);
    } else {
      const { size, mtimeMs } = lstatSync(file);
      text += `${file} ${size} ${mtimeMs}\n`;
    }
  }
  return text;
}

function libraries(): string {
  return [
    ...["gpu", "gpu-dawn", "webrtc", "codecs", "decoders"].map((name) =>
      stamps(path.join(home, name)),
    ),
    ...[hermesKey(), cdpKey()].map((key) =>
      stamps(path.join(home, "hermes", key)),
    ),
    execFileSync("xcodebuild", ["-version"], { encoding: "utf8" }),
  ].join("");
}

function packages(copy?: string): string {
  const keyed = (): string =>
    path.join(cache, digest(`${treeHash(root, ["."])}\n${libraries()}`));
  mkdirSync(cache, { recursive: true });
  const release = lockDirectory(cache);
  try {
    let directory = keyed();
    for (let attempt = 0; !existsSync(directory); attempt++) {
      if (attempt === 2)
        throw new Error(
          "the checkout or a native library changed during both tries at packing; run it again once nothing writes to them",
        );
      const packing = path.join(cache, "packing");
      rmSync(packing, { recursive: true, force: true });
      run(process.execPath, ["scripts/pack.ts", packing, "--for=mac"]);
      const now = keyed();
      if (now === directory) renameSync(packing, directory);
      directory = now;
    }
    const older = readdirSync(cache, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^[\da-f]+$/.test(entry.name))
      .map((entry) => path.join(cache, entry.name))
      .toSorted((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
      .filter((entry) => entry !== directory)
      .slice(KEPT - 1);
    for (const entry of older) rmSync(entry, { recursive: true, force: true });
    if (copy == null) return directory;
    cpSync(directory, copy, {
      recursive: true,
      mode: constants.COPYFILE_FICLONE,
    });
    return copy;
  } finally {
    release();
  }
}

async function installed<T>(project: string, file: string): Promise<T> {
  return import(
    pathToFileURL(
      path.join(project, "node_modules", "nativium", "src", `${file}.js`),
    ).href
  ) as Promise<T>;
}

async function checkPrebuilt(
  project: string,
  platform: NativePlatform,
): Promise<void> {
  const { host } = await installed<{
    host: (platform: NativePlatform) => Host;
  }>(project, "hosts");
  const { checkout, directory } = host(platform);
  if (checkout != null)
    throw new Error(
      `the ${platform} host is ${directory} in the checkout ${checkout}, not the packed one`,
    );
}

function checkOutputs(folder: string, extensions: Array<string>): void {
  const entries = existsSync(folder) ? readdirSync(folder) : [];
  for (const extension of extensions)
    if (entries.every((entry) => !entry.endsWith(extension)))
      throw new Error(
        `${folder} has no ${extension}: ${entries.join(", ") || "it's empty"}`,
      );
}

function checkNoLibraries(folder: string): void {
  const left = readdirSync(folder, {
    recursive: true,
    encoding: "utf8",
  }).filter((file) =>
    /(?:^|\/)NativiumImports|\.(?:a|swiftmodule|xcframework)$/.test(file),
  );
  if (left.length > 0)
    throw new Error(
      `${folder} holds libraries that the app already links: ${left.join(", ")}`,
    );
}

function checkNeedsKey(project: string): void {
  let refusal = "";
  try {
    pnpm(project, ["build:android"]);
  } catch (error) {
    refusal = String(error);
  }
  if (!refusal.includes("To try the release app without one"))
    throw new Error(
      `a release build without a key wasn't refused for its key: ${refusal || "it passed"}`,
    );
}

async function buildDevApp(
  project: string,
  platform: NativePlatform,
): Promise<void> {
  process.chdir(project);
  const { devShell } = await installed<{
    devShell: (root: string, platform: NativePlatform) => Promise<Shell>;
  }>(project, "build");
  const shell = await devShell(project, platform);
  if (platform === "ios") {
    const { buildIosDevApp } = await installed<{
      buildIosDevApp: (shell: Shell) => Promise<string>;
    }>(project, "ios");
    checkOutputs(path.dirname(await buildIosDevApp(shell)), [".app"]);
  } else {
    const { buildAndroidDevApp } = await installed<{
      buildAndroidDevApp: (
        shell: Shell,
        abis: Array<string>,
      ) => Promise<string>;
    }>(project, "android");
    checkOutputs(path.dirname(await buildAndroidDevApp(shell, ["arm64-v8a"])), [
      ".apk",
    ]);
  }
}

async function build(
  name: string,
  platform: (typeof PLATFORMS)[number],
): Promise<void> {
  pinnedPnpm();
  const directory = realpathSync(
    mkdtempSync(path.join(tmpdir(), "sn-starter-")),
  );
  const project = path.join(directory, "app");
  const hasModules = name === MODULES;
  try {
    tryPackages(
      packages(path.join(directory, "packages")),
      project,
      hasModules ? ["--ui", "--tailwind"] : ["--template", name],
    );
    if (hasModules) addModules(directory, project);
    pnpm(project, ["install", "--prefer-offline"]);
    if (platform === "web") {
      pnpm(project, ["check"]);
      pnpm(project, ["build"]);
      return;
    }
    await checkPrebuilt(project, platform);
    if (platform === "ios") {
      pnpm(project, ["build:ios"]);
      const outputs = path.join(project, "dist", "ios", "device");
      checkOutputs(outputs, [".app"]);
      checkNoLibraries(outputs);
    } else {
      if (hasModules) checkNeedsKey(project);
      pnpm(project, ["build:android", "--debug-key"]);
      checkOutputs(path.join(project, "dist", "android"), [".apk", ".aab"]);
    }
    if (hasModules) await buildDevApp(project, platform);
  } finally {
    process.chdir(root);
    rmSync(directory, { recursive: true, force: true });
  }
}

const parts = [
  PACK,
  ...[...TEMPLATES, MODULES].flatMap((name) =>
    PLATFORMS.map((platform) => `${name}-${platform}`),
  ),
];
const [part] = process.argv.slice(2);
if (part === "--list") process.stdout.write(`${parts.join("\n")}\n`);
else if (part === PACK) process.stdout.write(`${packages()}\n`);
else if (part != null && parts.includes(part)) {
  const at = part.lastIndexOf("-");
  const platform = PLATFORMS.find((item) => item === part.slice(at + 1));
  if (platform == null) throw new Error(`${part} names no platform`);
  await build(part.slice(0, at), platform);
  process.stdout.write(`ok ${part}\n`);
} else throw new Error(`usage: pnpm run starters <--list|${parts.join("|")}>`);
