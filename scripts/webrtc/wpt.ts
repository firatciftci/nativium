import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { WPT_COMMIT } from "#core-test/wasm-wpt";
import { WEBRTC_WPT_FOLDERS, WEBRTC_WPT_ROOT } from "#core-test/webrtc-wpt";

const root = path.resolve(import.meta.dirname, "../..");

function git(args: Array<string>, cwd = WEBRTC_WPT_ROOT): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

if (!existsSync(path.join(WEBRTC_WPT_ROOT, ".git"))) {
  mkdirSync(path.dirname(WEBRTC_WPT_ROOT), { recursive: true });
  git(
    [
      "clone",
      "--filter=blob:none",
      "--no-checkout",
      "--sparse",
      "https://github.com/web-platform-tests/wpt.git",
      WEBRTC_WPT_ROOT,
    ],
    path.dirname(WEBRTC_WPT_ROOT),
  );
}
git(["sparse-checkout", "set", ...WEBRTC_WPT_FOLDERS]);
if (git(["rev-parse", "HEAD"]) !== WPT_COMMIT) {
  git(["fetch", "--depth", "1", "origin", WPT_COMMIT]);
  git(["checkout", "--detach", WPT_COMMIT]);
}
const { status } = spawnSync(
  "pnpm",
  ["exec", "vitest", "run", "packages/core/test/webrtc-wpt.test.ts"],
  { cwd: root, stdio: "inherit" },
);
process.exitCode = status ?? 1;
