import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { nativeSources } from "#cli/stamp";
import type { Listing } from "./device-keys.ts";
import { AREAS, globsOf, isCovered } from "./areas.ts";
import { keyOf, undeclared } from "./device-keys.ts";
import { appAreas, readsOf, SUITES } from "./device-suites.ts";

const root = path.resolve(import.meta.dirname, "..");

function uncovered(
  sources: Array<string>,
  globs: Array<string>,
): Array<string> {
  return sources.filter((source) => {
    const isFolder = statSync(path.join(root, source), {
      throwIfNoEntry: false,
    })?.isDirectory();
    return !isCovered(isFolder === true ? `${source}/x` : source, globs);
  });
}

it("names an area for each package, crate, app, framework, host, and tool, and refuses an unknown one", () => {
  expect(AREAS["packages/core"]).toEqual(["packages/core/**"]);
  expect(AREAS["crates/webrtc"]).toEqual(["crates/webrtc/**"]);
  expect(AREAS.global).toContain("pnpm-lock.yaml");
  expect(() => globsOf(["packages/nope"])).toThrow(/no area is named/);
});

it("declares every native build input of the dev app among the reads of every suite, since every suite runs the dev app", () => {
  for (const platform of ["ios", "android"] as const)
    for (const name of Object.keys(SUITES))
      expect(
        uncovered(nativeSources(platform), readsOf(name)),
        `${name} on ${platform}`,
      ).toEqual([]);
  expect(
    uncovered([...nativeSources("ios"), "tools/twins"], readsOf("text")),
  ).toEqual(["tools/twins"]);
});

it("declares the workspace packages an app depends on wherever the app runs, so the lab's UI package and a framework's integration are read", () => {
  expect(appAreas("apps/lab")).toContain("packages/ui");
  expect(appAreas("frameworks/svelte")).toContain("packages/svelte");
  expect(appAreas("frameworks/svelte")).not.toContain("packages/ui");
  expect(isCovered("packages/ui/ios/DialogView.swift", readsOf("webrtc"))).toBe(
    true,
  );
  expect(
    isCovered("packages/svelte/src/vite.ts", readsOf("a11y-apps", "svelte")),
  ).toBe(true);
  for (const name of Object.keys(SUITES))
    for (const file of ["AGENTS.md", "packages/create/src/create.ts"])
      expect(isCovered(file, readsOf(name)), `${name} reads ${file}`).toBe(
        true,
      );
});

function localImports(script: string): Array<string> {
  const found = new Set([script]);
  const pending = [script];
  while (pending.length > 0) {
    const file = pending.pop() ?? "";
    const text = readFileSync(path.join(root, file), "utf8");
    for (const [, specifier = ""] of text.matchAll(
      /^(?:import|export)[^"']*?from\s+["'](\.{1,2}\/[^"']+\.ts)["']/gm,
    )) {
      const imported = path.posix.join(path.posix.dirname(file), specifier);
      if (found.has(imported)) continue;
      found.add(imported);
      pending.push(imported);
    }
  }
  return [...found];
}

it("declares every module a suite's script imports, and the workspace packages the repository root depends on, among the suite's reads", () => {
  for (const [name, suite] of Object.entries(SUITES)) {
    const missing = localImports(suite.script).filter(
      (file) => !isCovered(file, readsOf(name)),
    );
    expect(missing, name).toEqual([]);
    expect(
      isCovered("packages/svelte/src/vite.ts", readsOf(name)),
      `${name} reads the svelte integration the root depends on`,
    ).toBe(true);
  }
});

it("leaves the CLI's tests out of every suite's inputs, since no file a suite reads imports them, and reports a suite that reads one", () => {
  const tests = "packages/cli/test/";
  const listing: Listing = [
    ["packages/cli/src/cli.ts", "1"],
    [`${tests}cli.test.ts`, "1"],
  ];
  const changed = (file: string): Listing =>
    listing.map(([name, blob]) => [name, name === file ? "2" : blob]);
  const folder = mkdtempSync(path.join(os.tmpdir(), "device-reads-"));
  writeFileSync(
    path.join(folder, "trace"),
    JSON.stringify({ kind: "read", path: `${tests}cli.test.ts` }),
  );
  const globs = Object.keys(SUITES).flatMap((suite) => [
    ...readsOf(suite),
    ...Object.values(SUITES[suite]?.units ?? {}).flat(),
  ]);
  for (const suite of Object.keys(SUITES)) {
    const keyed = (of: Listing): string =>
      keyOf(
        {
          suite,
          unit: "*",
          platform: "android",
          control: false,
          toolchain: {},
          env: {},
        },
        of,
      );
    expect(keyed(changed(`${tests}cli.test.ts`)), suite).toBe(keyed(listing));
    expect(keyed(changed("packages/cli/src/cli.ts"))).not.toBe(keyed(listing));
    expect(
      undeclared(suite, [], folder, new Set([`${tests}cli.test.ts`])),
    ).toEqual([`${tests}cli.test.ts`]);
  }
  rmSync(folder, { recursive: true });
  const importing = new Set<string>();
  const found = execFileSync(
    "git",
    [
      "grep",
      "-zoIE",
      `["'\`](#cli-test/|\\.{1,2}/[^"'\`]+)`,
      "--",
      ...["ts", "js", "mts", "mjs", "cts", "cjs", "tsx", "jsx"].map(
        (extension) => `*.${extension}`,
      ),
      "*.svelte",
      "*.vue",
      "*.astro",
    ],
    { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  );
  for (const line of found.split("\n")) {
    const [file = "", quoted = ""] = line.split("\0", 2);
    const specifier = quoted.slice(1);
    if (
      isCovered(file, globs) &&
      (specifier.startsWith("#") ||
        path.posix.join(path.posix.dirname(file), specifier).startsWith(tests))
    )
      importing.add(file);
  }
  expect([...importing]).toEqual([]);
});

it("covers a dotfile or a file in a dot folder under an area's folder", () => {
  expect(isCovered("hosts/android/.gitignore", ["hosts/android/**"])).toBe(
    true,
  );
  expect(isCovered("hosts/ios/.build/x.swift", ["hosts/ios/**"])).toBe(true);
  expect(isCovered("hosts/androidx/.gitignore", ["hosts/android/**"])).toBe(
    false,
  );
});
