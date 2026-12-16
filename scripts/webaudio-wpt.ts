import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { WPT_COMMIT } from "#core-test/wasm-wpt";
import {
  WEBAUDIO_WPT_FOLDERS,
  WEBAUDIO_WPT_ROOT,
} from "#core-test/webaudio-wpt";

const root = path.resolve(import.meta.dirname, "..");

function git(args: Array<string>, cwd = WEBAUDIO_WPT_ROOT): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

if (!existsSync(path.join(WEBAUDIO_WPT_ROOT, ".git"))) {
  mkdirSync(path.dirname(WEBAUDIO_WPT_ROOT), { recursive: true });
  git(
    [
      "clone",
      "--filter=blob:none",
      "--no-checkout",
      "--sparse",
      "https://github.com/web-platform-tests/wpt.git",
      WEBAUDIO_WPT_ROOT,
    ],
    path.dirname(WEBAUDIO_WPT_ROOT),
  );
}
git(["sparse-checkout", "set", ...WEBAUDIO_WPT_FOLDERS]);
if (git(["rev-parse", "HEAD"]) !== WPT_COMMIT) {
  git(["fetch", "--depth", "1", "origin", WPT_COMMIT]);
  git(["checkout", "--detach", WPT_COMMIT]);
}
const { status } = spawnSync(
  "pnpm",
  ["exec", "vitest", "run", "packages/core/test/webaudio-wpt.test.ts"],
  { cwd: root, stdio: "inherit" },
);
process.exitCode = status ?? 1;
