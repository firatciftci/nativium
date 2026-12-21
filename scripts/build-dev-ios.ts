import { devShell } from "nativium/internal/build";
import { DEV_ENGINE, devEngine } from "nativium/internal/engine";
import { buildIosDevApp } from "nativium/internal/ios";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { simctl } from "./simctl.ts";

const { values, positionals } = parseArgs({
  options: { device: { type: "string" } },
  allowPositionals: true,
});
const device = values.device ?? process.env.SN_SIMULATOR_UDID;
if (device == null)
  throw new Error(
    "pass --device or run this inside a device job, as node scripts/device-run.ts run --on <device> -- <command>, which sets SN_SIMULATOR_UDID",
  );
const [target] = positionals;
const root =
  target == null
    ? path.resolve(import.meta.dirname, "..")
    : path.resolve(target);
process.chdir(root);
const shell = await devShell(root, "ios");
const built = path.join(
  root,
  ".nativium",
  "dev-ios",
  "build",
  "Build",
  "Products",
  "Debug-iphonesimulator",
  `${shell.product}.app`,
);

function stampOf(bundle: string): string | null {
  try {
    return execFileSync(
      "plutil",
      [
        "-extract",
        "nativiumSourceStamp",
        "raw",
        path.join(bundle, "Info.plist"),
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
  } catch {
    return null;
  }
}

const engine = path.join(root, ".nativium", "dev-ios", "engine", DEV_ENGINE);
await devEngine(path.dirname(engine));
const shared = path.join(
  import.meta.dirname,
  "..",
  ".nativium",
  "dev-ios-shared",
  createHash("sha256")
    .update(JSON.stringify({ ...shell, root: null }))
    .digest("hex")
    .slice(0, 16),
  `${shell.product}.app`,
);

function isUsable(bundle: string): boolean {
  const bundled = path.join(bundle, DEV_ENGINE);
  return (
    shell.stamp != null &&
    stampOf(bundle) === shell.stamp &&
    existsSync(bundled) &&
    readFileSync(bundled).equals(readFileSync(engine))
  );
}

async function usableApp(): Promise<string> {
  const found = [built, shared].find((bundle) => isUsable(bundle));
  if (found != null) {
    process.stderr.write(
      `dev app: reused ${path.relative(path.resolve(import.meta.dirname, ".."), root) || "."} for ios\n`,
    );
    return found;
  }
  process.stderr.write(
    `dev app: built ${path.relative(path.resolve(import.meta.dirname, ".."), root) || "."} for ios\n`,
  );
  const fresh = await buildIosDevApp(shell);
  rmSync(shared, { recursive: true, force: true });
  mkdirSync(path.dirname(shared), { recursive: true });
  execFileSync("cp", ["-cR", fresh, shared]);
  return fresh;
}

const app = await usableApp();

const udid: string = device;

function installed(): string | null {
  try {
    return simctl(["get_app_container", udid, shell.id, "app"]).trim();
  } catch {
    return null;
  }
}

const current = installed();
const isCurrent =
  current != null &&
  stampOf(current) === stampOf(app) &&
  existsSync(path.join(current, DEV_ENGINE)) &&
  readFileSync(path.join(current, DEV_ENGINE)).equals(
    readFileSync(path.join(app, DEV_ENGINE)),
  );
if (!isCurrent) simctl(["install", device, app]);
