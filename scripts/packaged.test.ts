import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { didPackage } from "./packaged.ts";

function setup() {
  const root = mkdtempSync(path.join(os.tmpdir(), "nativium-packaged-"));
  const files = {
    library: path.join(root, "libcore.a"),
    header: path.join(root, "include", "core.h"),
    script: path.join(root, "ios-frameworks.ts"),
  };
  mkdirSync(path.dirname(files.header), { recursive: true });
  writeFileSync(files.library, "archive");
  writeFileSync(files.header, "header");
  writeFileSync(files.script, "script");
  const output = path.join(root, "Core.xcframework");
  const builds = { count: 0 };
  const build = () => {
    builds.count++;
    rmSync(output, { recursive: true, force: true });
    mkdirSync(path.join(output, "slice"), { recursive: true });
    writeFileSync(path.join(output, "Info.plist"), "plist");
    writeFileSync(path.join(output, "slice", "libcore.a"), "stripped");
  };
  const didRun = (notes = ["xcodebuild 27.3"]) =>
    didPackage(output, Object.values(files), notes, build);
  return { files, output, builds, didRun };
}

it("packages once, then skips while every input and the output are unchanged", () => {
  const { builds, didRun } = setup();
  expect(didRun()).toBe(true);
  expect(didRun()).toBe(false);
  expect(builds.count).toBe(1);
});

it("packages again after a planted change to a library, a header, the script, or a tool version", () => {
  const { files, didRun } = setup();
  didRun();
  for (const file of [files.library, files.header, files.script]) {
    writeFileSync(file, "planted");
    expect(didRun(), file).toBe(true);
    expect(didRun(), file).toBe(false);
  }
  expect(didRun(["xcodebuild 27.4"])).toBe(true);
});

it("packages again when a target's library is left out or put back, so a device job's one-target package never stands in for a full one", () => {
  const { files, output, builds } = setup();
  const didRun = (inputs: Array<string>) =>
    didPackage(output, inputs, ["xcodebuild 27.3"], () => {
      builds.count++;
      writeFileSync(output, inputs.join("\n"));
    });
  const every = [files.library, files.header];
  expect(didRun(every)).toBe(true);
  expect(didRun([files.library])).toBe(true);
  expect(didRun(every)).toBe(true);
  expect(didRun(every)).toBe(false);
  expect(builds.count).toBe(3);
});

it("packages again when a file inside the output is deleted or edited", () => {
  const { output, didRun } = setup();
  didRun();
  rmSync(path.join(output, "slice", "libcore.a"));
  expect(didRun()).toBe(true);
  writeFileSync(path.join(output, "Info.plist"), "edited");
  expect(didRun()).toBe(true);
  rmSync(output, { recursive: true });
  expect(didRun()).toBe(true);
});

it("never counts a build that failed partway as packaged", () => {
  const { files, output, didRun } = setup();
  didRun();
  writeFileSync(files.library, "planted");
  expect(() =>
    didPackage(output, Object.values(files), ["xcodebuild 27.3"], () => {
      writeFileSync(path.join(output, "Info.plist"), "partial");
      throw new Error("planted failure");
    }),
  ).toThrow("planted failure");
  writeFileSync(files.library, "archive");
  expect(didRun()).toBe(true);
});
