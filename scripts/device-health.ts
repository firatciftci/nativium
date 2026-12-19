import { execFileSync } from "node:child_process";
import process from "node:process";
import { adbPath } from "./adb.ts";
import { InfraError } from "./infra.ts";

export type Read = (command: string, args: Array<string>) => string;

function readCommand(command: string, args: Array<string>): string {
  return execFileSync(command === "adb" ? adbPath() : command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 20_000,
  });
}

function firstLine(error: unknown): string {
  const { stderr } = error as { stderr?: unknown };
  return (
    String(stderr ?? error)
      .trim()
      .split("\n", 1)[0] ?? ""
  );
}

function simulatorState(udid: string, read: Read): string {
  try {
    const { devices } = JSON.parse(
      read("xcrun", ["simctl", "list", "devices", "-j"]),
    ) as { devices: Record<string, Array<{ udid: string; state: string }>> };
    return (
      Object.values(devices)
        .flat()
        .find((device) => device.udid === udid)?.state ?? "missing from simctl"
    );
  } catch (error) {
    return `unknown (${firstLine(error)})`;
  }
}

function emulatorState(serial: string, read: Read): string {
  try {
    return read("adb", ["-s", serial, "get-state"]).trim();
  } catch (error) {
    return firstLine(error);
  }
}

export function deviceLoss(
  env: NodeJS.ProcessEnv,
  read: Read = readCommand,
): string | null {
  const name = env.SN_DEVICE ?? "the device";
  const udid = env.SN_SIMULATOR_UDID;
  if (udid != null) {
    const state = simulatorState(udid, read);
    return state === "Booted"
      ? null
      : `${name} (simulator ${udid}) went away: its state is ${state}`;
  }
  const serial = env.ANDROID_SERIAL;
  if (serial == null) return null;
  const state = emulatorState(serial, read);
  return state === "device"
    ? null
    : `${name} (${serial}) went away: adb get-state says ${state === "" ? "nothing" : state}`;
}

export function infra(message: string): InfraError {
  process.stderr.write(`InfraError: ${message}\n`);
  return new InfraError(message);
}

const losses: Array<InfraError> = [];

export function knownLoss(): InfraError | null {
  return losses[0] ?? null;
}

export function lossDuring(
  what: string,
  env: NodeJS.ProcessEnv = process.env,
  read: Read = readCommand,
): InfraError | null {
  const known = knownLoss();
  if (known != null) return known;
  const lost = deviceLoss(env, read);
  if (lost == null) return null;
  losses.push(infra(`${lost} during ${what}`));
  return knownLoss();
}
