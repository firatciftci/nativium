import { execFileSync } from "node:child_process";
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

const CLONE = /^sn-run-(\d+(?:-\d+)*)$/;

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

export function discardSimulator(udid: string): void {
  try {
    simctl(["shutdown", udid], 60);
  } catch {}
  try {
    simctl(["delete", udid], 60);
  } catch {}
}

export function sweepClones(
  simulators: Array<{ udid: string; name: string }>,
): void {
  for (const { udid, name } of simulators) {
    const pids = CLONE.exec(name)?.[1]?.split("-").map(Number);
    if (pids?.every((pid) => !isAlive(pid)) === true) discardSimulator(udid);
  }
}
