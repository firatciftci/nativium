import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { isPlanted, quote } from "./shared.ts";

export type Tool = (command: Array<string>) => Promise<string>;
export type Offer = { platform: string; count: number };

export const DEVICE_MEMORY: Record<string, number> = {
  android: 7300,
  ios: 4500,
};
export type Phone = {
  platform: "ios" | "android";
  id: string;
  idle: Array<string>;
};
export type Verdict = { fixed: Array<string>; failed: Array<string> };
type Check = {
  problem: () => Promise<string | null>;
  fix: () => Promise<void>;
};

const TEST_APP = /^(?:dev\.nativium|com\.example)\./;

export function parseOffers(option: string): Record<string, Offer> {
  const offers: Record<string, Offer> = {};
  for (const entry of option.split(",")) {
    if (entry === "") continue;
    const [name = "", rest = ""] = entry.split("=", 2);
    const [platform = "", count = "1"] = rest.split(":", 2);
    if (
      name === "" ||
      platform === "" ||
      Number.isNaN(Number(count)) ||
      Number(count) <= 0
    )
      throw new TypeError(
        `--devices takes name=platform:count entries, got ${entry}`,
      );
    offers[name] = { platform, count: Number(count) };
  }
  return offers;
}

export function parsePhones(text: string): Record<string, Phone> {
  const parsed = JSON.parse(text) as Record<
    string,
    Partial<Record<keyof Phone, unknown>>
  >;
  const phones: Record<string, Phone> = {};
  for (const [name, { platform, id, idle = [] }] of Object.entries(parsed)) {
    const isIdleValid =
      Array.isArray(idle) &&
      idle.every((part) => typeof part === "string") &&
      (idle.length === 0 || platform === "android");
    if (
      !isIdleValid ||
      typeof id !== "string" ||
      (platform !== "ios" && platform !== "android") ||
      !/^[\w-]+$/.test(id)
    )
      throw new TypeError(
        `phones.json maps a device name to {"platform": "ios" or "android", "id": its UDID or serial, "idle": adb arguments the worker runs against an idle Android phone}, and ${name} has ${JSON.stringify({ platform, id, idle })}`,
      );
    phones[name] = { platform, id, idle };
  }
  return phones;
}

const PAIRED =
  'const { result } = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")); process.exit(result.devices.some((device) => device.hardwareProperties?.udid === process.argv[2] && device.connectionProperties?.pairingState === "paired") ? 0 : 1)';

export function phoneCheck(name: string, phone: Phone, host: string): string {
  if (isPlanted("phone-check")) return ":";
  const missing = `phone ${name} (${phone.id}) on ${host}`;
  if (phone.platform === "android")
    return `${quote(adb())} devices | awk -v serial=${phone.id} '$1 == serial && $2 == "device" { found = 1 } END { exit !found }' || infra "${missing} isn't attached to adb as a device; reconnect it and allow USB debugging there, and never erase or update it to fix this"`;
  return `listed=$(mktemp) && xcrun devicectl list devices --json-output "$listed" > /dev/null 2>&1 && node -e '${PAIRED}' "$listed" ${phone.id}; paired=$?; rm -f "$listed"; [ $paired = 0 ] || infra "${missing} isn't paired in xcrun devicectl list devices; reconnect and trust it there, and never erase, unpair, or update it to fix this"`;
}

export function deviceMarker(line: string): string | null {
  const [platform = "", id = ""] = line.trim().split(/\s+/, 2);
  if (id === "" || platform === "app") return null;
  if (platform === "android") {
    const port = /^emulator-(\d+)$/.exec(id)?.[1];
    return port == null ? id : `-port ${port}`;
  }
  return id;
}

async function simulatorState(
  tool: Tool,
  udid: string,
): Promise<string | null> {
  const listed = await tool(["xcrun", "simctl", "list", "devices", "-j"]);
  const { devices } = JSON.parse(listed) as {
    devices: Record<string, Array<{ udid: string; state: string }>>;
  };
  for (const device of Object.values(devices).flat())
    if (device.udid === udid) return device.state;
  return null;
}

export function adb(): string {
  if (isPlanted("adb-on-path")) return "adb";
  const home = process.env.ANDROID_HOME;
  const candidates = [
    ...(home == null ? [] : [path.join(home, "platform-tools", "adb")]),
    path.join(
      os.homedir(),
      ".local",
      "share",
      "nativium",
      "android-sdk",
      "platform-tools",
      "adb",
    ),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? "adb";
}

async function isAttached(tool: Tool, serial: string): Promise<boolean> {
  const listed = await tool([adb(), "devices"]);
  return listed.split("\n").some((line) => line.trim() === `${serial}\tdevice`);
}

async function packages(tool: Tool, serial: string): Promise<Array<string>> {
  const listed = await tool([
    adb(),
    "-s",
    serial,
    "shell",
    "pm",
    "list",
    "packages",
  ]);
  return [...listed.matchAll(/^package:(\S+)$/gm)].map(([, id = ""]) => id);
}

export async function isOk(
  tool: Tool,
  command: Array<string>,
): Promise<boolean> {
  try {
    await tool(command);
    return true;
  } catch {
    return false;
  }
}

function simulatorCheck(tool: Tool, udid: string): Check {
  return {
    async problem() {
      const state = await simulatorState(tool, udid);
      return state == null
        ? null
        : `simulator ${udid} is still there (${state}), and a clone must be deleted when its job ends`;
    },
    async fix() {
      await isOk(tool, ["xcrun", "simctl", "shutdown", udid]);
      await tool(["xcrun", "simctl", "delete", udid]);
    },
  };
}

function emulatorCheck(tool: Tool, serial: string): Check {
  const leftovers = async (): Promise<Array<string>> => {
    if (!(await isAttached(tool, serial))) return [];
    const installed = await packages(tool, serial);
    return installed.filter((id) => TEST_APP.test(id));
  };
  return {
    async problem() {
      const left = await leftovers();
      return left.length === 0
        ? null
        : `${serial} still runs with ${left.join(", ")} installed, and an emulator must be stopped or reset when its job ends`;
    },
    async fix() {
      const left = await leftovers();
      for (const id of left) await tool([adb(), "-s", serial, "uninstall", id]);
    },
  };
}

function appCheck(
  tool: Tool,
  platform: string,
  device: string,
  app: string,
): Check {
  const isInstalled = async (): Promise<boolean> => {
    if (platform === "ios")
      return (
        (await simulatorState(tool, device)) != null &&
        isOk(tool, ["xcrun", "simctl", "get_app_container", device, app])
      );
    if (!(await isAttached(tool, device))) return false;
    const installed = await packages(tool, device);
    return installed.includes(app);
  };
  return {
    async problem() {
      return (await isInstalled())
        ? `${app} is still installed on ${device}, and a job's apps must be uninstalled when it ends`
        : null;
    },
    async fix() {
      await tool(
        platform === "ios"
          ? ["xcrun", "simctl", "uninstall", device, app]
          : [adb(), "-s", device, "uninstall", app],
      );
    },
  };
}

const NOTHING: Check = { problem: async () => null, fix: async () => {} };

function checkOf(tool: Tool, line: string, phones: Set<string>): Check {
  const [kind = "", first = "", second = "", third = ""] = line
    .trim()
    .split(/\s+/, 4);
  if (!isPlanted("phone-cleanup")) {
    if ((kind === "ios" || kind === "android") && phones.has(first))
      return NOTHING;
    if (kind === "app" && first === "ios" && phones.has(second)) return NOTHING;
  }
  if (kind === "ios" && first !== "") return simulatorCheck(tool, first);
  if (kind === "android" && first !== "") return emulatorCheck(tool, first);
  if (kind === "app" && third !== "" && ["ios", "android"].includes(first))
    return appCheck(tool, first, second, third);
  return {
    problem: async () =>
      `"${line}" names no device kind the worker can check (ios <udid>, android <serial>, or app ios|android <device> <app id>)`,
    fix: async () => {},
  };
}

function reason(error: unknown): string {
  return error instanceof Error
    ? (error.message.split("\n", 1)[0] ?? "")
    : String(error);
}

async function problemOf(check: Check): Promise<string | null> {
  try {
    return await check.problem();
  } catch (error) {
    return `its check failed: ${reason(error)}`;
  }
}

export async function verify(
  tool: Tool,
  lines: Array<string>,
  phones = new Set<string>(),
): Promise<Verdict> {
  const verdict: Verdict = { fixed: [], failed: [] };
  if (isPlanted("device-check")) return verdict;
  for (const line of lines) {
    if (line.trim() === "") continue;
    const check = checkOf(tool, line, phones);
    const found = await problemOf(check);
    if (found == null) continue;
    try {
      await check.fix();
    } catch {}
    const left = await problemOf(check);
    if (left == null) verdict.fixed.push(found);
    else verdict.failed.push(left);
  }
  return verdict;
}
