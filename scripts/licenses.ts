import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import process from "node:process";
import type { License } from "#core/native/output";
import { licenseIdentifier } from "#cli/hosts";
import { CODECS, codecsDir } from "./build-codecs.ts";
import { ANGLE_REVISION } from "./gpu/build-angle.ts";
import { DAWN_REVISION } from "./gpu/dawn.ts";
import { WEBRTC_REVISION } from "./webrtc/build.ts";

type Platform = "ios" | "android";
type Package = {
  id: string;
  name: string;
  version: string;
  license: string | null;
  license_file: string | null;
  authors: Array<string>;
  manifest_path: string;
  source: string | null;
};
type Metadata = {
  packages: Array<Package>;
  resolve: {
    nodes: Array<{
      id: string;
      deps: Array<{ pkg: string; dep_kinds: Array<{ kind: string | null }> }>;
    }>;
  };
};

const root = path.resolve(import.meta.dirname, "..");
const texts = path.join(import.meta.dirname, "licenses");
const TARGETS: Record<Platform, string> = {
  ios: "aarch64-apple-ios",
  android: "aarch64-linux-android",
};
const UNITS: Record<Platform, Record<string, Array<string>>> = {
  ios: {
    "": ["nativium-core"],
    NativiumAudio: ["nativium-audio"],
    NativiumGL: ["nativium-gl"],
    NativiumGPU: ["nativium-gpu"],
    NativiumRecorder: ["nativium-recorder"],
    NativiumSubtle: ["nativium-crypto"],
    NativiumWasm: ["nativium-wasm"],
    NativiumWebP: ["nativium-webp"],
  },
  android: {
    "": ["nativium-core"],
    audio: ["nativium-audio"],
    gl: ["nativium-gl"],
    gpu: ["nativium-gpu"],
    recorder: ["nativium-recorder"],
    subtle: ["nativium-crypto"],
    wasm: ["nativium-wasm"],
  },
};
const CACHE = path.join(homedir(), ".cache", "nativium");
const LICENSE_FILE = /^(?:licen[cs]e|copying|notice|copyright)/i;
const NAMED = /mit|apache|mpl|bsd|zlib|isc|unicode|unlicense|cc0/i;

function text(name: string): string {
  return readFileSync(path.join(texts, `${name}.txt`), "utf8");
}

function chosen(expression: string): Array<string> {
  return expression
    .replaceAll(/[()]/g, "")
    .split(" AND ")
    .flatMap((part) => {
      const options = part.split(/ OR |\//).map((option) => option.trim());
      const pick = options.includes("MIT") ? "MIT" : (options[0] ?? "");
      return pick.split(" WITH ").map((id) => id.trim());
    });
}

function crateLicense(item: Package): License {
  const directory = path.dirname(item.manifest_path);
  const identifier = item.license ?? "NOASSERTION";
  const ids = chosen(identifier).map((id) =>
    id.split("-", 1)[0]?.toLowerCase().replace("llvm", "apache"),
  );
  const shipped = [
    ...new Set([
      ...readdirSync(directory).filter((file) => LICENSE_FILE.test(file)),
      ...(item.license_file == null ? [] : [item.license_file]),
    ]),
  ].toSorted((a, b) => a.localeCompare(b));
  const named = shipped.filter((file) =>
    ids.some((id) => id != null && file.toLowerCase().includes(id)),
  );
  const files =
    named.length > 0
      ? [...named, ...shipped.filter((file) => !NAMED.test(file))]
      : shipped;
  const body =
    files.length > 0
      ? files.map((file) => readFileSync(path.join(directory, file), "utf8"))
      : chosen(identifier).map((id) =>
          id === "MIT"
            ? text(id).replace("<year> <copyright holders>", () =>
                item.authors.join(", "),
              )
            : text(id),
        );
  return {
    name: item.name,
    version: item.version,
    identifier,
    text: body.map((part) => part.trim()).join("\n\n"),
  };
}

function crates(
  metadata: Metadata,
  roots: Array<string>,
  shipped: Set<string>,
): Array<License> {
  const packages = new Map(metadata.packages.map((item) => [item.id, item]));
  const nodes = new Map(metadata.resolve.nodes.map((node) => [node.id, node]));
  const pending = metadata.packages
    .filter((item) => roots.includes(item.name))
    .map((item) => item.id);
  const seen = new Set<string>();
  for (let id = pending.pop(); id != null; id = pending.pop()) {
    if (seen.has(id)) continue;
    seen.add(id);
    const dependencies = nodes.get(id)?.deps ?? [];
    for (const dependency of dependencies)
      if (dependency.dep_kinds.some(({ kind }) => kind == null))
        pending.push(dependency.pkg);
  }
  const out: Array<License> = [];
  const ids = [...seen].toSorted((a, b) => a.localeCompare(b));
  const workspace = path.join(root, "crates", path.sep);
  for (const id of ids) {
    const item = packages.get(id);
    if (
      item == null ||
      shipped.has(id) ||
      item.manifest_path.startsWith(workspace)
    )
      continue;
    shipped.add(id);
    out.push(crateLicense(item));
  }
  return out;
}

function library(
  name: string,
  version: string,
  files: Array<string>,
): Array<License> {
  if (files.some((file) => !existsSync(file))) return [];
  const text = files
    .map((file) => readFileSync(file, "utf8").trim())
    .join("\n\n");
  return [
    {
      name,
      version,
      identifier: licenseIdentifier(text) ?? "NOASSERTION",
      text,
    },
  ];
}

function codecs(slice: string): Array<License> {
  const versions = /^vpx(.+)-opus(.+)-aom(.+)$/.exec(path.basename(CODECS));
  const directory = codecsDir(slice);
  return [
    ...library("libvpx", versions?.[1] ?? "", [
      path.join(directory, "LICENSE-libvpx"),
      path.join(directory, "PATENTS-libvpx"),
    ]),
    ...library("opus", versions?.[2] ?? "", [
      path.join(directory, "COPYING-opus"),
    ]),
    ...library("libaom", versions?.[3] ?? "", [
      path.join(directory, "LICENSE-libaom"),
      path.join(directory, "PATENTS-libaom"),
    ]),
  ];
}

function decoders(): Array<License> {
  const sources = path.join(CACHE, "decoders", "src");
  const found = existsSync(sources) ? readdirSync(sources) : [];
  const newest = (name: string): string =>
    found
      .filter((entry) => entry.startsWith(`${name}-`))
      .map((entry) => entry.slice(name.length + 1))
      .toSorted((a, b) => a.localeCompare(b, "en", { numeric: true }))
      .at(-1) ?? "";
  const files = (name: string, ...names: Array<string>): Array<string> =>
    names.map((file) => path.join(sources, `${name}-${newest(name)}`, file));
  return [
    ...library(
      "libvpx",
      newest("libvpx"),
      files("libvpx", "LICENSE", "PATENTS"),
    ),
    ...library("dav1d", newest("dav1d"), files("dav1d", "COPYING")),
    ...library(
      "cpu_features",
      newest("cpu_features"),
      files("cpu_features", "LICENSE"),
    ),
    ...library(
      "androidx.media3:decoder-vp9 and decoder-av1",
      newest("media3"),
      files("media3", "LICENSE"),
    ),
  ];
}

function built(
  name: string,
  version: string,
  directory: string,
): Array<License> {
  const notices = path.join(CACHE, directory, "licenses.json");
  if (existsSync(notices))
    return JSON.parse(readFileSync(notices, "utf8")) as Array<License>;
  return [
    { name, version, identifier: "BSD-3-Clause", text: text(name).trim() },
  ];
}

const LIBRARIES: Record<Platform, Record<string, () => Array<License>>> = {
  ios: {
    NativiumGL: () => built("angle", ANGLE_REVISION, "gpu/ios-arm64"),
    NativiumGPU: () => built("dawn", DAWN_REVISION, "gpu-dawn/ios-arm64"),
    NativiumRecorder: () => codecs("ios-arm64"),
    NativiumWebRTC: () =>
      built("libwebrtc", WEBRTC_REVISION, "webrtc/ios-arm64"),
  },
  android: {
    gl: () => built("angle", ANGLE_REVISION, "gpu/android-arm64"),
    gpu: () => built("dawn", DAWN_REVISION, "gpu-dawn/android-arm64-v8a"),
    recorder: () => codecs("android-arm64-v8a"),
    decoders,
    webrtc: () => built("libwebrtc", WEBRTC_REVISION, "webrtc/android-arm64"),
  },
};

function hostLicenses(platform: Platform): Record<string, Array<License>> {
  const metadata = JSON.parse(
    execFileSync(
      "cargo",
      [
        "metadata",
        "--format-version",
        "1",
        "--offline",
        "--filter-platform",
        TARGETS[platform],
      ],
      { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
    ),
  ) as Metadata;
  const shipped = new Set<string>();
  const out: Record<string, Array<License>> = {};
  const units = Object.entries(UNITS[platform]);
  for (const [unit, roots] of units)
    out[unit] = crates(metadata, roots, shipped);
  const libraries = Object.entries(LIBRARIES[platform]);
  for (const [unit, linked] of libraries)
    out[unit] = [...linked(), ...(out[unit] ?? [])];
  const hermes = /^hermesVersion=(.+)$/m.exec(
    readFileSync(
      path.join(root, "hosts", "android", "gradle.properties"),
      "utf8",
    ),
  )?.[1];
  out[""] = [
    {
      name: "nativium",
      version: (
        JSON.parse(
          readFileSync(
            path.join(root, "packages", "core", "package.json"),
            "utf8",
          ),
        ) as { version: string }
      ).version,
      identifier: "MIT",
      text: readFileSync(path.join(root, "LICENSE"), "utf8").trim(),
    },
    {
      name: "hermes",
      version: hermes ?? "",
      identifier: "MIT",
      text: text("hermes").trim(),
    },
    ...(out[""] ?? []),
  ];
  return out;
}

export function writeHostLicenses(): void {
  for (const platform of ["ios", "android"] as const)
    writeFileSync(
      path.join(root, "hosts", platform, "licenses.json"),
      `${JSON.stringify(hostLicenses(platform))}\n`,
    );
}

if (process.argv[1] === import.meta.filename) writeHostLicenses();
