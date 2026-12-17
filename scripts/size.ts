import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { gzipSync } from "node:zlib";

const root = path.resolve(import.meta.dirname, "..");
const app = path.resolve(root, process.argv[2] ?? "apps/feed");
const cli = path.join(root, "packages", "cli", "src", "cli.ts");
const ABIS = ["arm64-v8a", "x86_64"];

function megabytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function size(target: string): number {
  const stat = statSync(target);
  if (!stat.isDirectory()) return stat.size;
  let total = 0;
  for (const entry of readdirSync(target))
    total += size(path.join(target, entry));
  return total;
}

function only(directory: string, extension: string): string {
  const found = readdirSync(directory).find((entry) =>
    entry.endsWith(extension),
  );
  if (found == null) throw new Error(`no ${extension} in ${directory}`);
  return path.join(directory, found);
}

function zipped(bundle: string): number {
  const archive = path.join(tmpdir(), `nativium-size-${process.pid}.zip`);
  execFileSync("ditto", ["-c", "-k", "--keepParent", bundle, archive]);
  const bytes = size(archive);
  rmSync(archive);
  return bytes;
}

function abiSizes(apk: string): Record<string, number> {
  const listing = execFileSync("unzip", ["-lv", apk], { encoding: "utf8" });
  const libraries = new Map<string, number>();
  for (const line of listing.split("\n")) {
    const columns = line.trim().split(/\s+/);
    const name = columns.at(-1) ?? "";
    const abi = /^lib\/([^/]+)\//.exec(name)?.[1];
    if (abi == null) continue;
    libraries.set(abi, (libraries.get(abi) ?? 0) + Number(columns[2]));
  }
  const total = size(apk);
  return Object.fromEntries(
    ABIS.map((abi) => {
      let others = 0;
      for (const [other, bytes] of libraries)
        if (other !== abi) others += bytes;
      return [abi, total - others];
    }),
  );
}

const UNITS = [
  ["WebAssembly", "wasmtime"],
  ["WebRTC", "nativium-webrtc-network"],
  ["MediaRecorder", "crates/recorder"],
] as const;

function unitFiles(directory: string): Map<string, Array<[string, number]>> {
  const found = new Map<string, Array<[string, number]>>(
    UNITS.map(([unit]) => [unit, []]),
  );
  const entries = readdirSync(directory, { recursive: true });
  for (const entry of entries) {
    const file = path.join(directory, String(entry));
    if (statSync(file).isDirectory()) continue;
    const bytes = readFileSync(file);
    for (const [unit, marker] of UNITS)
      if (bytes.includes(marker))
        found.get(unit)?.push([path.relative(directory, file), bytes.length]);
  }
  return found;
}

function apkUnitFiles(apk: string): Map<string, Array<[string, number]>> {
  const directory = mkdtempSync(path.join(tmpdir(), "nativium-apk-"));
  try {
    execFileSync("unzip", ["-q", apk, "lib/*", "-d", directory]);
    return unitFiles(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

for (const platform of ["ios", "android"])
  execFileSync("node", [cli, "build", platform], {
    cwd: app,
    stdio: "inherit",
  });

const native = path.join(app, "dist", "native");
const script = readFileSync(path.join(native, "main.js"));
const ios = only(path.join(app, "dist", "ios", "device"), ".app");
const android = path.join(app, "dist", "android");
const apk = only(android, ".apk");
const rows: Array<[string, number]> = [
  ["JavaScript bundle", script.length],
  ["JavaScript bundle, gzipped", gzipSync(script).length],
  ["Hermes bytecode", size(path.join(native, "main.hbc"))],
  ["Intl bytecode, loaded on first use", size(path.join(native, "intl.hbc"))],
  ["iOS app, installed", size(ios)],
  ["iOS app, zipped download", zipped(ios)],
  ["Android APK, all ABIs", size(apk)],
  ...Object.entries(abiSizes(apk)).map(([abi, bytes]): [string, number] => [
    `Android APK, ${abi} only`,
    bytes,
  ]),
  ["Android App Bundle", size(only(android, ".aab"))],
];
const width = Math.max(...rows.map(([label]) => label.length));
process.stdout.write(`\n${path.relative(root, app)}\n`);
for (const [label, bytes] of rows)
  process.stdout.write(`${label.padEnd(width)}  ${megabytes(bytes)}\n`);
const carriers = [
  ["iOS app", unitFiles(ios)],
  ["Android APK", apkUnitFiles(apk)],
] as const;
for (const [label, units] of carriers)
  for (const [unit, files] of units) {
    const list = files.map(([file, bytes]) => `${file} (${megabytes(bytes)})`);
    process.stdout.write(
      `${unit} in the ${label}: ${list.length === 0 ? "none" : list.join(", ")}\n`,
    );
  }
