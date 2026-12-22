import type { Spec } from "@nativium/core/internal/specs";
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
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { Linked } from "./link.ts";
import { isShipped } from "./hosts.ts";

export type BundleManifest = {
  id: string;
  runtime: string;
  created: string;
  files: Record<string, string>;
};
export type Updates = { url: string; publicKey: string };

export const BUNDLE_MANIFEST = "update.json";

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

export function runtimeVersion(linked: Linked): string {
  const core = path.dirname(require.resolve("@nativium/core/package.json"));
  const { version } = JSON.parse(
    readFileSync(path.join(core, "package.json"), "utf8"),
  ) as { version: string };
  const hashes = new Map<string, string>();
  for (const spec of [
    ...coreSpecs(),
    ...linked.packages.flatMap((item) =>
      item.specs.filter((entry) => entry.isUsed).map((entry) => entry.spec),
    ),
  ])
    hashes.set(spec.name, spec.hash);
  const set = [...hashes]
    .map(([name, hash]) => `${name} ${hash}`)
    .toSorted((a, b) => a.localeCompare(b));
  return sha256([version, ...set].join("\n"));
}

function filesOf(bundle: string, prefix = ""): Array<string> {
  const found: Array<string> = [];
  const entries = readdirSync(path.join(bundle, prefix), {
    withFileTypes: true,
  }).toSorted((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) found.push(...filesOf(bundle, relative));
    else if (relative !== BUNDLE_MANIFEST && isShipped(bundle, relative))
      found.push(relative);
  }
  return found;
}

export function writeBundleManifest(
  bundle: string,
  runtime: string,
): BundleManifest {
  const files: Record<string, string> = {};
  for (const file of filesOf(bundle))
    files[file] = sha256(readFileSync(path.join(bundle, file)));
  const manifest = {
    id: sha256(JSON.stringify(files)),
    runtime,
    created: new Date().toISOString(),
    files,
  };
  writeFileSync(path.join(bundle, BUNDLE_MANIFEST), JSON.stringify(manifest));
  return manifest;
}

export function publicKeyOf(privateKey: string): string {
  return createPublicKey(createPrivateKey(privateKey))
    .export({ type: "spki", format: "der" })
    .toString("base64");
}

export function publishUpdate(
  bundle: string,
  updates: Updates | null,
  privateKey: string,
  out: string,
): BundleManifest {
  if (updates == null)
    throw new Error(
      "the app has no updates config; add updates: { url, publicKey } to the app options of nativium() in vite.config",
    );
  if (publicKeyOf(privateKey) !== updates.publicKey)
    throw new Error(
      "the signing key doesn't match updates.publicKey in the app options",
    );
  const text = readFileSync(path.join(bundle, BUNDLE_MANIFEST), "utf8");
  const manifest = JSON.parse(text) as BundleManifest;
  rmSync(out, { recursive: true, force: true });
  mkdirSync(path.join(out, "files"), { recursive: true });
  for (const [file, hash] of Object.entries(manifest.files))
    copyFileSync(path.join(bundle, file), path.join(out, "files", hash));
  writeFileSync(path.join(out, "manifest.json"), text);
  writeFileSync(
    path.join(out, "manifest.sig"),
    sign("sha256", Buffer.from(text), createPrivateKey(privateKey)).toString(
      "base64",
    ),
  );
  return manifest;
}

export function isSigned(
  text: string,
  signature: string,
  publicKey: string,
): boolean {
  return verify(
    "sha256",
    Buffer.from(text),
    createPublicKey({
      key: Buffer.from(publicKey, "base64"),
      format: "der",
      type: "spki",
    }),
    Buffer.from(signature, "base64"),
  );
}
