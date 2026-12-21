import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const DRIVER = 300;
const GRADLE_OVERHEAD = 1600;
const KOTLIN_OVERHEAD = 520;
const RUSTC = 2700;
const CARGO_JOB = 150;
const GRADLE_WORKER = 500;
const GRADLE = { least: 768, most: 2048 };
const KOTLIN = { least: 512, most: 1536 };
const MOST_WORKERS = 4;

type AndroidBuild = {
  gradle: number;
  kotlin: number;
  workers: number;
  cargoJobs: number;
  peak: number;
};

export type Phase = "engine" | "cargo" | "gradle" | "boot" | "suite";

export function androidPhases(plant = ""): Array<Phase> {
  return plant.split(",").includes("boot-first")
    ? ["boot", "engine", "cargo", "gradle", "suite"]
    : ["engine", "cargo", "gradle", "boot", "suite"];
}

export function phasePeak(
  phases: Array<Phase>,
  footprints: Record<Phase, number>,
): number {
  let resident = 0;
  let peak = 0;
  for (const phase of phases) {
    peak = Math.max(peak, resident + footprints[phase]);
    if (phase === "boot") resident += footprints.boot;
  }
  return peak;
}

function floor128(value: number): number {
  return Math.floor(value / 128) * 128;
}

function clamp(value: number, least: number, most: number): number {
  return Math.min(Math.max(value, least), most);
}

export function androidBuild({
  grant,
  emulator,
  cpus,
}: {
  grant: number;
  emulator: number;
  cpus: number;
}): AndroidBuild {
  const fixed = emulator + DRIVER + GRADLE_OVERHEAD + KOTLIN_OVERHEAD;
  const room = grant - fixed - GRADLE.least - KOTLIN.least;
  const span = GRADLE.most - GRADLE.least + KOTLIN.most - KOTLIN.least;
  const extra = clamp((room * 3) / 4, 0, span);
  const gradle = floor128(
    GRADLE.least + (extra * (GRADLE.most - GRADLE.least)) / span,
  );
  const kotlin = floor128(
    KOTLIN.least + (extra * (KOTLIN.most - KOTLIN.least)) / span,
  );
  const gradlePeak = fixed + gradle + kotlin;
  const cargo = emulator + DRIVER + RUSTC;
  const cargoJobs = clamp(
    1 + Math.floor((grant - cargo) / CARGO_JOB),
    1,
    Math.max(cpus, 1),
  );
  return {
    gradle,
    kotlin,
    workers: clamp(
      1 + Math.floor((grant - gradlePeak) / GRADLE_WORKER),
      1,
      MOST_WORKERS,
    ),
    cargoJobs,
    peak: Math.max(gradlePeak, cargo + (cargoJobs - 1) * CARGO_JOB),
  };
}

export function gradleEnvironment(build: AndroidBuild): {
  GRADLE_OPTS: string;
  CARGO_BUILD_JOBS: string;
} {
  return {
    GRADLE_OPTS: `"-Dorg.gradle.jvmargs=-Xmx${build.gradle}m -Dfile.encoding=UTF-8 -Dkotlin.daemon.jvm.options=-Xmx${build.kotlin}m" -Dorg.gradle.workers.max=${build.workers} -Dorg.gradle.daemon=false`,
    CARGO_BUILD_JOBS: String(build.cargoJobs),
  };
}

const PEAKS = path.join(
  os.homedir(),
  ".cache",
  "nativium",
  "emulator-peaks.json",
);

function listing(): string {
  try {
    return execFileSync("ps", ["-axww", "-o", "rss=,args="], {
      encoding: "utf8",
    });
  } catch {
    return "";
  }
}

function residentNow(serial: string, processes: string): number {
  const port = /^emulator-(\d+)$/.exec(serial)?.[1];
  if (port == null) return 0;
  let kilobytes = 0;
  for (const line of processes.split("\n")) {
    const [rss = "", ...args] = line.trim().split(/\s+/);
    if (
      args[0]?.includes("qemu-system") === true &&
      args.includes(port) &&
      args[args.indexOf(port) - 1] === "-port"
    )
      kilobytes += Number(rss);
  }
  return Math.round(kilobytes / 1024);
}

function recordedPeaks(peaks: string): Record<string, number> {
  try {
    return JSON.parse(readFileSync(peaks, "utf8")) as Record<string, number>;
  } catch {
    return {};
  }
}

export function emulatorFootprint(
  name: string,
  serial: string,
  processes = listing(),
  peaks = PEAKS,
): number {
  if (!serial.startsWith("emulator-")) return 0;
  return Math.max(
    residentNow(serial, processes),
    recordedPeaks(peaks)[name] ?? 0,
  );
}

export function recordEmulatorPeak(
  name: string,
  serial: string,
  processes = listing(),
  peaks = PEAKS,
): void {
  const now = residentNow(serial, processes);
  const recorded = recordedPeaks(peaks);
  if (now <= (recorded[name] ?? 0)) return;
  mkdirSync(path.dirname(peaks), { recursive: true });
  writeFileSync(peaks, `${JSON.stringify({ ...recorded, [name]: now })}\n`);
}
