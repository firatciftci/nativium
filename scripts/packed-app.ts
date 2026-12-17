import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { buildSource, NATIVE, read, root, versionsOf } from "./pack-sources.ts";
import { tryPackages } from "./try-packages.ts";

const PACKED = ["core", "vite", "svelte", "cli", "create"].map((name) =>
  path.join(root, "packages", name),
);

export function packedCli(project: string): string {
  return path.join(project, "node_modules", "nativium", "src", "cli.js");
}

export function packedApp(directory: string): string {
  const packages = path.join(directory, "packages");
  const project = path.join(directory, "app");
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(packages, { recursive: true });
  const versions = versionsOf([...PACKED, ...NATIVE]);
  for (const source of PACKED) {
    const dist = path.join(directory, "dist", path.basename(source));
    buildSource(source, dist, versions);
    execFileSync("pnpm", ["pack", "--pack-destination", packages], {
      cwd: dist,
      stdio: "ignore",
    });
  }
  tryPackages(
    packages,
    project,
    Object.fromEntries(NATIVE.map((native) => [read(native).name, native])),
  );
  execFileSync("pnpm", ["install", "--prefer-offline"], {
    cwd: project,
    stdio: "ignore",
  });
  return project;
}

if (import.meta.main) {
  const [directory] = process.argv.slice(2);
  if (directory == null)
    throw new Error("usage: node scripts/packed-app.ts <directory>");
  process.stdout.write(`${packedApp(path.resolve(directory))}\n`);
}
