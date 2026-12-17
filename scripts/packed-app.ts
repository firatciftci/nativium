import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { buildSource, NATIVE, read, root, versionsOf } from "./pack-sources.ts";
import { tryPackages } from "./try-packages.ts";

const MODULE = "greeter";
const PACKED = ["core", "vite", "svelte", "cli", "create"].map((name) =>
  path.join(root, "packages", name),
);

export function packedCli(project: string): string {
  return path.join(project, "node_modules", "nativium", "src", "cli.js");
}

function greet(directory: string, project: string): void {
  const module = path.join(directory, MODULE);
  const modules = path.join(directory, "modules");
  execFileSync(
    process.execPath,
    [
      path.join(`${project}.create`, "package", "src", "bin.js"),
      "module",
      module,
    ],
    { stdio: "ignore" },
  );
  mkdirSync(modules);
  execFileSync("pnpm", ["pack", "--pack-destination", modules], {
    cwd: module,
    stdio: "ignore",
  });
  const tarball = readdirSync(modules).find((file) => file.endsWith(".tgz"));
  const manifest = read(project);
  manifest.dependencies = {
    ...manifest.dependencies,
    [MODULE]: `file:${path.join(modules, tarball ?? "")}`,
  };
  writeFileSync(
    path.join(project, "package.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  const page = path.join(project, "src", "App.svelte");
  writeFileSync(
    page,
    readFileSync(page, "utf8")
      .replace(
        `<script lang="ts">`,
        () => `<script lang="ts">\n  import Greeter from "${MODULE}";`,
      )
      .replace("</h1>", `</h1>\n  <p id="greeting">{Greeter.hello("Ada")}</p>`),
  );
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
  greet(directory, project);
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
