import { execFileSync } from "node:child_process";
import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import type { License } from "#core/native/output";
import { licenseIdentifier } from "#cli/hosts";
import { TARGETS as BINDINGS } from "./binding-targets.ts";
import { CODECS, codecsDir } from "./build-codecs.ts";
import { readNotices } from "./gn-licenses.ts";
import { ANGLE_REVISION } from "./gpu/build-angle.ts";
import { DAWN_REVISION } from "./gpu/dawn.ts";
import { hermesLicenses } from "./hermes-licenses.ts";
import { HERMES_COMMIT } from "./hermes.ts";
import { hostFeatures } from "./host-features.ts";
import { WEBRTC_REVISION } from "./webrtc/build.ts";

export type Platform = "ios" | "android";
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
export const TARGETS: Record<Platform, Array<string>> = {
  ios: ["aarch64-apple-ios", "aarch64-apple-ios-sim"],
  android: ["aarch64-linux-android", "x86_64-linux-android"],
};
export const UNITS: Record<Platform, Record<string, Array<string>>> = {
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
const SOURCE = "Source code: ";
const LICENSE_FILE = /^(?:licen[cs]e|copying|notice|copyright|patents)/i;
const CODE = /\.(?:rs|toml|json|c|h|py)$/i;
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

function licenseFiles(directory: string): Array<string> {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        LICENSE_FILE.test(entry.name) &&
        !CODE.test(entry.name),
    )
    .map((entry) =>
      path.relative(directory, path.join(entry.parentPath, entry.name)),
    );
}

function crateLicense(item: Package): License {
  const directory = path.dirname(item.manifest_path);
  const identifier = item.license ?? "NOASSERTION";
  const ids = chosen(identifier).map((id) =>
    id.split("-", 1)[0]?.toLowerCase().replace("llvm", "apache"),
  );
  const shipped = [
    ...new Set([
      ...licenseFiles(directory),
      ...(item.license_file == null ? [] : [item.license_file]),
    ]),
  ].toSorted((a, b) => a.localeCompare(b));
  const own = shipped.filter((file) => path.dirname(file) === ".");
  const named = own.filter((file) =>
    ids.some((id) => id != null && file.toLowerCase().includes(id)),
  );
  const files =
    named.length > 0
      ? [
          ...named,
          ...shipped.filter((file) => !own.includes(file) || !NAMED.test(file)),
        ]
      : shipped;
  const body = [
    ...(own.length > 0
      ? []
      : chosen(identifier).map((id) =>
          id === "MIT"
            ? text(id).replace("<year> <copyright holders>", () =>
                item.authors.join(", "),
              )
            : text(id),
        )),
    ...files.map((file) => readFileSync(path.join(directory, file), "utf8")),
  ];
  const isSourceOwed = chosen(identifier).includes("MPL-2.0");
  return {
    name: item.name,
    version: item.version,
    identifier,
    text: [
      ...(isSourceOwed
        ? [`${SOURCE}https://crates.io/crates/${item.name}/${item.version}`]
        : []),
      ...body.map((part) => part.trim()),
    ].join("\n\n"),
  };
}

function linkedPackages(
  metadata: Metadata,
  roots: Array<string>,
): Array<Package> {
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
  return metadata.packages.filter((item) => seen.has(item.id));
}

function crates(
  metadata: Array<Metadata>,
  roots: Array<string>,
  shipped: Set<string>,
): Array<License> {
  const linked = metadata
    .flatMap((target) => linkedPackages(target, roots))
    .toSorted((a, b) => a.id.localeCompare(b.id));
  const out: Array<License> = [];
  const workspace = path.join(root, "crates", path.sep);
  for (const item of linked) {
    if (shipped.has(item.id) || item.manifest_path.startsWith(workspace))
      continue;
    shipped.add(item.id);
    out.push(crateLicense(item));
  }
  return out;
}

function library(name: string, version: string, files: Array<string>): License {
  const missing =
    files.length === 0
      ? `the license of ${name}`
      : files.find((file) => !existsSync(file));
  if (missing != null)
    throw new Error(
      `${missing} is missing, so the notices would leave out ${name}; delete the folder it belongs in and build the library again`,
    );
  const text = files
    .map((file) => readFileSync(file, "utf8").trim())
    .join("\n\n");
  return {
    name,
    version,
    identifier: licenseIdentifier(text) ?? "NOASSERTION",
    text,
  };
}

export function codecs(slice: string): Array<License> {
  const [, vpx = "", opus = "", aom = ""] =
    /^vpx(.+)-opus(.+)-aom(.+)-\d+$/.exec(path.basename(CODECS)) ?? [];
  const directory = codecsDir(slice);
  return (
    [
      ["libvpx", "libvpx.a", vpx, ["LICENSE-libvpx", "PATENTS-libvpx"]],
      ["opus", "libopus.a", opus, ["COPYING-opus"]],
      ["libaom", "libaom.a", aom, ["LICENSE-libaom", "PATENTS-libaom"]],
    ] as const
  )
    .filter(([, archive]) => existsSync(path.join(directory, "lib", archive)))
    .map(([name, , version, files]) =>
      library(
        name,
        version,
        files.map((file) => path.join(directory, file)),
      ),
    );
}

function decoders(): Array<License> {
  const directory = path.join(
    root,
    "hosts",
    "android",
    "decoders",
    "build",
    "nativium-native",
    "decoders",
    "licenses",
  );
  if (!existsSync(directory)) return [];
  return readdirSync(directory).map((entry) => {
    const split = entry.lastIndexOf("-");
    const name = entry.slice(0, split);
    const files = readdirSync(path.join(directory, entry))
      .toSorted((a, b) => a.localeCompare(b))
      .map((file) => path.join(directory, entry, file));
    return library(
      name === "media3" ? "androidx.media3:decoder-vp9 and decoder-av1" : name,
      entry.slice(split + 1),
      files,
    );
  });
}

export const HOST_CODECS: Record<Platform, string> = {
  ios: "ios-arm64",
  android: "android-arm64-v8a",
};
const LIBRARIES: Record<Platform, Record<string, () => Array<License>>> = {
  ios: {
    NativiumGL: () => readNotices("angle", "ios", ANGLE_REVISION),
    NativiumGPU: () => readNotices("dawn", "ios", DAWN_REVISION),
    NativiumRecorder: () => codecs(HOST_CODECS.ios),
    NativiumWebRTC: () => readNotices("libwebrtc", "ios", WEBRTC_REVISION),
  },
  android: {
    gl: () => readNotices("angle", "android", ANGLE_REVISION),
    gpu: () => readNotices("dawn", "android", DAWN_REVISION),
    recorder: () => codecs(HOST_CODECS.android),
    decoders,
    webrtc: () => readNotices("libwebrtc", "android", WEBRTC_REVISION),
  },
};

function metadataFor(triple: string, crates: Array<string>): Metadata {
  return JSON.parse(
    execFileSync(
      "cargo",
      [
        "metadata",
        "--format-version",
        "1",
        "--locked",
        "--filter-platform",
        triple,
        ...hostFeatures(crates),
      ],
      { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
    ),
  ) as Metadata;
}

function rust(): License {
  const version = execFileSync("rustc", ["--version"], { encoding: "utf8" });
  return {
    name: "rust standard library",
    version: version.split(" ", 2)[1] ?? "",
    identifier: "MIT OR Apache-2.0",
    text: text("MIT").replace(
      "<year> <copyright holders>",
      () => "The Rust Project Developers (see https://thanks.rust-lang.org)",
    ),
  };
}

type Manifest = {
  name: string;
  version: string;
  license?: string;
  dependencies?: Record<string, string>;
};

function installed(
  manifest: string,
  isBundled: (name: string) => boolean,
  found: Map<string, License> = new Map(),
): Array<License> {
  const { dependencies = {} } = JSON.parse(
    readFileSync(manifest, "utf8"),
  ) as Manifest;
  const folders = createRequire(manifest).resolve.paths("_") ?? [];
  const names = Object.keys(dependencies).filter((name) => isBundled(name));
  for (const name of names) {
    const file = folders
      .map((folder) => path.join(folder, name, "package.json"))
      .find((candidate) => existsSync(candidate));
    if (file == null)
      throw new Error(`${name} isn't installed; run pnpm install`);
    const resolved = realpathSync(file);
    const { version, license } = JSON.parse(
      readFileSync(resolved, "utf8"),
    ) as Manifest;
    if (found.has(`${name} ${version}`)) continue;
    const directory = path.dirname(resolved);
    const files = readdirSync(directory)
      .filter((entry) => LICENSE_FILE.test(entry))
      .map((entry) => path.join(directory, entry));
    const listed = library(name, version, files);
    found.set(`${name} ${version}`, {
      ...listed,
      identifier: license ?? listed.identifier,
    });
    installed(resolved, () => true, found);
  }
  return [...found.values()];
}

function scripts(): Array<License> {
  const core = path.join(root, "packages", "core", "src");
  const pattern = path.join(core, "web", "parts", "urlpattern");
  return [
    library("whatwg-url-minimum", "0.2.0", [
      path.join(core, "web", "url", "LICENSE"),
    ]),
    library("urlpattern-polyfill", "10.1.0", [path.join(pattern, "LICENSE")]),
    library("path-to-regexp", "", [
      path.join(pattern, "LICENSE.path-to-regex"),
    ]),
    library("fake-indexeddb", "6.2.9", [
      path.join(core, "vendor", "fake-indexeddb", "LICENSE"),
    ]),
    ...installed(
      path.join(root, "packages", "vite", "package.json"),
      (name) => name.startsWith("@formatjs/") || name === "cldr-core",
    ),
  ];
}

export function hostLicenses(
  platform: Platform,
): Record<string, Array<License>> {
  const always = new Set<string>();
  const out: Record<string, Array<License>> = {};
  const units = Object.entries(UNITS[platform]);
  const metadata = TARGETS[platform].map((triple) =>
    metadataFor(
      triple,
      units.flatMap(([, roots]) => roots),
    ),
  );
  for (const [unit, roots] of units)
    out[unit] = crates(metadata, roots, unit === "" ? always : new Set(always));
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
    ...hermesLicenses(HERMES_COMMIT).hermes.map((license) =>
      license.name === "hermes"
        ? { ...license, version: hermes ?? "" }
        : license,
    ),
    ...(platform === "android"
      ? hermesLicenses(HERMES_COMMIT)
          .toolchain.filter(({ name }) => name.startsWith("libc++"))
          .map((license) => ({ ...license, version: "Android NDK" }))
      : []),
    rust(),
    ...scripts(),
    ...(out[""] ?? []),
  ];
  return out;
}

const PLATFORMS: Array<Platform> = ["ios", "android"];

export function writeHostLicenses(platforms = PLATFORMS): void {
  for (const platform of platforms)
    writeFileSync(
      path.join(root, "hosts", platform, "licenses.json"),
      `${JSON.stringify(hostLicenses(platform))}\n`,
    );
}

export const BINDING_ROOTS = ["nativium-node", "nativium-gpu-node"];
export const CODEC_SLICES: Record<string, string> = {
  "darwin-arm64": "darwin-arm64",
  "linux-x64-gnu": "linux-x64",
  "linux-arm64-gnu": "linux-arm64",
};

export function bindingLicenses(name: string): Array<License> {
  const target = BINDINGS[name];
  if (target == null) throw new Error(`no binding target named ${name}`);
  const slice = CODEC_SLICES[name];
  return [
    ...(slice == null ? [] : codecs(slice)),
    ...(target.libc == null
      ? []
      : hermesLicenses(HERMES_COMMIT).toolchain.filter(({ name }) =>
          name.startsWith("lib"),
        )),
    rust(),
    ...crates(
      [metadataFor(target.triple, BINDING_ROOTS)],
      BINDING_ROOTS,
      new Set(),
    ),
  ];
}

function compilerLicenses(): Array<License> {
  const { hermes, toolchain } = hermesLicenses(HERMES_COMMIT);
  return [...hermes, ...toolchain];
}

export function notices(licenses: Array<License>): string {
  const texts = new Map<
    string,
    { names: Array<string>; sources: Array<string> }
  >();
  for (const { name, version, text } of licenses) {
    const [first = "", ...rest] = text.split("\n\n");
    const isSource = first.startsWith(SOURCE);
    const body = isSource ? rest.join("\n\n") : text;
    const { names, sources } = texts.get(body) ?? { names: [], sources: [] };
    texts.set(body, {
      names: [...names, `${name} ${version}`.trim()],
      sources: isSource ? [...sources, first] : sources,
    });
  }
  return [
    "This package contains software from the projects below, each under the license that follows its name.\n",
    ...[...texts].map(([text, { names, sources }]) =>
      [
        `${"-".repeat(80)}\n${names.join(", ")}`,
        ...(sources.length > 0 ? [sources.join("\n")] : []),
        `${text}\n`,
      ].join("\n\n"),
    ),
  ].join("\n");
}

export const NOTICES = "THIRD-PARTY-NOTICES.txt";

export function writeBinaryNotices(bindings: Array<string>): void {
  for (const name of bindings)
    writeFileSync(
      path.join(root, "crates", "node", "npm", name, NOTICES),
      notices(bindingLicenses(name)),
    );
  writeFileSync(
    path.join(root, "packages", "cli", "hermesc", NOTICES),
    notices(compilerLicenses()),
  );
}

if (process.argv[1] === import.meta.filename)
  writeHostLicenses(
    PLATFORMS.filter((platform) => process.argv.includes(platform)),
  );
