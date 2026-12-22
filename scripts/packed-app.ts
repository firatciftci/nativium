import { spawnSync } from "node:child_process";
import {
  cpSync,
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

const PUBLISHED = "greeter";
const INLINE = "clock";
const PACKED = ["core", "vite", "svelte", "cli", "create"].map((name) =>
  path.join(root, "packages", name),
);

export function packedCli(project: string): string {
  return path.join(project, "node_modules", "nativium", "src", "cli.js");
}

function tail(text: string): string {
  return text.trim().split("\n").slice(-15).join("\n");
}

export function run(command: string, args: Array<string>): void {
  const { status, signal, stdout, stderr, error } = spawnSync(command, args, {
    cwd: path.resolve(import.meta.dirname, ".."),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (error != null) throw error;
  if (status === 0) return;
  throw new Error(
    `${path.basename(command)} ${args.join(" ")} exited with ${status ?? signal}\nstderr:\n${tail(stderr)}\nstdout:\n${tail(stdout)}`,
  );
}

export function pinnedPnpm(): void {
  const pinned = String(read(root).packageManager ?? "").replace(/^pnpm@/, "");
  const { stdout } = spawnSync("pnpm", ["--version"], { encoding: "utf8" });
  const running = stdout.trim();
  if (running !== pinned)
    throw new Error(
      `pnpm ${running === "" ? "(none)" : running} runs here, but package.json pins pnpm@${pinned}, so the packed app would not install the way a user's does`,
    );
}

function pnpm(directory: string, args: Array<string>): void {
  run("pnpm", ["--dir", directory, ...args]);
}

function scaffoldModule(project: string, module: string): void {
  run(process.execPath, [
    path.join(`${project}.create`, "package", "src", "bin.js"),
    "module",
    module,
  ]);
}

function addModules(directory: string, project: string): void {
  const published = path.join(directory, PUBLISHED);
  const modules = path.join(directory, "modules");
  scaffoldModule(project, published);
  mkdirSync(modules);
  pnpm(published, ["pack", "--pack-destination", modules]);
  const tarball = readdirSync(modules).find((file) => file.endsWith(".tgz"));
  const manifest = read(project);
  manifest.dependencies = {
    ...manifest.dependencies,
    [PUBLISHED]: `file:${path.join(modules, tarball ?? "")}`,
  };
  writeFileSync(
    path.join(project, "package.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  const inline = path.join(directory, INLINE);
  scaffoldModule(project, inline);
  for (const folder of ["src", "ios", "android"])
    cpSync(path.join(inline, folder), path.join(project, folder), {
      recursive: true,
    });
  const config = path.join(project, "vite.config.ts");
  writeFileSync(
    config,
    readFileSync(config, "utf8").replace(
      "nativium({",
      () =>
        `nativium({\n      native: { android: { namespace: "com.example.${INLINE}" } },`,
    ),
  );
  const page = path.join(project, "src", "App.svelte");
  writeFileSync(
    page,
    readFileSync(page, "utf8")
      .replace(
        `<script lang="ts">`,
        () =>
          `<script lang="ts">\n  import Greeter from "${PUBLISHED}";\n  import Clock from "./${INLINE}.native.ts";`,
      )
      .replace(
        "</h1>",
        `</h1>\n  <p id="greeting">{Greeter.hello("Ada")}</p>\n  <p id="inline">{Clock.hello("Bo")}</p>`,
      ),
  );
}

export function packedApp(directory: string): string {
  const packages = path.join(directory, "packages");
  const project = path.join(directory, "app");
  pinnedPnpm();
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(packages, { recursive: true });
  const versions = versionsOf([...PACKED, ...NATIVE]);
  for (const source of PACKED) {
    const dist = path.join(directory, "dist", path.basename(source));
    buildSource(source, dist, versions);
    pnpm(dist, ["pack", "--pack-destination", packages]);
  }
  tryPackages(
    packages,
    project,
    Object.fromEntries(NATIVE.map((native) => [read(native).name, native])),
  );
  addModules(directory, project);
  pnpm(project, ["install", "--prefer-offline"]);
  return project;
}

if (import.meta.main) {
  const [directory] = process.argv.slice(2);
  if (directory == null)
    throw new Error("usage: node scripts/packed-app.ts <directory>");
  process.stdout.write(`${packedApp(path.resolve(directory))}\n`);
}
