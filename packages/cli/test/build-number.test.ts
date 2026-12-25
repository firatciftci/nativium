import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { afterEach, expect, it, vi } from "vitest";
import { build, buildNumber, checkVersion } from "nativium/internal/build";

const OPTIONS = {
  simulator: false,
  team: undefined,
  driver: false,
  debugKey: false,
  mode: undefined,
};

afterEach(() => {
  vi.restoreAllMocks();
});

it("gives every version it accepts a higher build number than the versions before it", () => {
  const versions = [
    "0.0.1",
    "0.0.999",
    "0.1.0",
    "1.0.0",
    "1.0.998",
    "1.0.999",
    "1.1.0",
    "1.999.999",
    "2.0.0",
    "2026.12.25",
    "2099.999.999",
  ];
  for (const version of versions) checkVersion(version, "android");
  const numbers = versions.map((version) => buildNumber(version));
  expect(new Set(numbers).size).toBe(versions.length);
  expect(numbers).toEqual(numbers.toSorted((a, b) => a - b));
  expect(numbers.at(-1)).toBeLessThanOrEqual(2_100_000_000);
});

it("refuses a version whose number would belong to another version", () => {
  for (const version of ["1.0.1000", "1.1000.0", "2026.1225.1"])
    for (const platform of ["ios", "android"] as const)
      expect(() => checkVersion(version, platform), version).toThrow(
        `version ${version} in package.json would get another version's build number`,
      );
});

it("applies Google Play's limit to Android only", () => {
  for (const version of ["2100.0.0", "20261225.1.0"]) {
    expect(() => checkVersion(version, "android"), version).toThrow(
      "Keep the major version at 2099 or below",
    );
    expect(() => checkVersion(version, "ios"), version).not.toThrow();
  }
});

it("checks the version before it bundles the app, and leaves no earlier Android build behind", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "sn-build-number-"));
  const outputs = path.join(root, "dist", "android");
  try {
    writeFileSync(
      path.join(root, "package.json"),
      JSON.stringify({ name: "app", version: "1.0.1000" }),
    );
    mkdirSync(outputs, { recursive: true });
    writeFileSync(path.join(outputs, "app.aab"), "signed with the debug key");
    vi.spyOn(process, "cwd").mockReturnValue(root);
    await expect(build("android", OPTIONS)).rejects.toThrow(
      "version 1.0.1000 in package.json",
    );
    expect(existsSync(outputs)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
