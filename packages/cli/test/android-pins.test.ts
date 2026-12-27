import {
  accessSync,
  constants,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, expect, it } from "vitest";
import { pinGradle } from "nativium/internal/android";
import { host } from "nativium/internal/hosts";

const project = mkdtempSync(path.join(tmpdir(), "sn-android-pins-"));
pinGradle(host("android"), project);

afterAll(() => {
  rmSync(project, { recursive: true, force: true });
});

function read(file: string): string {
  return readFileSync(path.join(project, "gradle", file), "utf8");
}

it("gives a new app's Android project a pinned JDK 21 for Gradle's daemon with a download for every host, so a machine without one provisions it", () => {
  const properties = read("gradle-daemon-jvm.properties");
  expect(properties).toMatch(/^toolchainVersion=21$/m);
  expect(properties).toMatch(/^toolchainVendor=ADOPTIUM$/m);
  for (const platform of [
    "LINUX.X86_64",
    "LINUX.AARCH64",
    "MAC_OS.AARCH64",
    "MAC_OS.X86_64",
    "WINDOWS.X86_64",
  ])
    expect(properties).toMatch(
      new RegExp(
        String.raw`^toolchainUrl\.${platform.replace(".", String.raw`\.`)}=https\\://api\.foojay\.io/`,
        "m",
      ),
    );
});

it("gives a new app's Android project its own Gradle wrapper, pinned to one version and its checksum, so Android Studio builds with the same Gradle", () => {
  const properties = read("wrapper/gradle-wrapper.properties");
  expect(properties).toMatch(
    /^distributionUrl=https\\:\/\/services\.gradle\.org\/distributions\/gradle-\d+\.\d+\.\d+-bin\.zip$/m,
  );
  expect(properties).toMatch(/^distributionSha256Sum=[\da-f]{64}$/m);
  accessSync(path.join(project, "gradle/wrapper/gradle-wrapper.jar"));
  accessSync(path.join(project, "gradlew"), constants.X_OK);
});
