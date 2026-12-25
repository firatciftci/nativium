import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { expect, it, vi } from "vitest";
import { bootLocal, localEmulator, simulatorName } from "./device-prep.ts";
import { InfraError } from "./infra.ts";

it("finds an emulator this host boots with its own systemd unit by the port its unit's file names", () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "emu-home-"));
  mkdirSync(path.join(home, ".config/nativium"), { recursive: true });
  writeFileSync(
    path.join(home, ".config/nativium/emu-sn-android-2.env"),
    "PORT=5582\n",
  );
  expect(localEmulator("sn-android-2", home)).toEqual({
    serial: "emulator-5582",
    start: ["systemctl", "--user", "start", "nativium-emu@sn-android-2"],
    stop: `XDG_RUNTIME_DIR="\${XDG_RUNTIME_DIR:-/run/user/$(id -u)}" systemctl --user stop nativium-emu@sn-android-2`,
  });
  expect(localEmulator("sn-android", home)).toBeNull();
});

it("starts and stops the build Mac's emulator with that Mac's own script, on the port its file names", () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "emu-home-"));
  mkdirSync(path.join(home, ".config/nativium"), { recursive: true });
  writeFileSync(
    path.join(home, ".config/nativium/emu-sn-android-serok.env"),
    "PORT=5676\n",
  );
  const script = path.join(home, ".local/bin/sn-emu-run");
  expect(localEmulator("sn-android-serok", home)).toEqual({
    serial: "emulator-5676",
    start: [script, "start", "sn-android-serok"],
    stop: `'${script}' stop sn-android-serok`,
  });
});

it("ends as infrastructure when the emulator's unit won't start, quoting what the start command said", async () => {
  const failed = bootLocal("sn-android", "emulator-5998", {
    start: ["sh", "-c", "echo 'Failed to connect to bus' >&2; exit 1"],
    stop: "true",
  });
  await expect(failed).rejects.toThrow(InfraError);
  await expect(failed).rejects.toThrow(
    "sn-android's emulator didn't start: sh -c",
  );
  await expect(failed).rejects.toThrow("Failed to connect to bus");
});

it("starts the emulator's unit on the user's own bus even when the job's environment names none", async () => {
  vi.stubEnv("XDG_RUNTIME_DIR", undefined);
  try {
    await expect(
      bootLocal("sn-android", "emulator-5998", {
        start: ["sh", "-c", 'echo "bus $XDG_RUNTIME_DIR" >&2; exit 1'],
        stop: "true",
      }),
    ).rejects.toThrow(`bus /run/user/${process.getuid?.() ?? 0}`);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("names a leased simulator by the name simctl lists for its clone, whatever suffix the clone carries, and fails as infrastructure for a clone that's gone", () => {
  const all = [
    { udid: "A", name: "sn-ios" },
    { udid: "B", name: "sn-run-42-job-7" },
  ];
  expect(simulatorName("B", all)).toBe("sn-run-42-job-7");
  expect(() => simulatorName("C", all)).toThrow("isn't listed by simctl");
});
