import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Expectations } from "./expectations.ts";
import { isCovered } from "./areas.ts";
import { ownFilesOf, readsOf, SUITES, unitNames } from "./device-suites.ts";
import { allExpectations, EXPECTATIONS, expectedOf } from "./expectations.ts";

export type Listing = Array<[string, string]>;

const root = path.resolve(import.meta.dirname, "..");

export function listTree(tree: string): Listing {
  return execFileSync("git", ["ls-tree", "-r", "-z", "--full-tree", tree], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  })
    .split("\0")
    .filter((line) => line !== "")
    .map((line): [string, string] => {
      const [meta = "", file = ""] = line.split("\t", 2);
      return [file, meta.split(" ", 3)[2] ?? ""];
    });
}

const contents = new WeakMap<Listing, Map<string, string>>();

function contentOf(listing: Listing, globs: Array<string>): string {
  const cached = contents.get(listing) ?? new Map<string, string>();
  contents.set(listing, cached);
  const id = JSON.stringify(globs);
  const known = cached.get(id);
  if (known != null) return known;
  const hash = createHash("sha256");
  for (const [file, blob] of listing)
    if (file !== EXPECTATIONS && isCovered(file, globs))
      hash.update(`${file}\0${blob}\n`);
  const found = hash.digest("hex");
  cached.set(id, found);
  return found;
}

export function unitsOf(
  suite: string,
  args: Array<string>,
  isControl: boolean,
  platform: "ios" | "android",
): Array<string> {
  if (isControl) return [SUITES[suite]?.controlUnit ?? "*"];
  if (args.length > 0) return args;
  const units = unitNames(suite, platform);
  return units.length > 0 ? units : ["*"];
}

export type Keyed = {
  suite: string;
  unit: string;
  platform: "ios" | "android";
  control: boolean;
  toolchain: Record<string, string>;
  env: Record<string, string>;
};

function sorted(values: Record<string, string>): Array<[string, string]> {
  return Object.entries(values).toSorted(([a], [b]) => a.localeCompare(b));
}

const expected = new Map<string, Expectations>();

export function blobExpectations(blob: string): Expectations {
  const known = expected.get(blob);
  if (known != null) return known;
  const found = allExpectations(
    execFileSync("git", ["cat-file", "blob", blob], {
      cwd: root,
      encoding: "utf8",
    }),
  );
  expected.set(blob, found);
  return found;
}

export function keyOf(
  keyed: Keyed,
  listing: Listing,
  read = blobExpectations,
): string {
  const { suite, unit, platform, control, toolchain, env } = keyed;
  const own = unit === "*" ? [] : (SUITES[suite]?.units?.[unit] ?? []);
  const globs = control
    ? [...ownFilesOf(suite), ...own]
    : readsOf(suite, unit === "*" ? undefined : unit);
  const blob = listing.find(([file]) => file === EXPECTATIONS)?.[1];
  return createHash("sha256")
    .update(
      JSON.stringify([
        suite,
        unit,
        platform,
        control,
        globs,
        SUITES[suite]?.env ?? [],
        sorted(toolchain),
        sorted(env),
        contentOf(listing, globs),
        blob == null ? null : expectedOf(read(blob), suite, platform),
      ]),
    )
    .digest("hex")
    .slice(0, 16);
}

export function envOf(
  suite: string,
  env: NodeJS.ProcessEnv,
): Record<string, string> {
  const names = SUITES[suite]?.env ?? [];
  return Object.fromEntries(names.map((name) => [name, env[name] ?? ""]));
}

export const VOLATILE_VARIABLES =
  /^(?:SN_DEVICE|SN_DEVICE_PLAN|SN_SIMULATOR_UDID|SN_PHONE|SN_PLATFORM|SN_EMULATOR_PORT|SN_DEV_ENGINE|SN_SLOT|SN_TOOLCHAIN|SN_HEAVY_\w+|NATIVIUM_JOB_\w+|NATIVIUM_SCHEDULER_\w+|NATIVIUM_IOS_SDK|NATIVIUM_RUN|NATIVIUM_DEVICE_CONTROL|NATIVIUM_TEST_\w+)$/;

type Traced = { kind: string; path?: string };

function traced(folder: string): Array<Traced> {
  const entries: Array<Traced> = [];
  for (const name of readdirSync(folder)) {
    const lines = readFileSync(path.join(folder, name), "utf8").split("\n");
    for (const line of lines)
      if (line !== "") entries.push(JSON.parse(line) as Traced);
  }
  return entries;
}

export function suiteEnvironment(
  suite: string,
  env: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const declared = new Set(SUITES[suite]?.env);
  return Object.fromEntries(
    Object.entries(env).filter(
      ([name]) =>
        !/^(?:SN|NATIVIUM)_/.test(name) ||
        declared.has(name) ||
        VOLATILE_VARIABLES.test(name),
    ),
  );
}

function isUndeclaredRead(
  entry: Traced,
  globs: Array<string>,
  tracked: Set<string>,
): boolean {
  const file = entry.path ?? "";
  return (
    (entry.kind === "read" || entry.kind === "tree") &&
    tracked.has(file) &&
    !isCovered(file, globs)
  );
}

export function trackedFiles(): Set<string> {
  return new Set(
    execFileSync("git", ["ls-files", "-z"], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
    }).split("\0"),
  );
}

export function undeclared(
  suite: string,
  units: Array<string>,
  folder: string,
  tracked = trackedFiles(),
): Array<string> {
  const globs = [
    ...readsOf(suite),
    ...units.flatMap((unit) => SUITES[suite]?.units?.[unit] ?? []),
  ];
  const found = new Set<string>();
  for (const entry of traced(folder))
    if (isUndeclaredRead(entry, globs, tracked)) found.add(entry.path ?? "");
  return [...found].toSorted((a, b) => a.localeCompare(b));
}
