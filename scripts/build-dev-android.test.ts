import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");

it("takes the job's leased serial for the device it names, even when the host's emulator registry doesn't list that device", () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "dev-android-home-"));
  mkdirSync(path.join(home, ".config", "nativium"), { recursive: true });
  writeFileSync(
    path.join(home, ".config", "nativium", "emulators.json"),
    JSON.stringify({ ports: { "sn-android": 5584 } }),
  );
  const sdk = mkdtempSync(path.join(os.tmpdir(), "dev-android-sdk-"));
  mkdirSync(path.join(sdk, "platform-tools"));
  writeFileSync(
    path.join(sdk, "platform-tools", "adb"),
    '#!/bin/sh\necho "fake adb $*" >&2\nexit 3\n',
    { mode: 0o755 },
  );
  const { stderr } = spawnSync(
    process.execPath,
    ["scripts/build-dev-android.ts", "--device", "sn-android-2"],
    {
      cwd: root,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        HOME: home,
        ANDROID_HOME: sdk,
        ANDROID_SERIAL: "emulator-5582",
        SN_DEVICE: "sn-android-2",
      },
    },
  );
  expect(stderr).not.toMatch(/no emulator is named/);
  expect(stderr).toMatch(/fake adb -s emulator-5582 shell getprop/);
});
