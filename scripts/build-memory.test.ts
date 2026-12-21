import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import {
  androidBuild,
  androidPhases,
  emulatorFootprint,
  gradleEnvironment,
  phasePeak,
  recordEmulatorPeak,
} from "./build-memory.ts";

it("sizes each build phase from the whole grant when the emulator isn't booted yet: the Gradle and Kotlin heaps and workers for Gradle, the cargo jobs for cargo", () => {
  expect(androidBuild({ grant: 6400, emulator: 0, cpus: 24 })).toEqual({
    gradle: 1792,
    kotlin: 1408,
    workers: 2,
    cargoJobs: 23,
    peak: 6300,
  });
  expect(androidBuild({ grant: 20_000, emulator: 0, cpus: 24 })).toEqual({
    gradle: 2048,
    kotlin: 1536,
    workers: 4,
    cargoJobs: 24,
    peak: 6450,
  });
  expect(androidBuild({ grant: 6400, emulator: 0, cpus: 2 }).cargoJobs).toBe(2);
});

it("falls back to the smallest heaps that complete a build when a booted emulator leaves too little, and says how far over the grant that peaks", () => {
  expect(androidBuild({ grant: 6400, emulator: 5200, cpus: 24 })).toEqual({
    gradle: 768,
    kotlin: 512,
    workers: 1,
    cargoJobs: 1,
    peak: 8900,
  });
});

const MEASURED = {
  engine: 1808,
  cargo: 2923,
  gradle: 4215,
  boot: 5150,
  suite: 1458,
};

it("builds before it boots the emulator, so the build and the emulator never hold memory at once, and a plan that boots first goes over the grant", () => {
  expect(androidPhases()).toEqual([
    "engine",
    "cargo",
    "gradle",
    "boot",
    "suite",
  ]);
  expect(phasePeak(androidPhases(), MEASURED)).toBe(6608);
  expect(phasePeak(androidPhases(), MEASURED)).toBeLessThanOrEqual(7300);
  expect(phasePeak(androidPhases("boot-first"), MEASURED)).toBe(9365);
  expect(phasePeak(androidPhases("boot-first"), MEASURED)).toBeGreaterThan(
    7300,
  );
});

it("hands the heaps to Gradle through GRADLE_OPTS, Kotlin's inside the Gradle daemon's arguments, and the cargo jobs through CARGO_BUILD_JOBS, with a single-use Gradle daemon that exits before the suite runs beside the emulator", () => {
  expect(
    gradleEnvironment({
      gradle: 1024,
      kotlin: 512,
      workers: 2,
      cargoJobs: 3,
      peak: 0,
    }),
  ).toEqual({
    GRADLE_OPTS:
      '"-Dorg.gradle.jvmargs=-Xmx1024m -Dfile.encoding=UTF-8 -Dkotlin.daemon.jvm.options=-Xmx512m" -Dorg.gradle.workers.max=2 -Dorg.gradle.daemon=false',
    CARGO_BUILD_JOBS: "3",
  });
});

it("measures an emulator's footprint as the larger of its resident memory now and the most it has held in a job on this host, and records the most", () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "build-memory-"));
  const peaks = path.join(folder, "emulator-peaks.json");
  const listing = [
    " 3840000 /sdk/emulator/qemu/linux-x86_64/qemu-system-x86_64 -avd sn-android -port 5584 -read-only",
    " 2048000 /sdk/emulator/qemu/linux-x86_64/qemu-system-x86_64 -avd sn-android-2 -port 5586",
    "  512000 /sdk/emulator/qemu/linux-x86_64/qemu-system-x86_64-headless -port 5584 -memory 2048",
    "  100000 node scripts/device-run.ts -port 5584",
  ].join("\n");
  expect(emulatorFootprint("sn-android", "emulator-5584", listing, peaks)).toBe(
    4250,
  );
  expect(emulatorFootprint("sn-pixel-6a", "PHONE1", listing, peaks)).toBe(0);
  recordEmulatorPeak(
    "sn-android",
    "emulator-5584",
    " 5222400 qemu-system-x86_64 -avd sn-android -port 5584",
    peaks,
  );
  recordEmulatorPeak("sn-android", "emulator-5584", listing, peaks);
  expect(emulatorFootprint("sn-android", "emulator-5584", listing, peaks)).toBe(
    5100,
  );
  expect(emulatorFootprint("sn-android", "emulator-5584", "", peaks)).toBe(
    5100,
  );
});
