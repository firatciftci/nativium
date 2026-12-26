import { devShell } from "nativium/internal/build";
import { execFile, spawn } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { afterAll, expect, it } from "vitest";
import { platform } from "#core/platform";
import { bindingLicenses, notices } from "./licenses.ts";
import { bindingLinked, listedIn, unlisted } from "./linked.ts";
import { packPlan, read, root } from "./pack-sources.ts";
import { packedApp, packedCli, pinnedPnpm, run } from "./packed-app.ts";

const directory = realpathSync(
  mkdtempSync(path.join(tmpdir(), "sn-packed-app-")),
);
const execFileAsync = promisify(execFile);
const PAINTED = `performance.getEntriesByName("first-contentful-paint").length > 0 ? ["h1", "#greeting", "#inline"].map((selector) => document.querySelector(selector)?.textContent).join(" | ") : "not painted"`;

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

it("names pnpm's own error line when an install fails, never a bare exit status", () => {
  const project = mkdtempSync(path.join(directory, "broken-"));
  writeFileSync(
    path.join(project, "package.json"),
    `${JSON.stringify({ name: "broken", dependencies: { missing: `file:${path.join(project, "missing.tgz")}` } })}\n`,
  );
  expect(() => run("pnpm", ["--dir", project, "install", "--offline"])).toThrow(
    /pnpm --dir \S+ install --offline exited with 1\nstderr:\n[\s\S]*Could not install from "\S+missing\.tgz" as it does not exist/,
  );
});

it("refuses a pnpm other than the one package.json pins, naming both versions", () => {
  const bin = mkdtempSync(path.join(directory, "bin-"));
  writeFileSync(path.join(bin, "pnpm"), "#!/bin/sh\necho 12.6.0\n");
  chmodSync(path.join(bin, "pnpm"), 0o755);
  const saved = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${saved ?? ""}`;
  try {
    expect(() => pinnedPnpm()).toThrow(
      /^pnpm 12\.6\.0 runs here, but package\.json pins pnpm@\d+\.\d+\.\d+,/,
    );
  } finally {
    process.env.PATH = saved;
  }
  expect(() => pinnedPnpm()).not.toThrow();
});

it("packs only into a folder that holds nothing else, and a part of the packages never where the ones to publish go", () => {
  const release = path.join(root, "dist", "packages");
  const inTest = (name: string): string => path.join(directory, name);
  mkdirSync(inTest("earlier"));
  writeFileSync(inTest("earlier/a-1.0.0.tgz"), "");
  mkdirSync(inTest("other"));
  writeFileSync(inTest("other/notes.txt"), "");
  mkdirSync(inTest("nested/a.tgz"), { recursive: true });
  symlinkSync(release, inTest("release"));
  symlinkSync(path.join(root, "dist"), inTest("dist"));
  symlinkSync(root, inTest("checkout"));

  expect(packPlan([])).toEqual({ out: release, only: null });
  expect(packPlan([release])).toEqual({ out: release, only: null });
  for (const name of ["new", "new/folder", "earlier"]) {
    const out = inTest(name);
    expect(packPlan([out])).toEqual({ out, only: null });
    expect(packPlan([out, "--for=mac"])).toEqual({ out, only: "mac" });
    expect(packPlan(["--for=windows", out])).toEqual({ out, only: "windows" });
  }

  const isCaseless = process.platform !== "linux";
  for (const folder of [
    undefined,
    release,
    path.join(release, "mac"),
    inTest("release"),
    inTest("release/mac"),
    inTest("dist/packages"),
    ...(isCaseless ? [path.join(root, "dist", "Packages")] : []),
  ])
    expect(
      () => packPlan(["--for=mac", ...(folder == null ? [] : [folder])]),
      folder,
    ).toThrow(`needs a folder of its own, not ${release}`);
  for (const flags of [[], ["--for=mac"]])
    for (const folder of [
      root,
      path.dirname(root),
      path.join(root, "dist"),
      inTest("dist"),
      inTest("checkout"),
      path.parse(root).root,
      path.relative(process.cwd(), root) || ".",
      ...(isCaseless ? [root.toUpperCase()] : []),
    ])
      expect(() => packPlan([folder, ...flags]), folder).toThrow(
        /holds more than packages/,
      );
  for (const [name, held] of [
    ["other", "notes.txt"],
    ["nested", "a.tgz"],
  ] as const)
    expect(() => packPlan([inTest(name)])).toThrow(
      `holds ${held}, which no earlier pack wrote`,
    );
  for (const args of [["--for=linux", inTest("new")], ["--mac"], ["a", "b"]])
    expect(() => packPlan(args), args.join(" ")).toThrow("usage:");
});

it("lists everything this machine's binding links in its notices, and says what is missing", () => {
  const licenses = bindingLicenses(platform);
  const directory = path.join(root, "crates", "node", "npm", platform);
  const linked = bindingLinked(platform);
  const text = notices(licenses);
  for (const addon of ["nativium.node", "nativium-gpu.node"])
    expect(
      unlisted(listedIn(text), linked, path.join(directory, addon)),
    ).toEqual([]);
  expect(text).toContain("Additional IP Rights Grant (Patents)");
  expect(text).toMatch(
    /^Source code: https:\/\/crates\.io\/crates\/selectors\//m,
  );
  const dropped = new Set(["taffy", "wasmtime", "libwebp-sys", "libvpx"]);
  const rest = notices(licenses.filter(({ name }) => !dropped.has(name)));
  expect(
    unlisted(listedIn(rest), linked, null).map((name) => name.split(" ", 1)[0]),
  ).toEqual(["libvpx", "libwebp-sys", "taffy", "wasmtime"]);
  expect(() =>
    unlisted(listedIn(text), linked, path.join(root, "LICENSE")),
  ).toThrow("names no crate");
});

it("runs an app created from the packed packages, with a module installed from its tarball and one in its own folder, to its first frame", async () => {
  const project = packedApp(directory);
  const vite = path.join(directory, "dist", "vite");
  const { dependencies, bundleDependencies } = read(vite);
  const carried = bundleDependencies as Array<string>;
  expect(dependencies).toHaveProperty(["@formatjs/intl-localematcher"]);
  for (const name of carried)
    expect(
      read(path.join(vite, "node_modules", name)),
      `npm fetches no dependency of ${name}, because @nativium/vite carries it`,
    ).not.toHaveProperty("dependencies");
  const cli = packedCli(project);
  const { linked } = await devShell(project, "android");
  expect(
    linked.packages.map(({ name, namespace }) => [name, namespace]),
  ).toEqual([
    ["app", "com.example.clock"],
    ["greeter", "com.example.greeter"],
  ]);
  const child = spawn(
    process.execPath,
    [cli, "dev", "headless", "--port", "0"],
    { cwd: project, stdio: ["ignore", "pipe", "pipe"] },
  );
  try {
    const port = await new Promise<string>((resolve, reject) => {
      let output = "";
      for (const stream of [child.stdout, child.stderr])
        stream.on("data", (chunk: Uint8Array) => {
          output += String(chunk);
          const found = /Local:\s+http:\/\/localhost:(\d+)\//.exec(output);
          if (found?.[1] != null && output.includes("headless connected"))
            resolve(found[1]);
        });
      child.once("exit", (code) => {
        reject(new Error(`the dev server exited with ${code}:\n${output}`));
      });
    });
    let painted = "";
    for (let attempt = 0; attempt < 60; attempt++) {
      try {
        const { stdout } = await execFileAsync(
          process.execPath,
          [cli, "drive", "eval", PAINTED, "--on", "headless", "--port", port],
          { cwd: project, encoding: "utf8" },
        );
        painted = stdout.trim();
      } catch (error) {
        painted = String(error);
      }
      if (painted.startsWith(`"`) && painted !== `"not painted"`) break;
      await delay(500);
    }
    expect(painted).toBe(
      `"Welcome to Nativium | Hello, Ada, from the web | Hello, Bo, from the web"`,
    );
  } finally {
    child.kill();
  }
}, 300_000);
