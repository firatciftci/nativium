import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { debuggerPackage } from "#ios";

const temporary: Array<string> = [];

function host(hasDebugger: boolean): { directory: string; project: string } {
  const root = mkdtempSync(path.join(tmpdir(), "nativium-debugger-"));
  temporary.push(root);
  const directory = path.join(root, "ios");
  mkdirSync(path.join(directory, "Sources"), { recursive: true });
  mkdirSync(path.join(directory, ".build"));
  writeFileSync(path.join(directory, "Package.swift"), "");
  if (hasDebugger)
    mkdirSync(
      path.join(directory, "Frameworks", "hermes-cdp", "hermesvm.xcframework"),
      { recursive: true },
    );
  return { directory, project: path.join(root, "project") };
}

afterEach(() => {
  for (const root of temporary.splice(0))
    rmSync(root, { recursive: true, force: true });
});

describe("the dev app's iOS package", () => {
  it("is the host package when no debugger build of Hermes is installed", () => {
    const { directory, project } = host(false);
    expect(debuggerPackage(directory, project)).toBe(directory);
  });

  it("links the debugger build of Hermes and leaves release builds alone", () => {
    const { directory, project } = host(true);
    const overlay = debuggerPackage(directory, project);
    expect(overlay).not.toBe(directory);
    expect(existsSync(path.join(overlay, "CDP"))).toBe(true);
    expect(existsSync(path.join(directory, "CDP"))).toBe(false);
    expect(readlinkSync(path.join(overlay, "Package.swift"))).toBe(
      path.join(directory, "Package.swift"),
    );
    expect(existsSync(path.join(overlay, ".build"))).toBe(false);
  });
});
