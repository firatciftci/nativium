import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const COMMIT = "b6185711a9cdbb47cf57ae3c180810503d7db3f7";
const CHECKOUT = path.join(
  os.homedir(),
  ".cache",
  "sveltenative",
  "gpu-src",
  "cts",
);

function fetchSuite(): void {
  const git = (...args: Array<string>): void => {
    execFileSync("git", ["-C", CHECKOUT, ...args], { stdio: "inherit" });
  };
  if (!existsSync(path.join(CHECKOUT, ".git"))) {
    mkdirSync(CHECKOUT, { recursive: true });
    git("init", "--quiet");
    git("remote", "add", "origin", "https://github.com/gpuweb/cts.git");
    git(
      "sparse-checkout",
      "set",
      "--no-cone",
      "/src/common/",
      "/src/webgpu/",
      "/src/resources/",
      "/src/external/",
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
  ["exec", "vitest", "run", "packages/core/test/cts.test.ts"],
  { stdio: "inherit", env: { ...process.env, SN_CTS: CHECKOUT } },
);
process.exitCode = status ?? 1;
