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
const ABIS = ["arm64-v8a", "x86_64"] as const;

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

function entries(apk: string): Array<[string, number]> {
  const listing = execFileSync("unzip", ["-lv", apk], { encoding: "utf8" });
  const found: Array<[string, number]> = [];
  for (const line of listing.split("\n")) {
    const columns = line.trim().split(/\s+/);
    if (columns.length < 8 || !/^\d+$/.test(columns[2] ?? "")) continue;
    found.push([columns.slice(7).join(" "), Number(columns[2])]);
  }
  return found;
}

function files(directory: string): Array<[string, number]> {
  const found: Array<[string, number]> = [];
  const listed = readdirSync(directory, { recursive: true });
  for (const entry of listed) {
    const stat = statSync(path.join(directory, String(entry)));
    if (!stat.isDirectory()) found.push([String(entry), stat.size]);
  }
  return found;
}

function shares(
  label: string,
  total: number,
  found: Array<[string, number]>,
  part: (file: string) => string | null,
): void {
  const parts = new Map<string, number>();
  for (const [file, bytes] of found) {
    const name = part(file);
    if (name != null) parts.set(name, (parts.get(name) ?? 0) + bytes);
  }
  const shown = [...parts]
    .filter(([, bytes]) => bytes >= total / 1000)
    .toSorted((a, b) => b[1] - a[1]);
  let rest = total;
  for (const [, bytes] of shown) rest -= bytes;
  shown.push(["everything else", rest]);
  const width = Math.max(...shown.map(([name]) => name.length));
  process.stdout.write(`\n${label}, ${megabytes(total)}\n`);
  for (const [name, bytes] of shown)
    process.stdout.write(
      `  ${name.padEnd(width)}  ${megabytes(bytes).padStart(9)}  ${((bytes / total) * 100).toFixed(1).padStart(5)}%\n`,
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
  execFileSync("node", [cli, "build", platform, "--debug-key"], {
    cwd: app,
    stdio: "inherit",
  });

const native = path.join(app, "dist", "native");
const script = readFileSync(path.join(native, "main.js"));
const ios = only(path.join(app, "dist", "ios", "device"), ".app");
const android = path.join(app, "dist", "android");
const apk = only(android, ".apk");
const listed = entries(apk);
const [arm] = ABIS;
const abiSizes = new Map<string, number>();
for (const abi of ABIS) {
  let others = 0;
  for (const [file, bytes] of listed) {
    const other = /^lib\/([^/]+)\//.exec(file)?.[1];
    if (other != null && other !== abi) others += bytes;
  }
  abiSizes.set(abi, size(apk) - others);
}
const rows: Array<[string, number]> = [
  ["JavaScript bundle", script.length],
  ["JavaScript bundle, gzipped", gzipSync(script).length],
  ["Hermes bytecode", size(path.join(native, "main.hbc"))],
  ["Intl bytecode, loaded on first use", size(path.join(native, "intl.hbc"))],
  ["iOS app, installed", size(ios)],
  ["iOS app, zipped download", zipped(ios)],
  ["Android APK, all ABIs", size(apk)],
  ...ABIS.map((abi): [string, number] => [
    `Android APK, ${abi} only`,
    abiSizes.get(abi) ?? 0,
  ]),
  ["Android App Bundle", size(only(android, ".aab"))],
];
const width = Math.max(...rows.map(([label]) => label.length));
process.stdout.write(`\n${path.relative(root, app)}\n`);
for (const [label, bytes] of rows)
  process.stdout.write(`${label.padEnd(width)}  ${megabytes(bytes)}\n`);
const executable = path.basename(ios, ".app");
shares("iOS app, installed", size(ios), files(ios), (file) => {
  const framework = /^Frameworks\/([^/]+\.framework)\//.exec(file)?.[1];
  if (framework != null) return framework;
  if (file === executable) return `${executable} (core and host)`;
  return file.startsWith("app/") ? file.slice("app/".length) : file;
});
shares(`Android APK, ${arm} only`, abiSizes.get(arm) ?? 0, listed, (file) => {
  const library = /^lib\/([^/]+)\/(.+)$/.exec(file);
  if (library != null) return library[1] === arm ? (library[2] ?? file) : null;
  if (/^classes\d*\.dex$/.test(file)) return "classes.dex";
  if (file === "resources.arsc" || file.startsWith("res/")) return "resources";
  if (file.startsWith("assets/app/")) return file.slice("assets/app/".length);
  return file.startsWith("assets/") ? file.slice("assets/".length) : file;
});
process.stdout.write("\n");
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
