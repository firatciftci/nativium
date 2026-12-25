import type { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";

const VERSION = "2.8.1";
const SCANNERS: Record<string, { file: string; sha256: string }> = {
  "darwin-arm64": {
    file: "osv-scanner_darwin_arm64",
    sha256: "93c32a5854767fe0d99a5065ee082d9d9f62a20499b3dae2d0d7d21e62d84fe5",
  },
  "linux-x64": {
    file: "osv-scanner_linux_amd64",
    sha256: "57f5f728d1d2e5fe74c38e9e900d3ce707316b206360cfc3a798eb997d183b1f",
  },
};
const LOCKFILES = [
  "Cargo.lock",
  "pnpm-lock.yaml",
  "hosts/ios/Package.resolved",
  "hosts/android/gradle/verification-metadata.xml",
];
const root = path.resolve(import.meta.dirname, "..");

type Package = { name: string; version: string; ecosystem: string };

function digest(bytes: Uint8Array | Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function scanner(): Promise<string> {
  const target = SCANNERS[`${process.platform}-${process.arch}`];
  if (target == null)
    throw new Error(
      `no OSV-Scanner is pinned for ${process.platform}-${process.arch}`,
    );
  const directory = path.join(homedir(), ".cache", "nativium", "osv-scanner");
  const file = path.join(directory, `${VERSION}-${target.file}`);
  if (existsSync(file) && digest(readFileSync(file)) === target.sha256)
    return file;
  const url = `https://github.com/google/osv-scanner/releases/download/v${VERSION}/${target.file}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (digest(bytes) !== target.sha256)
    throw new Error(
      `${url}: SHA-256 ${digest(bytes)}, expected ${target.sha256}`,
    );
  mkdirSync(directory, { recursive: true });
  const partial = `${file}.${process.pid}`;
  writeFileSync(partial, bytes, { mode: 0o755 });
  renameSync(partial, file);
  return file;
}

export function vendored(directory: string): Array<Package> {
  return readdirSync(directory).map((folder) => {
    const manifest = readFileSync(
      path.join(directory, folder, "Cargo.toml"),
      "utf8",
    );
    const section = /^\[package\]\n([\s\S]*?)(?=^\[)/m.exec(manifest)?.[1];
    const field = (name: string): string => {
      const value = new RegExp(`^${name} = "([^"]+)"`, "m").exec(
        section ?? "",
      )?.[1];
      if (value == null)
        throw new Error(`vendor/${folder}/Cargo.toml has no package ${name}`);
      return value;
    };
    return {
      name: field("name"),
      version: field("version"),
      ecosystem: "crates.io",
    };
  });
}

export async function scan(
  lockfiles: Array<string>,
  packages: Array<Package>,
  config: string,
): Promise<{ status: number | null; output: string }> {
  const scratch = mkdtempSync(path.join(tmpdir(), "sn-advisories-"));
  try {
    const extra = path.join(scratch, "vendor.json");
    writeFileSync(
      extra,
      JSON.stringify({
        results: [{ packages: packages.map((item) => ({ package: item })) }],
      }),
    );
    const { status, stdout, stderr, error } = spawnSync(
      await scanner(),
      [
        "scan",
        "source",
        "--config",
        config,
        ...lockfiles.flatMap((file) => ["--lockfile", file]),
        "--lockfile",
        `osv-scanner:${extra}`,
      ],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    if (error != null) throw error;
    return { status, output: `${stderr}${stdout}` };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const { status, output } = await scan(
    LOCKFILES.map((file) => path.join(root, file)),
    vendored(path.join(root, "vendor")),
    path.join(root, "tools", "advisories.toml"),
  );
  process.stdout.write(output);
  if (status !== 0) {
    process.stderr.write(
      status === 1
        ? "An advisory above is new. Update the package, or add the advisory to tools/advisories.toml with the reason it can't reach us and a date to look again.\n"
        : `OSV-Scanner exited with ${status}, so nothing was checked\n`,
    );
    process.exitCode = 1;
  }
}
