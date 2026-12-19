import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { rebuildCommand, sourceStamp } from "nativium/internal/stamp";

it("stamps each host from its own sources and names the rebuild command", () => {
  const ios = sourceStamp("ios");
  const android = sourceStamp("android");
  expect(ios).toMatch(/^[\da-f]{16}$/);
  expect(android).toMatch(/^[\da-f]{16}$/);
  expect(ios).not.toBe(android);
  expect(sourceStamp("ios")).toBe(ios);
  const checkout = mkdtempSync(path.join(os.tmpdir(), "nativium-stamp-"));
  try {
    for (const folder of [
      "hosts/ios",
      "hosts/android",
      "packages/core/src/native",
      "packages/core/src/web",
    ])
      mkdirSync(path.join(checkout, folder), { recursive: true });
    writeFileSync(
      path.join(checkout, "hosts/ios/Host.swift"),
      "let host = 1\n",
    );
    writeFileSync(
      path.join(checkout, "hosts/android/Host.kt"),
      "val host = 1\n",
    );
    execFileSync("git", ["init", "-q"], { cwd: checkout });
    const before = sourceStamp("ios", checkout);
    const other = sourceStamp("android", checkout);
    writeFileSync(
      path.join(checkout, "hosts/ios/Probe.swift"),
      "let probe = 1\n",
    );
    expect(sourceStamp("ios", checkout)).not.toBe(before);
    expect(sourceStamp("android", checkout)).toBe(other);
  } finally {
    rmSync(checkout, { recursive: true, force: true });
  }
  expect(rebuildCommand("ios", "sn-test")).toBe(
    "pnpm dev-app:ios --device sn-test",
  );
  expect(rebuildCommand("android", "sn-test")).toBe(
    "pnpm dev-app:android --device sn-test",
  );
});
