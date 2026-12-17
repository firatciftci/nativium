import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { forgetMovedBuild } from "#cli/android";
import { run } from "#cli/hosts";
import { prepareFrameworks } from "./ios-frameworks.ts";

type Manifest = {
  name: string;
  version: string;
  files?: Array<string>;
  [field: string]: unknown;
};

const root = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const isForWindows = args.includes("--for=windows");
const out = path.resolve(
  args.find((arg) => !arg.startsWith("--")) ??
    path.join(root, "dist", "packages"),
);
const BINDINGS = [
  "darwin-arm64",
  "darwin-x64",
  "linux-arm64-gnu",
  "linux-arm64-musl",
  "linux-x64-gnu",
  "linux-x64-musl",
  "win32-arm64-msvc",
  "win32-x64-msvc",
];
const PREBUILT = new Set(["win32-arm64-msvc", "win32-x64-msvc"]);
const COMPILERS = [
  "osx-bin/hermesc",
  "linux64-bin/hermesc",
  "win64-bin/hermesc.exe",
  "win-arm64-bin/hermesc.exe",
].filter((compiler) => !isForWindows || compiler.startsWith("win"));
const SKIPPED = new Set(
  isForWindows
    ? [
        path.join(root, "hosts", "ios", "Frameworks"),
        ...BINDINGS.filter((name) => !PREBUILT.has(name)).flatMap((name) =>
          ["nativium.node", "nativium-gpu.node"].map((file) =>
            path.join(root, "crates", "node", "npm", name, file),
          ),
        ),
      ]
    : [],
);
const SOURCES = [
  "core",
  "vite",
  "svelte",
  "sveltekit",
  "ui",
  "cli",
  "create",
].map((name) => path.join(root, "packages", name));
const NATIVE = [
  path.join(root, "hosts", "ios"),
  path.join(root, "hosts", "android"),
  ...BINDINGS.map((name) => path.join(root, "crates", "node", "npm", name)),
];
const DEPENDENCIES = new Set([
  "dependencies",
  "peerDependencies",
  "optionalDependencies",
  "devDependencies",
]);
const DROPPED = new Set([
  "publishConfig",
  "scripts",
  "imports",
  "exports",
  "bin",
]);

function read(directory: string): Manifest {
  return JSON.parse(
    readFileSync(path.join(directory, "package.json"), "utf8"),
  ) as Manifest;
}

const versions = new Map(
  [...SOURCES, ...NATIVE].map((directory) => {
    const { name, version } = read(directory);
    return [name, version];
  }),
);

function compiled(value: unknown): unknown {
  if (typeof value === "string") return value.replace(/\.ts$/, ".js");
  if (value == null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, compiled(entry)]),
  );
}

function resolved(
  dependencies: Record<string, string>,
  isDev: boolean,
): Record<string, string> {
  const entries: Array<[string, string]> = [];
  for (const [name, range] of Object.entries(dependencies)) {
    const version = range.startsWith("workspace:") ? versions.get(name) : range;
    if (version != null) entries.push([name, version]);
    else if (!isDev) throw new Error(`${name} is not a packed package`);
  }
  return Object.fromEntries(entries);
}

function publishable(source: Manifest): Manifest {
  const manifest: Manifest = { name: source.name, version: source.version };
  for (const [field, value] of Object.entries(source)) {
    if (DROPPED.has(field)) continue;
    manifest[field] = DEPENDENCIES.has(field)
      ? resolved(value as Record<string, string>, field === "devDependencies")
      : value;
  }
  for (const field of ["exports", "imports", "bin"])
    if (source[field] != null) manifest[field] = compiled(source[field]);
  return manifest;
}

function buildSource(directory: string): string {
  const dist = path.join(directory, "dist");
  rmSync(dist, { recursive: true, force: true });
  run(
    path.join(root, "node_modules", ".bin", "svelte-package"),
    [
      "-i",
      "src",
      "-o",
      path.join("dist", "src"),
      "--tsconfig",
      path.join(root, "tsconfig.json"),
    ],
    directory,
  );
  const source = read(directory);
  const entries = source.files ?? [];
  for (const entry of entries)
    if (entry !== "src")
      cpSync(path.join(directory, entry), path.join(dist, entry), {
        recursive: true,
      });
  cpSync(path.join(root, "LICENSE"), path.join(dist, "LICENSE"));
  writeFileSync(
    path.join(dist, "package.json"),
    `${JSON.stringify(publishable(source), null, 2)}\n`,
  );
  return dist;
}

function pack(directory: string): void {
  const entries = read(directory).files ?? [];
  for (const entry of entries) {
    const file = path.join(directory, entry);
    if (!existsSync(file) && !SKIPPED.has(file))
      throw new Error(`${file} is missing from the package`);
  }
  const license = path.join(directory, "LICENSE");
  const isCopied = !existsSync(license);
  if (isCopied) cpSync(path.join(root, "LICENSE"), license);
  try {
    run("pnpm", ["pack", "--pack-destination", out], directory);
  } finally {
    if (isCopied) rmSync(license);
  }
}

if (!isForWindows) {
  run(
    "node",
    [
      "scripts/build-node.ts",
      "--release",
      ...BINDINGS.filter((name) => !PREBUILT.has(name)),
    ],
    root,
  );
  run(process.execPath, ["scripts/hermes.ts", "install"], root);
  await prepareFrameworks([
    "NativiumAudio",
    "NativiumGPU",
    "NativiumRecorder",
    "NativiumWasm",
  ]);
}
for (const compiler of COMPILERS)
  if (!existsSync(path.join(root, "packages", "cli", "hermesc", compiler)))
    throw new Error(
      `packages/cli/hermesc/${compiler} is missing; run pnpm hermes on a Mac`,
    );
const android = path.join(root, "hosts", "android");
rmSync(path.join(android, "maven"), { recursive: true, force: true });
forgetMovedBuild(android);
run(
  path.join(android, process.platform === "win32" ? "gradlew.bat" : "gradlew"),
  [
    "-p",
    android,
    "publishReleasePublicationToPackageRepository",
    "--no-daemon",
    "--quiet",
  ],
  root,
);
cpSync(
  path.join(android, "hermes", "com"),
  path.join(android, "maven", "com"),
  { recursive: true },
);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const directory of [
  ...SOURCES.map((directory) => buildSource(directory)),
  ...NATIVE,
])
  pack(directory);
