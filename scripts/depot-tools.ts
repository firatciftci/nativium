import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const REPOSITORY =
  "https://chromium.googlesource.com/chromium/tools/depot_tools.git";
const REVISION = "4befea0c69ec9a234b99a252c5839bd326ecfeee";

export const DEPOT_TOOLS = path.join(
  os.homedir(),
  ".cache",
  "nativium",
  "gpu-src",
  "depot_tools",
);

export function checkoutAt(
  directory: string,
  repository: string,
  revision: string,
): void {
  const git = (...args: Array<string>): string =>
    execFileSync("git", ["-C", directory, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    }).trim();
  if (!existsSync(path.join(directory, ".git"))) {
    mkdirSync(directory, { recursive: true });
    git("init", "--quiet");
    git("remote", "add", "origin", repository);
  }
  if (git("rev-list", "--no-walk", "--ignore-missing", revision) === "")
    git("fetch", "--quiet", "--depth=1", "origin", revision);
  git("checkout", "--quiet", "--force", "--detach", revision);
}

export function fetchDepotTools(): void {
  checkoutAt(DEPOT_TOOLS, REPOSITORY, REVISION);
  execFileSync(path.join(DEPOT_TOOLS, "ensure_bootstrap"), {
    stdio: ["ignore", "inherit", "inherit"],
  });
}
