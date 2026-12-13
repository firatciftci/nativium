import {
  existsSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { forgetMovedBuild } from "nativium/internal/android";
import { write } from "nativium/internal/hosts";

const STATE = [
  ".gradle/8.14/fileHashes/fileHashes.bin",
  ".kotlin/sessions/kotlin-compiler.salive",
  "build/reports/problems.html",
  "app/build/intermediates/merged_manifest/release/AndroidManifest.xml",
  "app/.cxx/RelWithDebInfo/arm64-v8a/CMakeCache.txt",
];
const SOURCES = ["settings.gradle.kts", "app/src/main/AndroidManifest.xml"];

const roots: Array<string> = [];

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function project(): { root: string; from: string } {
  const root = mkdtempSync(path.join(tmpdir(), "sn-moved-"));
  roots.push(root);
  const from = path.join(root, "first", ".nativium", "android");
  for (const file of [...STATE, ...SOURCES]) write(path.join(from, file), file);
  return { root, from };
}

it("keeps Gradle, Kotlin, and CMake state while the project stays put", () => {
  const { from } = project();
  forgetMovedBuild(from);
  forgetMovedBuild(from);
  for (const file of [...STATE, ...SOURCES])
    expect(existsSync(path.join(from, file))).toBe(true);
});

it("drops Gradle, Kotlin, and CMake state after the project folder moves", () => {
  const { root, from } = project();
  forgetMovedBuild(from);
  renameSync(path.join(root, "first"), path.join(root, "second"));
  const to = path.join(root, "second", ".nativium", "android");
  forgetMovedBuild(to);
  for (const file of STATE) expect(existsSync(path.join(to, file))).toBe(false);
  for (const file of SOURCES)
    expect(existsSync(path.join(to, file))).toBe(true);
  expect(
    readFileSync(path.join(to, ".gradle", "nativium-location"), "utf8"),
  ).toBe(to);
});
