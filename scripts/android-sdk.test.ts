import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import {
  installPackages,
  missingPackages,
  sdkPackages,
} from "./android-sdk.ts";

function sdkWith(folders: Array<string>, sdkmanager: string): string {
  const sdk = mkdtempSync(path.join(os.tmpdir(), "android-sdk-"));
  for (const folder of folders)
    mkdirSync(path.join(sdk, folder), { recursive: true });
  const bin = path.join(sdk, "cmdline-tools", "latest", "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, "sdkmanager"), `#!/bin/sh\n${sdkmanager}\n`);
  chmodSync(path.join(bin, "sdkmanager"), 0o755);
  return sdk;
}

it("pins the platform and NDK the CLI builds with and the CMake the host library builds with", () => {
  expect(sdkPackages()).toEqual([
    "platforms;android-37.0",
    "ndk;30.0.16248370",
    "cmake;4.1.2",
  ]);
});

it("names only the pinned packages a host's SDK lacks", () => {
  const sdk = sdkWith(
    ["platforms/android-37.0", "ndk/30.0.16248370"],
    "exit 1",
  );
  expect(missingPackages(sdk)).toEqual(["cmake;4.1.2"]);
});

it("installs the missing packages with sdkmanager and never answers a license prompt", () => {
  const installed = sdkWith(
    [],
    String.raw`for p in "$@"; do case "$p" in --*) ;; *) mkdir -p "$(dirname "$0")/../../../$(echo "$p" | sed "s/;/\//; s/android-37/android-37/")" ;; esac; done`,
  );
  expect(installPackages(installed)).toEqual([]);
  const prompted = sdkWith(
    [],
    'echo "License android-sdk-preview-license:"; echo "Accept? (y/N): "; read answer; [ "$answer" = y ] && exit 0; echo "Skipping following packages as the license is not accepted"; exit 1',
  );
  expect(() => installPackages(prompted)).toThrow(
    /android-sdk-preview-license.*owner/s,
  );
});
