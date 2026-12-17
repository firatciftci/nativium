import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { hostSpecs, writeHostSpecs } from "nativium/internal/specs";

const root = fileURLToPath(new URL("../../..", import.meta.url));

it("writes the host specs from core's native specs, drops stale ones, and leaves current ones untouched", () => {
  const checkout = mkdtempSync(path.join(os.tmpdir(), "nativium-specs-"));
  try {
    symlinkSync(path.join(root, "packages"), path.join(checkout, "packages"));
    const swift = path.join(checkout, "hosts/ios/Sources/Nativium/Specs");
    const unit = path.join(checkout, "hosts/ios/Sources/NativiumGeolocation");
    const kotlin = path.join(
      checkout,
      "hosts/android/src/main/kotlin/dev/nativium/specs",
    );
    for (const folder of [swift, unit, kotlin])
      mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(swift, "SnGoneSpec.swift"), "");
    writeFileSync(path.join(kotlin, "SnGoneSpec.kt"), "");
    writeHostSpecs(checkout);
    const specs = hostSpecs(checkout);
    expect(specs.size).toBeGreaterThan(0);
    for (const [file, text] of specs)
      expect(readFileSync(path.join(checkout, file), "utf8")).toBe(text);
    expect(existsSync(path.join(swift, "SnGoneSpec.swift"))).toBe(false);
    expect(existsSync(path.join(kotlin, "SnGoneSpec.kt"))).toBe(false);
    expect(
      readFileSync(path.join(unit, "Specs/SnGeolocationSpec.swift"), "utf8"),
    ).toContain("import Nativium\n");
    expect(
      readFileSync(path.join(swift, "SnPermissionsSpec.swift"), "utf8"),
    ).not.toContain("import Nativium\n");
    const permissions = path.join(kotlin, "SnPermissionsSpec.kt");
    const written = statSync(permissions).mtimeMs;
    writeFileSync(path.join(kotlin, "SnAuthSpec.kt"), "");
    writeHostSpecs(checkout);
    expect(statSync(permissions).mtimeMs).toBe(written);
    expect(readFileSync(path.join(kotlin, "SnAuthSpec.kt"), "utf8")).toBe(
      specs.get(
        path.join(
          "hosts/android/src/main/kotlin/dev/nativium/specs/SnAuthSpec.kt",
        ),
      ),
    );
  } finally {
    rmSync(checkout, { recursive: true, force: true });
  }
});

it("keeps the generated host specs out of git", () => {
  expect(
    execFileSync(
      "git",
      [
        "ls-files",
        "hosts/ios/Sources/*/Specs/*",
        "hosts/android/src/main/kotlin/dev/nativium/specs",
      ],
      { cwd: root, encoding: "utf8" },
    ),
  ).toBe("");
});
