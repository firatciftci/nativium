import type { IosProject } from "@nativium/core/internal/specs";
import { execFileSync } from "node:child_process";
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
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { generateIosDevProject, generateIosProject, iosProject } from "#ios";
import { devStamp } from "#stamp";
import { lockSwiftPackages } from "#swift-packages";
import { bundleApp } from "nativium/internal/build";

const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "sn-swiftpm-")));
const app = await bundleApp(
  fileURLToPath(new URL("fixtures/platform-env", import.meta.url)),
  { outDir: path.join(folder, "out"), hasBytecode: false },
);

const bin = path.join(folder, "bin");
mkdirSync(bin);
writeFileSync(
  path.join(bin, "xcodebuild"),
  '#!/bin/sh\nexec /usr/bin/xcodebuild -IDEPackageSupportDisableManifestSandbox=YES "$@"\n',
  { mode: 0o755 },
);

beforeEach(() => {
  vi.stubEnv("PATH", `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

function git(directory: string, ...args: Array<string>): void {
  execFileSync(
    "git",
    ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
    { cwd: directory, stdio: "pipe" },
  );
}

function swiftPackage(directory: string, name: string): void {
  const sources = path.join(directory, "Sources", name);
  mkdirSync(sources, { recursive: true });
  writeFileSync(path.join(sources, `${name}.swift`), "");
  writeFileSync(
    path.join(directory, "Package.swift"),
    `// swift-tools-version: 6.2\nimport PackageDescription\n\nlet package = Package(\n  name: "${name}",\n  platforms: [.iOS(.v26)],\n  products: [.library(name: "${name}", targets: ["${name}"])],\n  targets: [.target(name: "${name}")]\n)\n`,
  );
}

function release(name: string, version: string): string {
  const directory = path.join(folder, "remotes", name);
  if (!existsSync(directory)) {
    swiftPackage(directory, name);
    git(directory, "init", "--quiet");
  }
  writeFileSync(path.join(directory, "VERSION"), version);
  git(directory, "add", "--all");
  git(directory, "commit", "--quiet", "--message", version);
  git(directory, "tag", version);
  return pathToFileURL(directory).href;
}

function appWith(root: string, urls: Record<string, string>) {
  return {
    ...app,
    root,
    linked: {
      ...app.linked,
      units: { ...app.linked.units, ios: [] },
      ios: {
        ...app.linked.ios,
        packages: Object.entries(urls).map(([product, url]) => ({
          url,
          from: "1.0.0",
          products: [product],
        })),
      },
    },
  };
}

function hostPackage() {
  const directory = path.join(folder, "host");
  if (!existsSync(directory)) swiftPackage(directory, "Nativium");
  return { directory, checkout: null, version: "0" };
}

function build(root: string, urls: Record<string, string>): string {
  const shell = appWith(root, urls);
  const host = hostPackage();
  const project = path.join(root, ".nativium", "ios");
  const spec: IosProject = iosProject(shell, host, project);
  generateIosProject(shell, host, project, spec);
  const didWrite = vi.spyOn(process.stdout, "write").mockReturnValue(true);
  lockSwiftPackages(shell, project, spec);
  const lines = didWrite.mock.calls.map(([line]) => String(line));
  didWrite.mockRestore();
  return lines.filter((line) => line.startsWith("Package.resolved")).join("");
}

function lockOf(root: string): string {
  return readFileSync(path.join(root, "Package.resolved"), "utf8");
}

it.runIf(process.platform === "darwin")(
  "builds an app with the Swift package versions in its Package.resolved while newer ones exist",
  () => {
    const Alpha = release("Alpha", "1.0.0");
    const first = path.join(folder, "first");
    expect(build(first, { Alpha })).toBe(
      "Package.resolved changed: alpha 1.0.0 (new)\n",
    );
    const lock = lockOf(first);
    release("Alpha", "1.1.0");
    const Beta = release("Beta", "1.0.0");

    expect(build(first, { Alpha })).toBe("");
    const second = path.join(folder, "elsewhere", "second");
    mkdirSync(second, { recursive: true });
    writeFileSync(path.join(second, "Package.resolved"), lock);
    expect(build(second, { Alpha })).toBe("");
    expect(lockOf(second)).toBe(lock);

    expect(build(second, { Alpha, Beta })).toBe(
      "Package.resolved changed: beta 1.0.0 (new)\n",
    );
    const both = lockOf(second);
    expect(build(second, { Alpha })).toBe("");
    expect(lockOf(second)).toBe(both);

    const kept = JSON.parse(both) as { pins: Array<{ identity: string }> };
    writeFileSync(
      path.join(second, "Package.resolved"),
      JSON.stringify({
        ...kept,
        pins: kept.pins.filter(({ identity }) => identity !== "alpha"),
      }),
    );
    expect(build(second, { Alpha, Beta })).toBe(
      "Package.resolved changed: alpha 1.1.0 (new)\n",
    );
    rmSync(path.join(first, "Package.resolved"));
    expect(build(first, { Alpha })).toBe(
      "Package.resolved changed: alpha 1.1.0 (new)\n",
    );
    expect(lockOf(first)).toContain('"version": "1.1.0"');

    expect(build(path.join(folder, "none"), {})).toBe("");
    expect(existsSync(path.join(folder, "none", "Package.resolved"))).toBe(
      false,
    );
  },
);

it.runIf(process.platform === "darwin")(
  "rebuilds the dev app when a version in Package.resolved changes, and only then",
  () => {
    const Gamma = release("Gamma", "1.0.0");
    const root = path.join(folder, "dev");
    const shell = appWith(root, { Gamma });
    const linked = {
      ...shell.linked,
      packages: [
        {
          name: "app",
          directory: root,
          module: "App",
          namespace: "com.example.app",
          specs: [],
          ios: { packages: [], settings: {} },
          android: { dependencies: [], plugins: [], resources: [] },
        },
      ],
    };
    const project = path.join(root, ".nativium", "dev-ios");
    const wanted = (): string => devStamp("ios", linked, root);
    const built = (): string => {
      generateIosDevProject(
        { ...shell, linked, stamp: wanted() },
        hostPackage(),
        project,
      );
      return execFileSync(
        "plutil",
        [
          "-extract",
          "nativiumSourceStamp",
          "raw",
          path.join(project, "Generated/Targets", shell.product, "Info.plist"),
        ],
        { encoding: "utf8" },
      ).trim();
    };
    vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const first = built();
    expect(first).toBe(wanted());
    release("Gamma", "1.1.0");
    expect(built()).toBe(first);

    rmSync(path.join(root, "Package.resolved"));
    expect(wanted()).not.toBe(first);
    const second = built();
    expect(lockOf(root)).toContain('"version": "1.1.0"');
    expect(second).not.toBe(first);
    expect(second).toBe(wanted());
  },
);
