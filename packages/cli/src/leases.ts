import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { env } from "node:process";

const CLONE = /^sn-run-.*-job-(\d+)$/;
const SIMULATOR = /^[\dA-F]{8}(?:-[\dA-F]{4}){3}-[\dA-F]{12}$/i;
const UNIT = /^emu-(.+)\.env$/;

function registry(file: string): Record<string, unknown> {
  const location = path.join(homedir(), ".config", "nativium", file);
  return existsSync(location)
    ? (JSON.parse(readFileSync(location, "utf8")) as Record<string, unknown>)
    : {};
}

export function unitSerials(home = homedir()): Map<string, string> {
  const folder = path.join(home, ".config", "nativium");
  const serials = new Map<string, string>();
  const files = existsSync(folder)
    ? readdirSync(folder).toSorted((a, b) => a.localeCompare(b))
    : [];
  for (const file of files) {
    const name = UNIT.exec(file)?.[1];
    if (name == null) continue;
    const unit = readFileSync(path.join(folder, file), "utf8");
    const port = [...unit.matchAll(/^PORT=(\d+)$/gm)].at(-1)?.[1];
    if (port != null) serials.set(name, `emulator-${port}`);
  }
  return serials;
}

function claims(): Array<readonly [serial: string, name: string]> {
  const { ports = {} } = registry("emulators.json") as {
    ports?: Record<string, number>;
  };
  return [
    ...Object.entries(ports).map(
      ([name, port]) => [`emulator-${port}`, name] as const,
    ),
    ...[...unitSerials()].map(([name, serial]) => [serial, name] as const),
  ];
}

export function emulatorNames(): Map<string, string> {
  return new Map(claims());
}

function isSchedulerHost(): boolean {
  return existsSync(path.join(homedir(), ".local/share/nativium/scheduler"));
}

function sharedEmulator(serial: string, named: () => string): string | null {
  const claimed = claims();
  const names = new Set(
    claimed.filter(([id]) => id === serial).map(([, name]) => name),
  );
  const [name] = names;
  if (name == null) {
    if (!isSchedulerHost()) return null;
    const avd = named();
    if (avd !== "" && avd !== serial && !avd.startsWith("sn-")) return null;
    throw new Error(
      `${serial} may be a shared emulator, and nothing in ~/.config/nativium says which: its AVD name (${JSON.stringify(avd)}) can't, since several emulators run one AVD; name its port in emu-<name>.env or emulators.json`,
    );
  }
  const serials = new Set(
    claimed.filter(([, other]) => other === name).map(([id]) => id),
  );
  if (names.size > 1 || serials.size > 1)
    throw new Error(
      `~/.config/nativium names ${serial} ambiguously (${claimed
        .filter(([id, other]) => id === serial || other === name)
        .map(([id, other]) => `${other} is ${id}`)
        .join(", ")}), so no lease can be checked for it`,
    );
  return name;
}

function sharedName(id: string, named?: () => string): string | null {
  if (id.startsWith("emulator-"))
    return sharedEmulator(id, named ?? (() => ""));
  const phones = registry("phones.json") as Record<string, { id?: string }>;
  const phone = Object.keys(phones).find((name) => phones[name]?.id === id);
  if (phone != null) return phone;
  if (named == null || !isSchedulerHost()) return null;
  const name = named();
  if (name === "")
    throw new Error(
      `no simulator here has the id ${id}, so no lease can be checked for it`,
    );
  return name.startsWith("sn-") ? name : null;
}

function isHeld(id: string, name: string): boolean {
  const job = CLONE.exec(name)?.[1];
  if (job != null) return job === env.NATIVIUM_SCHEDULER_JOB;
  return (
    !SIMULATOR.test(id) &&
    (env.NATIVIUM_SCHEDULER_DEVICES ?? "").split(" ").includes(name)
  );
}

export function requireLease(id: string, named?: () => string): void {
  const name = sharedName(id, named);
  if (name == null || isHeld(id, name)) return;
  throw new Error(
    `${name} (${id}) is shared through the scheduler and this process holds no lease for it: run a suite with pnpm device, or any other command in a device job, as node scripts/device-run.ts run --on <device> -- <command>`,
  );
}
