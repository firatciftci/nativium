import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { afterEach, expect, it } from "vitest";
import { runExplained } from "nativium/internal/hosts";

const HOSTS = new URL("../src/hosts.ts", import.meta.url).href;
const NOISE =
  "error: the following command failed with exit code 0 but produced no further output";
const directories: Array<string> = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function build(script: string): {
  status: number | null;
  stdout: string;
  stderr: string;
} {
  const bin = mkdtempSync(path.join(tmpdir(), "nativium-xcode-"));
  directories.push(bin);
  const fake = path.join(bin, "xcodebuild");
  writeFileSync(fake, `#!/bin/sh\n${script}\n`);
  chmodSync(fake, 0o755);
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      String.raw`import { runXcode } from ${JSON.stringify(HOSTS)};
try { runXcode(["-quiet", "-derivedDataPath", "derived", "build"], ${JSON.stringify(bin)}); } catch (error) { process.stdout.write("thrown: " + error.message + "\n"); process.exitCode = 1; }`,
    ],
    { encoding: "utf8", env: { PATH: `${bin}:/usr/bin:/bin` } },
  );
  return { status, stdout, stderr };
}

it.skipIf(process.platform === "win32")(
  "drops the line Xcode's -quiet prints for a task that only warned",
  () => {
    const { status, stdout } = build(
      String.raw`printf '%s\n' '${NOISE}' "SwiftCompile normal arm64 (in target 'App' from project 'App')" 'App.swift:2:7: warning: never used'`,
    );
    expect(status).toBe(0);
    expect(stdout).toBe(
      "SwiftCompile normal arm64 (in target 'App' from project 'App')\nApp.swift:2:7: warning: never used\n",
    );
  },
);

it.skipIf(process.platform === "win32")(
  "ends a failed build with each compiler error, its file, and its line, and prints the rest to stderr",
  () => {
    const error =
      "/app/ios/Lab.swift:36:11: error: cannot find 'DOMException' in scope";
    const { status, stdout, stderr } = build(
      `cat <<'END'\n${NOISE}\n${error}\n    throw DOMException.notAllowed(reason)\n${error}\nEND\necho '** BUILD FAILED **' >&2\nexit 65`,
    );
    expect(status).toBe(1);
    expect(stdout).toBe(`thrown: ${error}\n\nxcodebuild exited with 65\n`);
    expect(stderr).toBe(
      `${error}\n    throw DOMException.notAllowed(reason)\n${error}\n** BUILD FAILED **\n`,
    );
  },
);

it.skipIf(process.platform === "win32")(
  "ends a build whose Swift packages don't resolve with the reason, which Xcode prints on the next lines",
  () => {
    const error =
      "error: Could not resolve package dependencies:\n  Failed to clone repository https://example.com/clock.git:\n    fatal: repository not found";
    const { stdout } = build(
      `cat >&2 <<'END'\nxcodebuild: ${error}\n\nResolved nothing\nEND\nexit 74`,
    );
    expect(stdout).toBe(`thrown: ${error}\n\nxcodebuild exited with 74\n`);
  },
);

it("ends a failed Gradle build with each Kotlin, Java, and C++ error, its file, and its line", () => {
  const output = String.raw`e: file:///app/android/Lab.kt:72:23 Initializer type mismatch: expected 'Int', actual 'String'.
e: file:///C:/app/android/Lab.kt:72:23 Unresolved reference 'x'.
/app/android/Lab.java:9: error: cannot find symbol
C:\app\android\Lab.java:9: error: cannot find symbol
/app/android/lab.cpp:4:3: error: use of undeclared identifier 'x'
FAILURE: Build failed with an exception.`;
  expect(() =>
    runExplained(
      process.execPath,
      ["-e", `console.error(${JSON.stringify(output)}); process.exit(1);`],
      tmpdir(),
      () => [],
    ),
  ).toThrow(
    String.raw`/app/android/Lab.kt:72:23: error: Initializer type mismatch: expected 'Int', actual 'String'.
C:/app/android/Lab.kt:72:23: error: Unresolved reference 'x'.
/app/android/Lab.java:9: error: cannot find symbol
C:\app\android\Lab.java:9: error: cannot find symbol
/app/android/lab.cpp:4:3: error: use of undeclared identifier 'x'

${process.execPath} exited with 1`,
  );
});

it.skipIf(process.platform === "win32")(
  "keys SwiftPM's manifest cache on the files of the iOS host, which Package.swift reads",
  () => {
    const { stdout } = build(String.raw`printf '%s\n' "$NATIVIUM_IOS_LAYOUT"`);
    expect(stdout.trim().split(",")).toEqual(
      expect.arrayContaining(["Package.swift", "Sources"]),
    );
  },
);
