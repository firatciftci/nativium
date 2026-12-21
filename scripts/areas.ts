import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

export const GLOBAL = [
  "package.json",
  "**/package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "patches/**",
  ".node-version",
  "rust-toolchain.toml",
  "Cargo.toml",
  "Cargo.lock",
  "tsconfig.json",
];

export const PACKAGED = [
  "apps",
  "crates",
  "frameworks",
  "hosts",
  "packages",
  "tools",
  "vendor",
];

function packaged(): Record<string, Array<string>> {
  const found: Record<string, Array<string>> = {};
  for (const folder of PACKAGED) {
    if (!existsSync(path.join(root, folder))) continue;
    const entries = readdirSync(path.join(root, folder), {
      withFileTypes: true,
    });
    for (const entry of entries)
      if (entry.isDirectory())
        found[`${folder}/${entry.name}`] = [`${folder}/${entry.name}/**`];
  }
  return found;
}

export const AREAS: Record<string, Array<string>> = {
  global: GLOBAL,
  hermes: ["hermes/**"],
  ...packaged(),
};

export function globsOf(areas: Array<string>): Array<string> {
  const globs = [...GLOBAL];
  for (const area of areas) {
    const found = AREAS[area];
    if (found == null)
      throw new Error(
        `no area is named ${area}: areas are global, hermes, and one per folder under ${PACKAGED.join(", ")}`,
      );
    globs.push(...found);
  }
  return globs;
}

const UNREAD = "packages/cli/test/";

export function isCovered(file: string, globs: Array<string>): boolean {
  if (file.startsWith(UNREAD)) return false;
  return globs.some(
    (glob) =>
      path.matchesGlob(file, glob) ||
      (glob.endsWith("/**") &&
        (file === glob.slice(0, -3) || file.startsWith(glob.slice(0, -2)))),
  );
}
