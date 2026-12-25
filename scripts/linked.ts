import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { License } from "#core/native/output";
import type { Platform } from "./licenses.ts";
import { TARGETS as BINDINGS } from "./binding-targets.ts";
import { hostFeatures } from "./host-features.ts";
import {
  BINDING_ROOTS,
  CODEC_SLICES,
  codecs,
  HOST_CODECS,
  NOTICES,
  TARGETS,
  UNITS,
} from "./licenses.ts";
import { bindingPackage } from "./pack-sources.ts";

type Linked = {
  triple: string;
  roots: Array<string>;
  slice: string | undefined;
};

const root = path.resolve(import.meta.dirname, "..");
const NAMELESS = new Set([
  "gl",
  "gpu",
  "NativiumGL",
  "NativiumGPU",
  "NativiumWebP",
]);
const DECODERS = [
  "androidx.media3:decoder-vp9 and decoder-av1",
  "cpu_features",
  "dav1d",
  "libvpx",
];
const CRATE =
  /index\.crates\.io-[\da-f]+[/\\]([\w-]+?)-(\d+\.\d+\.\d+(?:[-+][\w.+-]+)?)[/\\]/g;

function described({ name, version }: License): string {
  return `${name} ${version}`.trim();
}

function inGraph({ triple, roots, slice }: Linked): Array<string> {
  const tree = execFileSync(
    "cargo",
    [
      "tree",
      "--offline",
      "--edges=normal",
      "--prefix=none",
      "--format={p}",
      `--target=${triple}`,
      ...roots.map((name) => `--package=${name}`),
      ...hostFeatures(roots),
    ],
    { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  const crates = Array.from(
    tree.matchAll(/^(\S+) v(\S+)/gm),
    ([, name = "", version = ""]) => `${name} ${version}`,
  );
  const hasCodecs = crates.some((crate) =>
    crate.startsWith("nativium-recorder "),
  );
  return [
    ...crates.filter((crate) => !crate.startsWith("nativium-")),
    ...(slice != null && hasCodecs
      ? codecs(slice).map((license) => described(license))
      : []),
  ];
}

function inBinary(file: string): Array<string> {
  const text = file.endsWith(".aar")
    ? execFileSync("unzip", ["-p", file, "jni/*"], {
        encoding: "latin1",
        maxBuffer: 512 * 1024 * 1024,
      })
    : readFileSync(file, "latin1");
  return Array.from(
    text.matchAll(CRATE),
    ([, name = "", version = ""]) => `${name} ${version}`,
  );
}

export function unlisted(
  listed: Set<string>,
  linked: Linked,
  binary: string | null,
  isNameless = false,
): Array<string> {
  const crates = binary == null ? [] : inBinary(binary);
  if (!isNameless && binary != null && crates.length === 0)
    throw new Error(
      `${binary} names no crate, so nothing shows whether its notices are complete`,
    );
  return [...new Set([...inGraph(linked), ...crates])]
    .filter((name) => !listed.has(name))
    .toSorted((a, b) => a.localeCompare(b));
}

function check(
  file: string,
  listed: Set<string>,
  linked: Linked,
  binary: string | null,
  isNameless = false,
): void {
  const missing = unlisted(listed, linked, binary, isNameless);
  if (missing.length > 0)
    throw new Error(
      `${file} leaves out ${missing.join(", ")}, which ${linked.roots.join(" and ")} links`,
    );
}

export function listedIn(notices: string): Set<string> {
  return new Set(notices.split(/\n|, /));
}

export function bindingLinked(name: string): Linked {
  return {
    triple: BINDINGS[name]?.triple ?? "",
    roots: BINDING_ROOTS,
    slice: CODEC_SLICES[name],
  };
}

export function checkBindingNotices(name: string): void {
  const directory = bindingPackage(name);
  const file = path.join(directory, NOTICES);
  const listed = listedIn(readFileSync(file, "utf8"));
  for (const addon of ["nativium.node", "nativium-gpu.node"])
    check(file, listed, bindingLinked(name), path.join(directory, addon));
}

function hostBinary(platform: Platform, unit: string, triple: string): string {
  if (platform === "ios") {
    const name = unit === "" ? "NativiumCore" : unit;
    return path.join(
      root,
      "hosts",
      "ios",
      "Frameworks",
      `${name}.xcframework`,
      triple.endsWith("-sim") ? "ios-arm64-simulator" : "ios-arm64",
      unit === "" ? "libnativium_core.a" : `${name}.framework/${name}`,
    );
  }
  const name = unit === "" ? "nativium" : unit;
  const versions = path.join(
    root,
    "hosts",
    "android",
    "maven",
    "dev",
    "nativium",
    name,
  );
  const version = readdirSync(versions, { withFileTypes: true }).find((entry) =>
    entry.isDirectory(),
  )?.name;
  if (version == null) throw new Error(`${versions} holds no version`);
  return path.join(versions, version, `${name}-${version}.aar`);
}

export function checkHostNotices(
  platform: Platform,
  listed?: Record<string, Array<License>>,
): void {
  const file = path.join(root, "hosts", platform, "licenses.json");
  const licenses =
    listed ??
    (JSON.parse(readFileSync(file, "utf8")) as Record<string, Array<License>>);
  const missing = DECODERS.filter(
    (name) =>
      licenses.decoders?.some((license) => license.name === name) !== true,
  );
  if (platform === "android" && missing.length > 0)
    throw new Error(
      `${file} leaves out ${missing.join(", ")}, which the decoders link; build hosts/android/decoders first`,
    );
  const triples = TARGETS[platform];
  const units = Object.entries(UNITS[platform]);
  for (const [unit, roots] of units) {
    const names = new Set(
      [...(licenses[""] ?? []), ...(licenses[unit] ?? [])].map((license) =>
        described(license),
      ),
    );
    for (const triple of triples)
      check(
        file,
        names,
        { triple, roots, slice: HOST_CODECS[platform] },
        listed == null ? hostBinary(platform, unit, triple) : null,
        NAMELESS.has(unit),
      );
  }
}
