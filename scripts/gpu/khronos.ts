import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const COMMIT = "39443210f7f81db4773eb104facadfb85d05dfa4";
const CHECKOUT = path.join(
  os.homedir(),
  ".cache",
  "nativium",
  "gpu-src",
  "webgl",
);

function fetchSuite(): void {
  const git = (...args: Array<string>): void => {
    execFileSync("git", ["-C", CHECKOUT, ...args], { stdio: "inherit" });
  };
  if (!existsSync(path.join(CHECKOUT, ".git"))) {
    mkdirSync(CHECKOUT, { recursive: true });
    git("init", "--quiet");
    git("remote", "add", "origin", "https://github.com/KhronosGroup/WebGL.git");
    git(
      "sparse-checkout",
      "set",
      "sdk/tests/conformance",
      "sdk/tests/conformance2",
      "sdk/tests/js",
      "sdk/tests/resources",
    );
  }
  const head = spawnSync("git", ["-C", CHECKOUT, "rev-parse", "HEAD"], {
    encoding: "utf8",
  }).stdout.trim();
  if (head === COMMIT) return;
  git("fetch", "--quiet", "--depth=1", "--filter=blob:none", "origin", COMMIT);
  git("checkout", "--quiet", "--detach", COMMIT);
}

fetchSuite();
const { status } = spawnSync(
  "pnpm",
  ["exec", "vitest", "run", "packages/core/test/khronos.test.ts"],
  {
    stdio: "inherit",
    env: { ...process.env, SN_KHRONOS: path.join(CHECKOUT, "sdk", "tests") },
  },
);
process.exitCode = status ?? 1;
