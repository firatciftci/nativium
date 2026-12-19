import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { afterEach, expect, it } from "vitest";

const HOSTS = new URL("../src/hosts.ts", import.meta.url).href;
const NOISE =
  "error: the following command failed with exit code 0 but produced no further output";
const directories: Array<string> = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function build(script: string): { status: number | null; stdout: string } {
  const bin = mkdtempSync(path.join(tmpdir(), "nativium-xcode-"));
  directories.push(bin);
  const fake = path.join(bin, "xcodebuild");
  writeFileSync(fake, `#!/bin/sh\n${script}\n`);
  chmodSync(fake, 0o755);
  const { status, stdout } = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      String.raw`import { runXcode } from ${JSON.stringify(HOSTS)};
try { runXcode(["-quiet", "-derivedDataPath", "derived", "build"], ${JSON.stringify(bin)}); } catch (error) { process.stdout.write("thrown: " + error.message + "\n"); process.exitCode = 1; }`,
    ],
    { encoding: "utf8", env: { PATH: `${bin}:/usr/bin:/bin` } },
  );
  return { status, stdout };
}

it("drops the line Xcode's -quiet prints for a task that only warned", () => {
  const { status, stdout } = build(
    String.raw`printf '%s\n' '${NOISE}' "SwiftCompile normal arm64 (in target 'App' from project 'App')" 'App.swift:2:7: warning: never used'`,
  );
  expect(status).toBe(0);
  expect(stdout).toBe(
    "SwiftCompile normal arm64 (in target 'App' from project 'App')\nApp.swift:2:7: warning: never used\n",
  );
});

it("prints a failed build's errors from stdout before it throws", () => {
  const { status, stdout } = build(
    `printf '%s\\n' '${NOISE}' 'App.swift:1:33: error: cannot convert return expression'\nexit 65`,
  );
  expect(status).toBe(1);
  expect(stdout).toBe(
    "App.swift:1:33: error: cannot convert return expression\nthrown: xcodebuild exited with 65\n",
  );
});

it("keys SwiftPM's manifest cache on the files of the iOS host, which Package.swift reads", () => {
  const { stdout } = build(String.raw`printf '%s\n' "$NATIVIUM_IOS_LAYOUT"`);
  expect(stdout.trim().split(",")).toEqual(
    expect.arrayContaining(["Package.swift", "Sources"]),
  );
});
