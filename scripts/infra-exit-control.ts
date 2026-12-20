import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const repo = path.resolve(import.meta.dirname, "..");
const SIZE = 23 * 1024 * 1024;

function filled(mount: string): { status: number | null; output: string } {
  const target = path.join(mount, "target");
  const command = [
    process.execPath,
    path.join(repo, "scripts", "infra-exit.ts"),
    "--writes",
    target,
    "--",
    "cargo",
    "build",
    "-p",
    "nativium-wasm",
    "--target-dir",
    target,
  ];
  const { status, stdout, stderr } =
    process.platform === "darwin"
      ? spawnSync(command[0] ?? "", command.slice(1), {
          cwd: repo,
          encoding: "utf8",
          maxBuffer: 256 * 1024 * 1024,
        })
      : spawnSync(
          "bwrap",
          [
            "--dev-bind",
            "/",
            "/",
            "--size",
            String(SIZE),
            "--tmpfs",
            mount,
            "--",
            ...command,
          ],
          { cwd: repo, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
        );
  return { status, output: `${stdout}${stderr}` };
}

const folder = realpathSync(
  mkdtempSync(path.join(os.tmpdir(), "nativium-infra-exit-")),
);
const mount = path.join(folder, "mount");
mkdirSync(mount);
const image = path.join(folder, "small.dmg");
if (process.platform === "darwin") {
  execFileSync("hdiutil", [
    "create",
    "-size",
    `${SIZE / 1024 / 1024}m`,
    "-fs",
    "APFS",
    "-volname",
    "full",
    "-quiet",
    image,
  ]);
  execFileSync("hdiutil", [
    "attach",
    "-nobrowse",
    "-noautoopen",
    "-quiet",
    "-mountpoint",
    mount,
    image,
  ]);
}
try {
  const { status, output } = filled(mount);
  const named = output
    .split("\n")
    .find((line) =>
      line.startsWith(
        `infrastructure failure: the disk that holds ${path.join(mount, "target")} is full (`,
      ),
    );
  if (status === 75 && named != null)
    process.stdout.write(
      `infra-exit control: cargo filling a ${SIZE / 1024 / 1024} MB disk exited 75, naming it: ${named}\n`,
    );
  else {
    process.stdout.write(
      `${output.split("\n").slice(-20).join("\n")}\ninfra-exit control: cargo filling a ${SIZE / 1024 / 1024} MB disk exited ${status}${named == null ? " without naming that disk" : ""}\n`,
    );
    process.exitCode = 1;
  }
} finally {
  if (process.platform === "darwin")
    execFileSync("hdiutil", ["detach", "-force", "-quiet", mount]);
  rmSync(folder, { recursive: true, force: true });
}
