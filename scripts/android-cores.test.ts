import path from "node:path";
import { expect, it } from "vitest";
import { coreBuilds } from "./android-cores.ts";

const hosts = path.resolve(import.meta.dirname, "..", "hosts", "android");

it("lists each Android module's core build with the flags its Gradle task passes, so cargo can run before Gradle starts", () => {
  const builds = coreBuilds(hosts);
  expect(builds).toContainEqual({ module: hosts, flags: [] });
  expect(builds).toContainEqual({
    module: path.join(hosts, "audio"),
    flags: ["--package=nativium-audio"],
  });
  expect(builds).toContainEqual({
    module: path.join(hosts, "webrtc"),
    flags: ["--jsi-only"],
  });
  expect(
    builds
      .map(({ module }) => path.basename(module))
      .toSorted((a, b) => a.localeCompare(b)),
  ).toEqual([
    "android",
    "audio",
    "gl",
    "gpu",
    "recorder",
    "subtle",
    "wasm",
    "webrtc",
  ]);
});
