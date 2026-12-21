import { expect, it } from "vitest";
import { daemonJvmProperties } from "nativium/internal/android";
import { host } from "nativium/internal/hosts";

it("gives a new app's Android project a pinned JDK 21 for Gradle's daemon with a download for every host, so a machine without one provisions it", () => {
  const properties = daemonJvmProperties(host("android"));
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
