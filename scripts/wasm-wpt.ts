import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { WPT_COMMIT, WPT_ROOT } from "#core-test/wasm-wpt";

const root = path.resolve(import.meta.dirname, "..");

function git(args: Array<string>, cwd = WPT_ROOT): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

if (!existsSync(path.join(WPT_ROOT, ".git"))) {
  mkdirSync(path.dirname(WPT_ROOT), { recursive: true });
  git(
    [
      "clone",
      "--filter=blob:none",
      "--no-checkout",
      "--sparse",
      "https://github.com/web-platform-tests/wpt.git",
      WPT_ROOT,
    ],
    path.dirname(WPT_ROOT),
  );
}
git(["sparse-checkout", "set", "wasm/jsapi", "resources"]);
if (git(["rev-parse", "HEAD"]) !== WPT_COMMIT) {
  git(["fetch", "--depth", "1", "origin", WPT_COMMIT]);
  git(["checkout", "--detach", WPT_COMMIT]);
}
const { status } = spawnSync(
  "pnpm",
  ["exec", "vitest", "run", "packages/core/test/wasm-wpt.test.ts"],
  { cwd: root, stdio: "inherit", env: { ...process.env, SN_WPT: WPT_ROOT } },
);
process.exitCode = status ?? 1;
