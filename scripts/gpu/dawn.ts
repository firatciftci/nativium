import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import type { License } from "#core/native/output";
import { NOTICES, writeNotices } from "#scripts/gn-licenses";

export const DAWN_REVISION = "012d339b80be5c3eed5222a915f866ab0c15958f";
const DAWN_RELEASE = "v20261210.185708";

const ARCHIVES: Record<string, { stem: string; sha256: string }> = {
  apple: {
    stem: `dawn-apple-${DAWN_REVISION}.xcframework`,
    sha256: "0058f4ac23302c8a85bf8beb76a2153375d3b53eb5c8620bb0528487569f6498",
  },
  android: {
    stem: `dawn-android-${DAWN_REVISION}`,
    sha256: "cb0a31c9ee2464a55c08d0d0d0037d0a3ef38e533f4bc585501e970044ae7d87",
  },
};

const PREBUILT: Record<string, { archive: string; slice: string }> = {
  "ios-arm64": { archive: "apple", slice: "ios-arm64" },
  "iossim-arm64": { archive: "apple", slice: "ios-arm64_x86_64-simulator" },
  "android-arm64-v8a": { archive: "android", slice: "arm64-v8a" },
  "android-x86_64": { archive: "android", slice: "x86_64" },
};

export function dawnCache(): string {
  return path.join(os.homedir(), ".cache", "nativium", "gpu-dawn");
}

export function iosDawn(units: ReadonlyArray<string>): Array<string> {
  return units.includes("NativiumGPU") ? ["ios-arm64", "iossim-arm64"] : [];
}

function isCached(name: string): boolean {
  const directory = path.join(dawnCache(), name);
  const revision = path.join(directory, "REVISION");
  return (
    existsSync(path.join(directory, "libwebgpu_dawn.a")) &&
    existsSync(revision) &&
    readFileSync(revision, "utf8").trim() === DAWN_REVISION
  );
}

async function download(archive: string): Promise<Uint8Array> {
  const { stem, sha256 } = ARCHIVES[archive]!;
  const url = `https://github.com/google/dawn/releases/download/${DAWN_RELEASE}/${stem}.tar.gz`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== sha256)
    throw new Error(`${url}: SHA-256 ${digest}, expected ${sha256}`);
  return bytes;
}

export async function fetchDawn(names: ReadonlyArray<string>): Promise<void> {
  const missing = names.filter((name) => !isCached(name));
  for (const name of missing)
    if (PREBUILT[name] == null)
      throw new Error(`no Dawn prebuilt named ${name}`);
  const archives = new Set(missing.map((name) => PREBUILT[name]!.archive));
  for (const archive of archives) {
    const bytes = await download(archive);
    mkdirSync(dawnCache(), { recursive: true });
    const scratch = mkdtempSync(path.join(dawnCache(), `${archive}-`));
    const file = path.join(scratch, "archive.tar.gz");
    writeFileSync(file, bytes);
    execFileSync("tar", ["-xzf", path.basename(file)], { cwd: scratch });
    for (const name of missing) {
      const { archive: owner, slice } = PREBUILT[name]!;
      if (owner !== archive) continue;
      const destination = path.join(dawnCache(), name);
      rmSync(destination, { recursive: true, force: true });
      mkdirSync(destination, { recursive: true });
      cpSync(
        path.join(scratch, ARCHIVES[archive]!.stem, slice, "libwebgpu_dawn.a"),
        path.join(destination, "libwebgpu_dawn.a"),
      );
      writeFileSync(path.join(destination, "REVISION"), `${DAWN_REVISION}\n`);
    }
    rmSync(scratch, { recursive: true, force: true });
  }
}

type Linked = {
  name: string;
  directory: string;
  identifier: string;
  files: Array<string>;
  isInDawn?: boolean;
};

const ABSEIL: Linked = {
  name: "abseil-cpp",
  directory: "third_party/abseil-cpp",
  identifier: "Apache-2.0",
  files: ["LICENSE"],
};
const LINKED: Record<"ios" | "android", Array<Linked>> = {
  ios: [ABSEIL],
  android: [
    ABSEIL,
    {
      name: "spirv-headers",
      directory: "third_party/spirv-headers/src",
      identifier: "MIT",
      files: ["LICENSE"],
    },
    {
      name: "spirv-tools",
      directory: "third_party/spirv-tools/src",
      identifier: "Apache-2.0",
      files: ["LICENSE"],
    },
    {
      name: "vulkan-headers",
      directory: "third_party/vulkan-headers/src",
      identifier: "Apache-2.0 OR MIT",
      files: ["LICENSE.md", "LICENSES/MIT.txt"],
    },
    {
      name: "vulkan-utility-libraries",
      directory: "third_party/vulkan-utility-libraries/src",
      identifier: "Apache-2.0",
      files: ["LICENSES/Apache-2.0.txt"],
    },
    {
      name: "egl-registry",
      directory: "third_party/EGL-Registry/src",
      identifier: "Apache-2.0 AND MIT",
      files: ["third_party/EGL-Registry/LICENSE"],
      isInDawn: true,
    },
    {
      name: "opengl-registry",
      directory: "third_party/OpenGL-Registry/src",
      identifier: "MIT AND Apache-2.0",
      files: ["third_party/OpenGL-Registry/LICENSE"],
      isInDawn: true,
    },
  ],
};

async function source(
  repository: string,
  revision: string,
  file: string,
): Promise<string> {
  const url = `${repository}/+/${revision}/${file}?format=TEXT`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return Buffer.from(await response.text(), "base64").toString("utf8");
}

async function sourceText(
  repository: string,
  revision: string,
  files: Array<string>,
): Promise<string> {
  const texts = await Promise.all(
    files.map(async (file) => source(repository, revision, file)),
  );
  return texts.map((text) => text.trim()).join("\n\n");
}

async function writeDawnNotices(): Promise<void> {
  const repository = "https://dawn.googlesource.com/dawn";
  const pins = await source(repository, DAWN_REVISION, "DEPS");
  const dawn: License = {
    name: "dawn",
    version: DAWN_REVISION,
    identifier: "BSD-3-Clause AND Apache-2.0",
    text: await sourceText(repository, DAWN_REVISION, ["LICENSE"]),
  };
  for (const platform of ["ios", "android"] as const) {
    const notices = [dawn];
    const linked = LINKED[platform];
    for (const { name, directory, identifier, files, isInDawn } of linked) {
      const pin = new RegExp(
        String.raw`'${directory}': \{\s*'url': '\{chromium_git\}([^@']+)@([\da-f]{40})'`,
      ).exec(pins);
      const [, route, version] = pin ?? [];
      if (route == null || version == null)
        throw new Error(`Dawn's DEPS has no ${directory}`);
      const origin = `https://chromium.googlesource.com${route}`;
      const text = await (isInDawn === true
        ? sourceText(repository, DAWN_REVISION, files)
        : sourceText(origin, version, files));
      notices.push({ name, version, identifier, text });
    }
    writeNotices("dawn", platform, notices);
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.includes(NOTICES)) await writeDawnNotices();
  await fetchDawn(args.filter((arg) => arg !== NOTICES));
}
