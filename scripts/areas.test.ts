import { statSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { nativeSources } from "#cli/stamp";
import { AREAS, globsOf, isCovered } from "./areas.ts";
import { readsOf, SUITES } from "./device-suites.ts";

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
    uncovered([...nativeSources("ios"), "crates/webrtc"], readsOf("text")),
  ).toEqual(["crates/webrtc"]);
});
