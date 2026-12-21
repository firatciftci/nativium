import type { Buffer } from "node:buffer";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { NativePlatform } from "./hosts.ts";
import { emulatorNames, requireLease } from "./leases.ts";

export type Run = (command: string, args: Array<string>) => Promise<string>;

export type NativeDevice = {
  platform: NativePlatform;
  name: string;
  id: string;
  running: boolean;
  isPhone?: boolean;
};

export const PLATFORMS = ["ios", "android", "web", "headless"] as const;

export type Platform = (typeof PLATFORMS)[number];

const KIND: Record<NativePlatform, string> = {
  ios: "iOS simulator",
  android: "Android emulator",
};

type CoreDevice = {
  properties?: {
    connection?: { pairingState?: string };
    hardware?: { fidelity?: string; osPlatform?: string; udid?: string };
    state?: { name?: string };
  };
};

export function isPlatform(value: string): value is Platform {
  return (PLATFORMS as ReadonlyArray<string>).includes(value);
}

async function attempt(
  run: Run,
  command: string,
  args: Array<string>,
): Promise<string> {
  try {
    return await run(command, args);
  } catch {
    return "";
  }
}

async function simulators(run: Run): Promise<Array<NativeDevice>> {
  const json = await attempt(run, "xcrun", [
    "simctl",
    "list",
    "devices",
    "available",
    "-j",
  ]);
  if (json === "") return [];
  const { devices } = JSON.parse(json) as {
    devices: Record<
      string,
      Array<{ name: string; udid: string; state: string }>
    >;
  };
  return Object.values(devices)
    .flat()
    .map((device) => ({
      platform: "ios",
      name: device.name,
      id: device.udid,
      running: device.state === "Booted",
    }));
}

async function iphones(run: Run): Promise<Array<NativeDevice>> {
  const json = await attempt(run, "xcrun", [
    "devicectl",
    "list",
    "devices",
    "-q",
    "--omit-deprecated-fields-in-json",
    "--json-output",
    "-",
  ]);
  if (json === "") return [];
  const listed = JSON.parse(json) as {
    result?: { devices?: Array<CoreDevice> };
  };
  const phones: Array<NativeDevice> = [];
  const devices = listed.result?.devices ?? [];
  for (const { properties } of devices) {
    const hardware = properties?.hardware;
    const udid = hardware?.udid;
    if (
      udid == null ||
      hardware?.fidelity !== "physical" ||
      hardware.osPlatform !== "iOS" ||
      properties?.connection?.pairingState !== "paired"
    )
      continue;
    phones.push({
      platform: "ios",
      name: properties.state?.name ?? udid,
      id: udid,
      running: true,
      isPhone: true,
    });
  }
  return phones;
}

async function emulators(run: Run): Promise<Array<NativeDevice>> {
  const leased = emulatorNames();
  const list = await attempt(run, "adb", ["devices"]);
  const serials = list
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.split("\t"))
    .filter(([, state]) => state?.trim() === "device")
    .map(([serial = ""]) => serial);
  const names = new Map<string, string>();
  for (const serial of serials) {
    const lease = leased.get(serial);
    if (lease != null) {
      names.set(serial, lease);
      continue;
    }
    if (!serial.startsWith("emulator-")) {
      const model = await attempt(run, "adb", [
        "-s",
        serial,
        "shell",
        "getprop",
        "ro.product.model",
      ]);
      names.set(serial, model.trim());
      continue;
    }
    const output = await attempt(run, "adb", [
      "-s",
      serial,
      "emu",
      "avd",
      "name",
    ]);
    names.set(serial, output.split(/\r?\n/, 1)[0]?.trim() ?? "");
  }
  const isShared = (name: string): boolean =>
    [...names.values()].filter((other) => other === name).length > 1;
  return serials.map((serial) => {
    const name = names.get(serial) ?? "";
    return {
      platform: "android",
      name:
        leased.has(serial) || (name !== "" && !isShared(name)) ? name : serial,
      id: serial,
      running: true,
      ...(!serial.startsWith("emulator-") && { isPhone: true }),
    };
  });
}

export async function nativeDevices(
  run: Run,
  platforms: ReadonlyArray<NativePlatform> = ["ios", "android"],
): Promise<Array<NativeDevice>> {
  return [
    ...(platforms.includes("ios")
      ? [...(await simulators(run)), ...(await iphones(run))]
      : []),
    ...(platforms.includes("android") ? await emulators(run) : []),
  ];
}

function describe(device: NativeDevice): string {
  return device.name === device.id
    ? device.name
    : `${device.name} (${device.id})`;
}

function running(devices: Array<NativeDevice>): string {
  const names = devices
    .filter((device) => device.running)
    .map((device) => describe(device));
  return names.length === 0
    ? "nothing is running"
    : `running: ${names.join(", ")}`;
}

function match(devices: Array<NativeDevice>, on: string): NativeDevice | null {
  const found = devices.filter(
    (device) => device.id === on || device.name === on,
  );
  const live = found.filter((device) => device.running);
  const candidates = found.length > 1 && live.length > 0 ? live : found;
  const [first] = candidates;
  if (first == null) return null;
  if (candidates.length === 1) return first;
  throw new Error(
    `${candidates.length} devices match ${on} (${candidates.map((device) => device.id).join(", ")}); pick one by its ID with --on`,
  );
}

function pick(
  devices: Array<NativeDevice>,
  platform: NativePlatform,
): NativeDevice {
  const live = devices.filter(
    (device) =>
      device.platform === platform && device.running && device.isPhone !== true,
  );
  const [first] = live;
  if (first != null && live.length === 1) return first;
  throw new Error(
    live.length === 0
      ? `no ${KIND[platform]} is running; start one, or name one with --on`
      : `${live.length} ${KIND[platform]}s are running (${live.map((device) => describe(device)).join(", ")}); pick one with --on`,
  );
}

export function launches(
  devices: Array<NativeDevice>,
  platforms: ReadonlyArray<NativePlatform>,
  on: ReadonlyArray<string> = [],
): Array<NativeDevice> {
  const named = new Map<NativePlatform, NativeDevice>();
  for (const name of on) {
    const found = match(devices, name);
    if (found == null)
      throw new Error(
        `no simulator, emulator, or phone matches ${name}; ${running(devices)}`,
      );
    const other = named.get(found.platform);
    if (other != null && other.id !== found.id)
      throw new Error(
        `--on names two ${KIND[found.platform]}s (${describe(other)} and ${describe(found)}); pass --on once per platform`,
      );
    named.set(found.platform, found);
  }
  const wanted = new Set([...platforms, ...named.keys()]);
  const picked = [...wanted].map(
    (platform) => named.get(platform) ?? pick(devices, platform),
  );
  for (const { id, name } of picked) requireLease(id, () => name);
  return picked;
}

type Client = { name: string; platform: string; app?: string; id?: string };

export function client(
  connected: ReadonlyArray<Client>,
  target: string | undefined,
  apps: ReadonlyArray<string>,
): string | undefined {
  const named = connected.filter((device) => device.name === target);
  const candidates =
    named.length > 0
      ? named
      : connected.filter(
          (device) => target == null || device.platform === target,
        );
  const [first] = candidates;
  if (
    first == null ||
    candidates.length === 1 ||
    candidates.some(
      (device) =>
        device.name !== first.name || device.platform !== first.platform,
    )
  )
    return target;
  const own = candidates.filter(
    (device) => device.app != null && apps.includes(device.app),
  );
  return (own.length > 0 ? own : candidates).at(-1)?.id ?? target;
}

export async function targets(
  on: ReadonlyArray<string>,
  connected: ReadonlyArray<{ name: string; platform: string }>,
  run: Run,
): Promise<Array<string>> {
  const isKnown = (name: string): boolean =>
    isPlatform(name) || connected.some((device) => device.name === name);
  if (on.every((name) => isKnown(name))) return [...on];
  const devices = await nativeDevices(run);
  return on.map((name) =>
    isKnown(name) ? name : (match(devices, name)?.name ?? name),
  );
}

export async function screen(
  target: string | undefined,
  connected: ReadonlyArray<Client>,
  run: Run,
  capture: (command: string, args: Array<string>) => Promise<Buffer>,
): Promise<Buffer | null> {
  const named = connected.filter(
    (device) =>
      target == null ||
      device.id === target ||
      device.name === target ||
      device.platform === target,
  );
  const [device] = named;
  if (device == null || named.length > 1) return null;
  const { platform } = device;
  if (platform !== "ios" && platform !== "android") return null;
  const natives = await nativeDevices(run, [platform]);
  const local = natives.filter(
    (native) =>
      native.running && native.isPhone !== true && native.name === device.name,
  );
  const [native] = local;
  if (native == null || local.length > 1) return null;
  try {
    if (platform === "android")
      return await capture("adb", [
        "-s",
        native.id,
        "exec-out",
        "screencap",
        "-p",
      ]);
    const folder = mkdtempSync(path.join(tmpdir(), "nativium-"));
    try {
      const file = path.join(folder, "screen.png");
      await run("xcrun", [
        "simctl",
        "io",
        native.id,
        "screenshot",
        "--type=png",
        file,
      ]);
      return readFileSync(file);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  } catch {
    return null;
  }
}

export function startActivity(
  serial: string,
  component: string,
  extras: Record<string, string>,
): Array<string> {
  return [
    "-s",
    serial,
    "shell",
    "am",
    "start",
    "-S",
    "-n",
    component,
    ...Object.entries(extras).flatMap(([key, value]) => [
      "--es",
      key,
      `'${value.replaceAll("'", String.raw`'\''`)}'`,
    ]),
  ];
}
