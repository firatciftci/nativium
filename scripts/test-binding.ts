import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { platform } from "#core/platform";

const root = path.resolve(import.meta.dirname, "..");
const SOURCES = [
  "Cargo.lock",
  "crates/core/Cargo.toml",
  "crates/core/src",
  "crates/node/Cargo.toml",
  "crates/node/build.rs",
  "crates/node/src",
];

function changed(source: string): number {
  const stat = statSync(source);
  if (!stat.isDirectory()) return stat.mtimeMs;
  let newest = stat.mtimeMs;
  const entries = readdirSync(source, { recursive: true, withFileTypes: true });
  for (const entry of entries)
    newest = Math.max(
      newest,
      statSync(path.join(entry.parentPath, entry.name)).mtimeMs,
    );
  return newest;
}

export default function setup(): void {
  const binding = path.join(
    root,
    "crates",
    "node",
    "npm",
    platform,
    "nativium.node",
  );
  const built = statSync(binding, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  const stale = SOURCES.filter(
    (source) => changed(path.join(root, source)) > built,
  );
  if (stale.length > 0)
    throw new Error(
      `the Node binding is older than ${stale.join(", ")}: run pnpm build:node first`,
    );
}
