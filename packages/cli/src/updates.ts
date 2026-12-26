import type { AppOptions } from "@nativium/core/internal/build";
import type { Spec } from "@nativium/core/internal/specs";
import type { KeyObject } from "node:crypto";
import { byCodeUnit } from "@nativium/core/internal/output";
import { parseSpec } from "@nativium/core/internal/specs";
import { Buffer } from "node:buffer";
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign,
  verify,
} from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { App } from "./build.ts";
import type { NativePlatform } from "./hosts.ts";
import type { Linked } from "./link.ts";
import { isShipped } from "./hosts.ts";

export type BundleManifest = {
  app: string;
  platform: NativePlatform;
  channel: string;
  sequence: number;
  needs: Array<string>;
  files: Record<string, { hash: string; size: number }>;
  created: string;
};
export type Updates = {
  url: string;
  publicKeys: Array<string>;
  channel: string;
};

export function manifestName(platform: NativePlatform): string {
  return `${platform}.json`;
}

type Envelope = { format: number; manifest: string; signature: string };

export const BUNDLE_MANIFEST = "update.json";

const FORMAT = 1;
const PURPOSE = `nativium update ${FORMAT}\n`;
const MAX_MANIFEST = 4 * 1024 ** 2;
const MAX_FILE = 256 * 1024 ** 2;
const MAX_TOTAL = 1024 ** 3;
const DAY = 86_400;
const BYTECODE_VERSION_OFFSET = 8;
const SET_SEQUENCE = "set the update's number yourself with `--sequence`";

const require = createRequire(import.meta.url);

function sha256(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function coreSpecs(): Array<Spec> {
  const core = path.dirname(require.resolve("@nativium/core/package.json"));
  const specs: Array<Spec> = [];
  for (const folder of ["native", "web"]) {
    const directory = path.join(core, "src", folder);
    const names = readdirSync(directory).filter((name) =>
      name.endsWith(".native.ts"),
    );
    for (const name of names) {
      const file = path.join(directory, name);
      const spec = parseSpec(file, readFileSync(file, "utf8"));
      if (spec != null) specs.push(spec);
    }
  }
  return specs;
}

function engineVersion(): string {
  const core = path.dirname(require.resolve("@nativium/core/package.json"));
  const { version } = JSON.parse(
    readFileSync(path.join(core, "package.json"), "utf8"),
  ) as { version: string };
  const specs = coreSpecs().map((spec) => `${spec.name} ${spec.hash}`);
  return sha256([version, ...specs.toSorted(byCodeUnit)].join("\n"));
}

function bytecodeVersion(bundle: string): string {
  const code = path.join(bundle, "main.hbc");
  return existsSync(code)
    ? String(readFileSync(code).readUInt32LE(BYTECODE_VERSION_OFFSET))
    : "none";
}

export function needsOf(
  bundle: string,
  linked: Linked,
  settings: Array<string>,
): Array<string> {
  const specs = linked.packages.flatMap((item) =>
    item.specs.filter((entry) => entry.isUsed).map((entry) => entry.spec),
  );
  const needs = [
    `engine:${engineVersion()}`,
    `bytecode:${bytecodeVersion(bundle)}`,
    ...linked.families.map((family) => `family:${family}`),
    ...specs.map((spec) => `module:${spec.name}@${spec.hash}`),
    ...settings,
  ];
  return [...new Set(needs)].toSorted(byCodeUnit);
}

function filesOf(
  bundle: string,
  platform: NativePlatform,
  prefix = "",
): Array<string> {
  const found: Array<string> = [];
  const entries = readdirSync(path.join(bundle, prefix), {
    withFileTypes: true,
  }).toSorted((a, b) => byCodeUnit(a.name, b.name));
  for (const entry of entries) {
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) found.push(...filesOf(bundle, platform, relative));
    else if (
      relative !== BUNDLE_MANIFEST &&
      isShipped(bundle, relative, platform)
    )
      found.push(relative);
  }
  return found;
}

export function writeBundleManifest(
  { id, updates, sequence, linked }: App,
  platform: NativePlatform,
  bundle: string,
  settings: Array<string>,
): BundleManifest {
  const files: BundleManifest["files"] = {};
  for (const file of filesOf(bundle, platform)) {
    const bytes = readFileSync(path.join(bundle, file));
    files[file] = { hash: sha256(bytes), size: bytes.byteLength };
  }
  const manifest: BundleManifest = {
    app: id,
    platform,
    channel: updates?.channel ?? "production",
    sequence,
    needs: needsOf(bundle, linked, settings),
    files,
    created: new Date().toISOString(),
  };
  writeFileSync(path.join(bundle, BUNDLE_MANIFEST), JSON.stringify(manifest));
  return manifest;
}

export function publicKeyOf(privateKey: string): string {
  return createPublicKey(createPrivateKey(privateKey))
    .export({ type: "spki", format: "der" })
    .toString("base64");
}

function publicKey(text: string): KeyObject {
  return createPublicKey({
    key: Buffer.from(text, "base64"),
    format: "der",
    type: "spki",
  });
}

function isPublicKey(text: string): boolean {
  try {
    const key = publicKey(text);
    return (
      key.asymmetricKeyDetails?.namedCurve === "prime256v1" &&
      key.export({ type: "spki", format: "der" }).toString("base64") === text
    );
  } catch {
    return false;
  }
}

export function updatesOf(options: AppOptions["updates"]): Updates | null {
  if (options == null) return null;
  const { url, publicKeys, channel = "production" } = options;
  if (!Array.isArray(publicKeys) || publicKeys.length === 0)
    throw new Error(
      "updates.publicKeys in the app options has no key; list the public key that signs your updates, then a second one whose private key you keep offline",
    );
  for (const [index, key] of publicKeys.entries())
    if (!isPublicKey(key))
      throw new Error(
        `updates.publicKeys[${index}] in the app options isn't an ECDSA P-256 public key in base64 SPKI form`,
      );
  if (new Set(publicKeys).size < publicKeys.length)
    throw new Error("updates.publicKeys in the app options repeats a key");
  if (channel === "")
    throw new Error("updates.channel in the app options is empty");
  return { url, publicKeys, channel };
}

export function checkSize(manifest: BundleManifest): void {
  let total = 0;
  for (const [file, { size }] of Object.entries(manifest.files)) {
    if (size > MAX_FILE)
      throw new Error(
        `${file} is ${size} bytes, and a file in an update can have at most ${MAX_FILE} (256 MiB); serve it from your own server instead`,
      );
    total += size;
  }
  if (total > MAX_TOTAL)
    throw new Error(
      `the app's files are ${total} bytes in all, and an update can have at most ${MAX_TOTAL} (1 GiB)`,
    );
  if (Buffer.byteLength(JSON.stringify(manifest)) > MAX_MANIFEST)
    throw new Error("the update's list of files is over 4 MiB");
}

export function publishUpdate(
  bundle: string,
  updates: Updates | null,
  privateKey: string,
  out: string,
): BundleManifest {
  if (updates == null)
    throw new Error(
      "the app has no updates config; add updates: { url, publicKeys } to the app options of nativium() in vite.config",
    );
  if (!updates.publicKeys.includes(publicKeyOf(privateKey)))
    throw new Error(
      "the signing key doesn't match a key in updates.publicKeys in the app options",
    );
  const text = readFileSync(path.join(bundle, BUNDLE_MANIFEST), "utf8");
  const manifest = JSON.parse(text) as BundleManifest;
  checkSize(manifest);
  mkdirSync(path.join(out, "files"), { recursive: true });
  for (const [file, { hash }] of Object.entries(manifest.files))
    copyFileSync(path.join(bundle, file), path.join(out, "files", hash));
  const envelope: Envelope = {
    format: FORMAT,
    manifest: text,
    signature: sign(
      "sha256",
      Buffer.from(PURPOSE + text),
      createPrivateKey(privateKey),
    ).toString("base64"),
  };
  writeFileSync(
    path.join(out, manifestName(manifest.platform)),
    JSON.stringify(envelope),
  );
  return manifest;
}

export function signerOf(
  { manifest, signature }: Pick<Envelope, "manifest" | "signature">,
  publicKeys: Array<string>,
): number {
  return publicKeys.findIndex((key) =>
    verify(
      "sha256",
      Buffer.from(PURPOSE + manifest),
      publicKey(key),
      Buffer.from(signature, "base64"),
    ),
  );
}

type Published = { time: number | null; sequence: number; signer: number };

async function published(
  { url, publicKeys, channel }: Updates,
  app: string,
  platform: NativePlatform,
): Promise<Published> {
  const file = new URL(
    manifestName(platform),
    url.endsWith("/") ? url : `${url}/`,
  );
  const response = await fetch(file, {
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status >= 500)
    throw new Error(`${file.href} answered ${response.status}`);
  const date = Date.parse(response.headers.get("date") ?? "");
  const age = Number(response.headers.get("age") ?? 0);
  const time = Number.isNaN(date)
    ? null
    : Math.floor(date / 1000) + (Number.isSafeInteger(age) ? age : 0);
  const none = { time, sequence: 0, signer: -1 };
  if (!response.ok) return none;
  try {
    const envelope = (await response.json()) as Envelope;
    const signer = signerOf(envelope, publicKeys);
    const last = JSON.parse(envelope.manifest) as BundleManifest;
    return signer !== -1 &&
      last.app === app &&
      last.platform === platform &&
      last.channel === channel
      ? { time, sequence: last.sequence, signer }
      : none;
  } catch {
    return none;
  }
}

export async function checkSequence(
  updates: Updates,
  {
    app,
    platform,
    sequence,
  }: Pick<BundleManifest, "app" | "platform" | "sequence">,
  { isSet, signer }: { isSet: boolean; signer: number | null },
): Promise<void> {
  let last: Published;
  try {
    last = await published(updates, app, platform);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (signer != null && !isSet)
      throw new Error(
        `the update server didn't answer (${reason}), so the last published update and this computer's clock can't be checked; try again, or ${SET_SEQUENCE}`,
        { cause: error },
      );
    console.warn(
      `The update server didn't answer (${reason}), so the last published update${isSet ? "" : " and this computer's clock"} couldn't be checked.`,
    );
    return;
  }
  if (!isSet && last.time != null && sequence > last.time + DAY)
    throw new Error(
      `this computer's clock is more than a day ahead of ${updates.url}, and an update numbered ${sequence} would shut out every later one; correct the clock, or ${SET_SEQUENCE}`,
    );
  if (signer != null && signer !== -1 && signer < last.signer)
    throw new Error(
      `the last update for ${platform} published at ${updates.url} is signed with publicKeys[${last.signer}], and a phone that installed it no longer accepts publicKeys[${signer}]; sign with the key for publicKeys[${last.signer}] or a later one`,
    );
  const isLaterKey = signer != null && signer > last.signer;
  if (!isLaterKey && sequence <= last.sequence)
    throw new Error(
      `the update for ${platform} published at ${updates.url} has the number ${last.sequence}, so ${sequence} would never be installed; correct this computer's clock, or ${SET_SEQUENCE} to more than ${last.sequence}`,
    );
}
