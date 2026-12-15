import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

export function simctl(args: Array<string>, seconds = 300): string {
  try {
    return execFileSync("xcrun", ["simctl", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: seconds * 1000,
      killSignal: "SIGKILL",
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    if ((error as { signal?: string }).signal === "SIGKILL")
      throw new Error(
        `xcrun simctl ${args.join(" ")} ran over ${seconds} s and was stopped`,
      );
    throw error;
  }
}

const CLONE = /^sn-run-(\d+)$/;
const clones = path.join(os.homedir(), ".cache", "nativium", "clones");

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: string }).code === "EPERM";
  }
}

export function cloneSimulator(golden: string, name: string): string {
  return simctl(["clone", golden, name], 120).trim();
}

export function holdClone(udid: string, pid: number): void {
  mkdirSync(clones, { recursive: true });
  writeFileSync(path.join(clones, udid), String(pid));
}

export function discardSimulator(udid: string): void {
  try {
    simctl(["shutdown", udid], 60);
  } catch {}
  try {
    simctl(["delete", udid], 60);
  } catch {}
  rmSync(path.join(clones, udid), { force: true });
}

function holder(udid: string): number {
  try {
    return Number(readFileSync(path.join(clones, udid), "utf8"));
  } catch {
    return 0;
  }
}

export function sweepClones(
  simulators: Array<{ udid: string; name: string }>,
): void {
  for (const { udid, name } of simulators) {
    const pid = CLONE.exec(name)?.[1];
    if (pid == null) continue;
    const child = holder(udid);
    if (!isAlive(Number(pid)) && (child === 0 || !isAlive(child)))
      discardSimulator(udid);
  }
}
