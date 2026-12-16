import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adb, emulator } from "./adb.ts";

const sdks: Array<string> = [];

beforeEach(() => {
  const sdk = mkdtempSync(path.join(os.tmpdir(), "nativium-adb-"));
  sdks.push(sdk);
  mkdirSync(path.join(sdk, "platform-tools"));
  const fake = path.join(sdk, "platform-tools", "adb");
  writeFileSync(
    fake,
    [
      "#!/bin/sh",
      'if [ "$4" = "getprop" ] && [ "$5" = "ro.kernel.qemu" ]; then',
      '  case "$2" in emulator-*) echo 1 ;; *) echo ;; esac',
      "  exit 0",
      "fi",
      'echo "ran $*"',
    ].join("\n"),
  );
  chmodSync(fake, 0o755);
  vi.stubEnv("ANDROID_HOME", sdk);
  vi.stubEnv("ANDROID_SERIAL", undefined);
  vi.stubEnv("SN_DEVICE", undefined);
  vi.stubEnv("npm_lifecycle_event", undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  for (const sdk of sdks.splice(0))
    rmSync(sdk, { recursive: true, force: true });
});

describe.skipIf(process.platform === "win32")("adb", () => {
  it("runs adb against an emulator", () => {
    expect(adb("emulator-5584", ["shell", "true"]).trim()).toBe(
      "ran -s emulator-5584 shell true",
    );
  });

  it("refuses a physical device", () => {
    expect(() => adb("26101JEGR03178", ["install", "app.apk"])).toThrow(
      "26101JEGR03178 is a physical device",
    );
    expect(() => emulator("26101JEGR03178")).toThrow("physical device");
  });

  it("refuses to guess a device without a serial", () => {
    expect(() => emulator()).toThrow("no Android serial");
  });

  it.each(["push:check", "verify:device"])(
    "lets the owner's %s use a phone, but not a leased run",
    (command) => {
      vi.stubEnv("npm_lifecycle_event", command);
      expect(emulator("26101JEGR03178")).toBe("26101JEGR03178");
      vi.stubEnv("SN_DEVICE", "sn-android");
      expect(() => emulator("26101JEGR03178")).toThrow("physical device");
    },
  );
});
