import type { NetworkInterfaceInfo } from "node:os";
import { X509Certificate } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { renderUnicodeCompact } from "uqr";
import type { Run } from "./devices.ts";

export const DEV_SCHEME = "nativium-dev";

const VIRTUAL =
  /^(?:utun|bridge|llw|awdl|anpi|ap|gif|stf|vmnet|vboxnet|docker|veth|br-|lo)/;

export function connectLink(server: string): string {
  return `${DEV_SCHEME}://connect?url=${encodeURIComponent(server)}`;
}

export function lanAddress(
  interfaces: Record<
    string,
    Array<NetworkInterfaceInfo> | undefined
  > = networkInterfaces(),
): string | null {
  const found: Array<{ name: string; address: string }> = [];
  for (const [name, addresses] of Object.entries(interfaces)) {
    if (VIRTUAL.test(name)) continue;
    const listed = addresses ?? [];
    for (const info of listed)
      if (
        info.family === "IPv4" &&
        !info.internal &&
        !info.address.startsWith("169.254.")
      )
        found.push({ name, address: info.address });
  }
  const wired = found.find(({ name }) => /^(?:en|eth|wl)/.test(name));
  return (wired ?? found[0])?.address ?? null;
}

export function onHost(origin: string, address: string): string {
  const url = new URL(origin);
  url.hostname = address;
  return url.href;
}

export function qrCode(text: string): string {
  return renderUnicodeCompact(text, { border: 1 });
}

export function phoneDevAppId(base: string, team: string): string {
  return `${base}.${team.toLowerCase()}`;
}

export async function developmentTeams(run: Run): Promise<Array<string>> {
  let pem: string;
  try {
    pem = await run("security", [
      "find-certificate",
      "-a",
      "-p",
      "-c",
      "Apple Development",
    ]);
  } catch {
    return [];
  }
  const teams = new Set<string>();
  const now = Date.now();
  const blocks =
    pem.match(
      /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g,
    ) ?? [];
  for (const block of blocks) {
    const certificate = new X509Certificate(block);
    if (Date.parse(certificate.validTo) < now) continue;
    const team = /^OU=([A-Z0-9]{10})$/m.exec(certificate.subject)?.[1];
    if (team != null) teams.add(team);
  }
  return [...teams].toSorted((a, b) => a.localeCompare(b));
}

export async function pickTeam(
  run: Run,
  given: string | undefined,
  configured: unknown,
): Promise<string> {
  if (given != null) return given;
  if (typeof configured === "string" && configured !== "") return configured;
  const teams = await developmentTeams(run);
  const [team] = teams;
  if (team != null && teams.length === 1) return team;
  throw new Error(
    teams.length === 0
      ? "a dev build for an iPhone is signed with your Apple development team, and the keychain has no Apple Development certificate; sign in to Xcode with your Apple ID (Xcode > Settings > Accounts, where a free personal team works), then pass --team <id>"
      : `the keychain has certificates for ${teams.length} Apple development teams (${teams.join(", ")}); pick one with --team`,
  );
}

type Installed = Record<string, { id: string; stamp: string }>;

function installedFile(root: string): string {
  return path.join(root, ".nativium", "phones.json");
}

function readInstalled(root: string): Installed {
  const file = installedFile(root);
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Installed;
  } catch {
    return {};
  }
}

export function recordInstall(
  root: string,
  udid: string,
  id: string,
  stamp: string,
): void {
  const installed = readInstalled(root);
  installed[udid] = { id, stamp };
  mkdirSync(path.dirname(installedFile(root)), { recursive: true });
  writeFileSync(installedFile(root), JSON.stringify(installed, null, 2));
}

export async function iphoneStamp(
  run: Run,
  root: string,
  udid: string,
  id: string,
): Promise<string> {
  const known = readInstalled(root)[udid];
  if (known?.id !== id) return "";
  try {
    const json = await run("xcrun", [
      "devicectl",
      "device",
      "info",
      "apps",
      "--device",
      udid,
      "--bundle-id",
      id,
      "-q",
      "--json-output",
      "-",
    ]);
    const { result } = JSON.parse(json) as {
      result?: { apps?: Array<{ bundleIdentifier?: string }> };
    };
    return result?.apps?.some((app) => app.bundleIdentifier === id) === true
      ? known.stamp
      : "";
  } catch {
    return "";
  }
}

export async function installOnIphone(
  run: Run,
  udid: string,
  app: string,
): Promise<void> {
  await run("xcrun", [
    "devicectl",
    "device",
    "install",
    "app",
    "--device",
    udid,
    app,
  ]);
}

export async function launchOnIphone(
  run: Run,
  udid: string,
  id: string,
  server: string,
  name: string,
): Promise<void> {
  await run("xcrun", [
    "devicectl",
    "device",
    "process",
    "launch",
    "--device",
    udid,
    "--terminate-existing",
    id,
    "--",
    "-nativiumServer",
    server,
    "-nativiumDevice",
    name,
  ]);
}
