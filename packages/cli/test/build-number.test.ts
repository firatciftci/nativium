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
import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import {
  build,
  buildNumber,
  bundleApp,
  checkBuildNumber,
  sharedNumber,
} from "nativium/internal/build";

const OPTIONS = {
  simulator: false,
  team: undefined,
  driver: false,
  debugKey: false,
  mode: undefined,
  buildNumber: undefined,
  sequence: undefined,
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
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
  const numbers = versions.map((version) => buildNumber(version, "android"));
  expect(new Set(numbers).size).toBe(versions.length);
  expect(numbers).toEqual(numbers.toSorted((a, b) => a - b));
  expect(numbers.at(-1)).toBeLessThanOrEqual(2_100_000_000);
});

it("refuses a version whose number would belong to another version", () => {
  for (const version of ["1.0.1000", "1.1000.0", "2026.1225.1"])
    for (const platform of ["ios", "android"] as const)
      expect(() => buildNumber(version, platform), version).toThrow(
        `version ${version} in package.json would get another version's build number`,
      );
});

it("applies Google Play's limit to Android only", () => {
  for (const version of ["2100.0.0", "20261225.1.0"]) {
    expect(() => buildNumber(version, "android"), version).toThrow(
      "Keep the major version at 2099 or below",
    );
    expect(() => buildNumber(version, "ios"), version).not.toThrow();
  }
});

it("takes a build number up to the highest that each store takes, and shows any other value", () => {
  for (const [value, shown] of [
    [0, "0"],
    [1.5, "1.5"],
    [2_100_000_001, "2100000001"],
    ["412", 'the string "412"'],
    [null, "not a number"],
  ] as const)
    expect(
      () => checkBuildNumber(value, "app.buildNumber", "android"),
      shown,
    ).toThrow(
      `app.buildNumber is ${shown}, but it must be a number: a whole one from 1 to 2100000000, the highest that Google Play takes`,
    );
  expect(checkBuildNumber(2_100_000_000, "app.buildNumber", "android")).toBe(
    2_100_000_000,
  );
  expect(checkBuildNumber(202_612_250_930, "app.buildNumber", "ios")).toBe(
    202_612_250_930,
  );
});

it("warns when a version with a suffix has the number of the version without it", () => {
  expect(sharedNumber("1.0.0", 1_000_000)).toBeNull();
  for (const version of ["1.0.0-beta.2", "1.0.0+2"]) {
    expect(sharedNumber(version, 1_000_000), version).toContain(
      `version ${version} has the build number 1000000, which 1.0.0 also gets`,
    );
    expect(sharedNumber(version, 1_000_001), version).toBeNull();
  }
});

it("takes the build number from the flag, then from the config, then from the version", async () => {
  const root = fileURLToPath(new URL("fixtures/build-number", import.meta.url));
  const out = mkdtempSync(path.join(tmpdir(), "sn-build-number-"));
  const bundled = async (chosen?: number): Promise<number> => {
    const app = await bundleApp(root, {
      outDir: out,
      hasBytecode: false,
      platform: "android",
      buildNumber: chosen,
    });
    return app.build;
  };
  try {
    await expect(bundled()).rejects.toThrow("version 1.0.1000 in package.json");
    vi.stubEnv("APP_BUILD_NUMBER", "412");
    await expect(bundled()).resolves.toBe(412);
    await expect(bundled(500)).resolves.toBe(500);
    vi.stubEnv("APP_BUILD_NUMBER", "four");
    await expect(bundled()).rejects.toThrow(
      "app.buildNumber is not a number, but it must be",
    );
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

it("refuses the flag before it bundles the app, and leaves no earlier Android build behind", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "sn-build-number-"));
  const outputs = path.join(root, "dist", "android");
  try {
    mkdirSync(outputs, { recursive: true });
    writeFileSync(path.join(outputs, "app.aab"), "signed with the debug key");
    vi.spyOn(process, "cwd").mockReturnValue(root);
    for (const buildNumber of ["1.0", "0x64", "1e9", "-1", ""])
      await expect(
        build("android", { ...OPTIONS, buildNumber }),
        buildNumber,
      ).rejects.toThrow(
        `--build-number takes only digits, such as 412, and not "${buildNumber}"`,
      );
    await expect(
      build("android", { ...OPTIONS, buildNumber: "2100000001" }),
    ).rejects.toThrow("--build-number is 2100000001, but it must be a number");
    expect(existsSync(outputs)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
