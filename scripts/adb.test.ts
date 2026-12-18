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
import { adb, avdSerial, emulator, phone } from "./adb.ts";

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
      'if [ "$1" = "devices" ]; then',
      String.raw`  printf 'List of devices attached\nemulator-5584\tdevice\nemulator-5582\tdevice\nemulator-5580\tdevice\n26101JEGR03178\tdevice\n'`,
      "  exit 0",
      "fi",
      'if [ "$3" = "emu" ]; then',
      '  case "$2" in emulator-5580) echo sn-android-28 ;; *) echo sn-android ;; esac',
      "  echo OK",
      "  exit 0",
      "fi",
      'if [ "$4" = "getprop" ] && [ "$5" = "ro.kernel.qemu" ]; then',
      '  case "$2" in emulator-*) echo 1 ;; *) echo ;; esac',
      "  exit 0",
      "fi",
      'if [ "$3" = "wait-for-device" ]; then touch "$0.back"; exit 0; fi',
      'if [ "$4" = "flaky" ] && [ ! -f "$0.back" ]; then echo "error: device offline" >&2; exit 1; fi',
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

  it("waits for a dropped emulator to come back and retries once", () => {
    expect(adb("emulator-5584", ["shell", "flaky"]).trim()).toBe(
      "ran -s emulator-5584 shell flaky",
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

  it("finds an emulator by its exact AVD name, and only when one runs it", () => {
    expect(avdSerial("sn-android-28")).toBe("emulator-5580");
    expect(avdSerial("sn-android-2")).toBeNull();
    expect(() => avdSerial("sn-android")).toThrow(
      "2 emulators run the AVD sn-android (emulator-5584, emulator-5582)",
    );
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

  it("lets a perf script use only the connected phone it names", () => {
    expect(() => phone("33151JEGR32228")).toThrow(
      "no connected device has the serial 33151JEGR32228",
    );
    expect(phone("26101JEGR03178")).toBe("26101JEGR03178");
    expect(adb("26101JEGR03178", ["shell", "true"]).trim()).toBe(
      "ran -s 26101JEGR03178 shell true",
    );
  });
});
