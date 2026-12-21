import remapping from "@jridgewell/remapping";
import { engineTable } from "@nativium/vite/internal/engine";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { host, installHermes, run } from "./hosts.ts";

const HERMESC: Partial<Record<string, string>> = {
  "darwin-arm64": "osx-bin/hermesc",
  "darwin-x64": "osx-bin/hermesc",
  "linux-x64": "linux64-bin/hermesc",
  "win32-x64": "win64-bin/hermesc.exe",
  "win32-arm64": "win-arm64-bin/hermesc.exe",
};

export const HERMESC_FLAGS = [
  "-O",
  "-fno-inline",
  "-w",
  "-Xes6-block-scoping",
  "-Xenable-tdz",
  "-Xasync-generators",
  "-emit-binary",
];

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

export const DEV_ENGINE = "nativium-engine.hbc";
const devEngines = new Map<string, Promise<string>>();

async function compileDevEngine(directory: string): Promise<string> {
  const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "sn-engine-")));
  try {
    const table = await engineTable(scratch);
    const source = "nativium-engine.js";
    const flags = [...HERMESC_FLAGS, `-source-map=${source}.map`];
    const stamp = createHash("sha256")
      .update(JSON.stringify(flags))
      .update(table.code)
      .digest("hex")
      .slice(0, 16);
    const output = path.join(directory, DEV_ENGINE);
    const stampFile = `${output}.stamp`;
    if (
      existsSync(output) &&
      existsSync(stampFile) &&
      readFileSync(stampFile, "utf8") === stamp
    )
      return stamp;
    mkdirSync(directory, { recursive: true });
    writeFileSync(path.join(scratch, source), table.code);
    writeFileSync(
      path.join(scratch, `${source}.map`),
      remapping(table.map, (file, { depth }) =>
        depth === 1 ? (table.maps.get(file) ?? null) : null,
      ).toString(),
    );
    run(hermesc(), [...flags, `-out=${output}`, source], scratch);
    writeFileSync(stampFile, stamp);
    return stamp;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export async function devEngine(directory: string): Promise<string> {
  const built = devEngines.get(directory) ?? compileDevEngine(directory);
  devEngines.set(directory, built);
  return built;
}

export function useBuiltEngine(directory: string, stamp: string): void {
  devEngines.set(directory, Promise.resolve(stamp));
}
