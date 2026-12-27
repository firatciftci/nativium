import type { License } from "@nativium/core/internal/build";
import type { IosProject } from "@nativium/core/internal/specs";
import { byCodeUnit } from "@nativium/core/internal/output";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import type { Shell } from "./build.ts";
import type { Host } from "./hosts.ts";
import { runXcode, sourceLicense, write } from "./hosts.ts";
import { SWIFT_LOCK } from "./stamp.ts";

type Pin = {
  identity: string;
  kind: string;
  location: string;
  state: { version?: string; branch?: string; revision: string };
};

function pinsIn(file: string): Array<Pin> {
  if (!existsSync(file)) return [];
  try {
    const { pins } = JSON.parse(readFileSync(file, "utf8")) as {
      pins: Array<Pin>;
    };
    return [...pins];
  } catch (error) {
    throw new Error(
      `${file} isn't a list of Swift package versions; restore it, or delete it to resolve the versions again`,
      { cause: error },
    );
  }
}

type Checkout = {
  packageRef: { identity: string; name: string };
  state: { checkoutState?: { version?: string; revision: string } };
  subpath: string;
};

function checkoutsIn(packages: string): Array<Checkout> {
  const file = path.join(packages, "workspace-state.json");
  if (!existsSync(file)) return [];
  const { object } = JSON.parse(readFileSync(file, "utf8")) as {
    object: { dependencies: Array<Checkout> };
  };
  return object.dependencies.filter(({ state }) => state.checkoutState != null);
}

function versionOf({ state }: Pin): string {
  return state.version ?? state.branch ?? state.revision.slice(0, 7);
}

function isSame(a: Pin, b: Pin): boolean {
  return a.location === b.location && a.state.revision === b.state.revision;
}

function resolve({ product }: Shell, project: string): void {
  runXcode(
    [
      "-resolvePackageDependencies",
      "-project",
      path.join(project, `${product}.xcodeproj`),
      "-scheme",
      product,
      "-derivedDataPath",
      path.join(project, "build"),
      "-quiet",
    ],
    project,
  );
}

function hasRemote({ project }: IosProject): boolean {
  return project.packages.some(({ kind }) => kind === "remote");
}

export function lockSwiftPackages(
  shell: Shell,
  project: string,
  spec: IosProject,
): void {
  if (!hasRemote(spec)) return;
  const lock = path.join(shell.root, SWIFT_LOCK);
  const resolved = path.join(
    project,
    `${shell.product}.xcodeproj`,
    "project.xcworkspace",
    "xcshareddata",
    "swiftpm",
    SWIFT_LOCK,
  );
  const pins = new Map(pinsIn(lock).map((pin) => [pin.identity, pin]));
  if (pins.size > 0) write(resolved, readFileSync(lock));
  else rmSync(resolved, { force: true });
  const packages = path.join(project, "build", "SourcePackages");
  if (
    checkoutsIn(packages).some(
      ({ packageRef }) => !pins.has(packageRef.identity),
    )
  )
    rmSync(packages, { recursive: true, force: true });
  resolve(shell, project);
  const changes: Array<string> = [];
  for (const pin of pinsIn(resolved)) {
    const known = pins.get(pin.identity);
    if (known != null && isSame(known, pin)) continue;
    pins.set(pin.identity, pin);
    changes.push(
      known == null
        ? `${pin.identity} ${versionOf(pin)} (new)`
        : `${pin.identity} ${versionOf(known)} to ${versionOf(pin)}`,
    );
  }
  if (changes.length === 0) return;
  write(
    lock,
    `${JSON.stringify({ pins: [...pins.values()].toSorted((a, b) => byCodeUnit(a.identity, b.identity)), version: 3 }, null, 2)}\n`,
  );
  process.stdout.write(`${SWIFT_LOCK} changed: ${changes.join(", ")}\n`);
}

export function swiftPackageLicenses(
  shell: Shell,
  ios: Host,
  project: string,
  spec: IosProject,
): Array<License> {
  if (hasRemote(spec)) lockSwiftPackages(shell, project, spec);
  else if (ios.checkout == null) return [];
  else resolve(shell, project);
  const packages = path.join(project, "build", "SourcePackages");
  return checkoutsIn(packages).map((item) =>
    sourceLicense(
      item.packageRef.name,
      item.state.checkoutState?.version ??
        item.state.checkoutState?.revision ??
        "",
      path.join(packages, "checkouts", item.subpath),
    ),
  );
}
