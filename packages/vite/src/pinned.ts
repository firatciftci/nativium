import type { Plugin } from "vite";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export type Pinned = { farm: string; seen: Map<string, string> };

const PINNED = Symbol.for("nativium.pinned");
const owners = new Map<string, { name: string; root: string } | null>();

export function pinned(): Pinned | null {
  return (Reflect.get(globalThis, PINNED) as Pinned | undefined) ?? null;
}

export function pinPackages(farm: string): Pinned {
  const pin: Pinned = { farm, seen: new Map() };
  Reflect.set(globalThis, PINNED, pin);
  return pin;
}

export function ownerOf(
  directory: string,
): { name: string; root: string } | null {
  const known = owners.get(directory);
  if (known !== undefined) return known;
  const manifest = path.join(directory, "package.json");
  const parent = path.dirname(directory);
  const owner = existsSync(manifest)
    ? {
        name:
          (JSON.parse(readFileSync(manifest, "utf8")) as { name?: string })
            .name ?? "",
        root: directory,
      }
    : parent === directory
      ? null
      : ownerOf(parent);
  owners.set(directory, owner);
  return owner;
}

export function notePackage(file: string): void {
  const pin = pinned();
  if (pin == null || !path.isAbsolute(file)) return;
  const owner = ownerOf(path.dirname(file));
  if (owner?.name.startsWith("@nativium/") === true)
    pin.seen.set(owner.name, owner.root);
}

export function pinnedPackages(): Plugin {
  return {
    name: "nativium:pinned-packages",
    enforce: "pre",
    async resolveId(id, _importer, options) {
      const pin = pinned();
      if (pin == null || !id.startsWith("@nativium/")) return null;
      return this.resolve(id, path.join(pin.farm, "index.js"), {
        ...options,
        skipSelf: true,
      });
    },
    load(id) {
      notePackage(id.split("?", 1)[0] ?? id);
      return null;
    },
  };
}
