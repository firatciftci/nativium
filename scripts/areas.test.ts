import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { nativeSources } from "#cli/stamp";
import { AREAS, globsOf, isCovered } from "./areas.ts";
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

it("covers a folder's dotfiles with the folder's reads", () => {
  expect(isCovered("hosts/ios/.gitignore", ["hosts/ios/**"])).toBe(true);
  expect(isCovered("hosts/ios", ["hosts/ios/**"])).toBe(true);
  expect(isCovered("hosts/iosx/.gitignore", ["hosts/ios/**"])).toBe(false);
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
