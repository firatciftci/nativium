import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { lockDirectory } from "#cli/hosts";
import { WPT_COMMIT, WPT_ROOT } from "#core-test/wasm-wpt";
import {
  WEBAUDIO_WPT_FOLDERS,
  WEBAUDIO_WPT_ROOT,
} from "#core-test/webaudio-wpt";
import { WEBRTC_WPT_FOLDERS, WEBRTC_WPT_ROOT } from "#core-test/webrtc-wpt";

const CHECKOUTS: Array<[root: string, folders: Array<string>]> = [
  [WPT_ROOT, ["wasm/jsapi", "resources"]],
  [WEBAUDIO_WPT_ROOT, WEBAUDIO_WPT_FOLDERS],
  [WEBRTC_WPT_ROOT, WEBRTC_WPT_FOLDERS],
];

const shared = path.dirname(WPT_ROOT);
mkdirSync(shared, { recursive: true });
const release = lockDirectory(shared);
try {
  for (const [root, folders] of CHECKOUTS) checkout(root, folders);
} finally {
  release();
}

function byName(left: string, right: string): number {
  return left < right ? -1 : Number(left > right);
}

function checkout(root: string, folders: Array<string>): void {
  const git = (args: Array<string>, cwd = root): string =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  if (!existsSync(path.join(root, ".git"))) {
    mkdirSync(path.dirname(root), { recursive: true });
    git(
      [
        "clone",
        "--filter=blob:none",
        "--no-checkout",
        "--sparse",
        "https://github.com/web-platform-tests/wpt.git",
        root,
      ],
      path.dirname(root),
    );
  }
  if (git(["sparse-checkout", "list"]) !== folders.toSorted(byName).join("\n"))
    git(["sparse-checkout", "set", ...folders]);
  if (git(["rev-parse", "HEAD"]) !== WPT_COMMIT)
    git(["fetch", "--depth", "1", "origin", WPT_COMMIT]);
  if (
    git(["rev-parse", "HEAD"]) !== WPT_COMMIT ||
    git(["status", "--porcelain", "--untracked-files=no"]) !== ""
  )
    git(["checkout", "--force", "--detach", WPT_COMMIT]);
}
