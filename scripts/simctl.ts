import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { requireLease } from "#cli/leases";
import { InfraError } from "./infra.ts";

const QUIET = new Set(["bootstatus", "shutdown", "delete", "erase"]);

const UNLEASED = new Set(["list", "clone", "shutdown", "delete"]);
const UDID = /^[\dA-F]{8}(?:-[\dA-F]{4}){3}-[\dA-F]{12}$/i;
const allowed = new Set<string>();

function nameOf(udid: string): string {
  const { devices } = JSON.parse(simctl(["list", "devices", "-j"])) as {
    devices: Record<string, Array<{ name: string; udid: string }>>;
  };
  return (
    Object.values(devices)
      .flat()
      .find((device) => device.udid === udid.toUpperCase())?.name ?? ""
  );
}

export function leased<Udid extends string | undefined>(udid: Udid): Udid {
  if (udid == null || allowed.has(udid)) return udid;
  requireLease(udid, UDID.test(udid) ? () => nameOf(udid) : undefined);
  allowed.add(udid);
  return udid;
}

export function simctl(args: Array<string>, seconds = 300): string {
  const udid = args.find((arg) => UDID.test(arg));
  if (udid != null && !UNLEASED.has(args[0] ?? "")) leased(udid);
  for (let attempt = 1; ; attempt++) {
    try {
      return execFileSync("xcrun", ["simctl", ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: seconds * 1000,
        killSignal: "SIGKILL",
        maxBuffer: 64 * 1024 * 1024,
      });
    } catch (error) {
      failure(error, args, seconds, attempt);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);
      const clone = process.env.SN_SIMULATOR_UDID;
      const isBooted =
        clone != null && args.includes(clone) && !QUIET.has(args[0] ?? "");
      if (isBooted) simctl(["bootstatus", clone, "-b"], 300);
      process.stderr.write(
        `recovered: xcrun simctl ${args[0] ?? ""} lost ${process.env.SN_DEVICE ?? "the simulator"} (${
          String((error as { stderr?: unknown }).stderr ?? "")
            .trim()
            .split("\n", 1)[0]
        }); ${isBooted ? "booted it again and " : ""}retrying, attempt ${attempt + 1} of 3\n`,
      );
    }
  }
}

function failure(
  error: unknown,
  args: Array<string>,
  seconds: number,
  attempt: number,
): void {
  const { signal, stderr = "" } = error as { signal?: string; stderr?: string };
  const command = `xcrun simctl ${args.join(" ")}`;
  if (signal === "SIGKILL")
    throw new InfraError(`${command} ran over ${seconds} s and was stopped`);
  if (!isRecoverable(stderr)) throw error;
  if (attempt === 3)
    throw new InfraError(
      `${command} lost the simulator three times: ${stderr.trim()}`,
    );
}

function isRecoverable(stderr: string): boolean {
  return (
    stderr.includes("Connection interrupted") ||
    stderr.includes("current state: Shutdown")
  );
}

const CLONE = /^sn-run-(\d+)(?:-job-\d+)?$/;
const clones = path.join(os.homedir(), ".cache", "nativium", "clones");

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: string }).code === "EPERM";
  }
}

export function cloneName(name: string): string {
  const job = process.env.NATIVIUM_SCHEDULER_JOB;
  return job == null ? name : `${name}-job-${job}`;
}

export function cloneSimulator(golden: string, name: string): string {
  return simctl(["clone", golden, cloneName(name)], 120).trim();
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
