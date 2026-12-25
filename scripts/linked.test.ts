import { expect, it } from "vitest";
import type { License } from "#core/native/output";
import { readNotices } from "./gn-licenses.ts";
import { ANGLE_REVISION } from "./gpu/build-angle.ts";
import { DAWN_REVISION } from "./gpu/dawn.ts";
import { hostLicenses } from "./licenses.ts";
import { checkHostNotices } from "./linked.ts";
import { WEBRTC_REVISION } from "./webrtc/build.ts";

type Listed = Record<string, Array<License>>;

const DECODERS = [
  "androidx.media3:decoder-vp9 and decoder-av1",
  "cpu_features",
  "dav1d",
  "libvpx",
].map((name) => ({ name, version: "1", identifier: "MIT", text: "MIT" }));

function without(listed: Listed, dropped: string): Listed {
  return Object.fromEntries(
    Object.entries(listed).map(([unit, licenses]) => [
      unit,
      licenses.filter(({ name }) => name !== dropped),
    ]),
  );
}

function check(listed: Listed): () => void {
  return () => {
    checkHostNotices("android", listed);
  };
}

it("lists the crates of every architecture that a host ships, and the check stops without one of them or without the decoders", () => {
  const android = { ...hostLicenses("android"), decoders: DECODERS };
  expect(check(android)).not.toThrow();
  for (const [name, version] of [
    ["core_detect", "1.0.0"],
    ["cpal", String.raw`\d`],
    ["taffy", String.raw`\d`],
  ] as const)
    expect(check(without(android, name))).toThrow(
      new RegExp(`leaves out ${name} ${version}`),
    );
  expect(check(without(android, "dav1d"))).toThrow("leaves out dav1d, which");
  expect(check({ ...android, decoders: [] })).toThrow(
    "leaves out androidx.media3:decoder-vp9 and decoder-av1, cpu_features, dav1d, libvpx, which the decoders link",
  );
});

it("lists what no crate shows: the engine, the JavaScript, and the libraries built elsewhere", () => {
  const ios = hostLicenses("ios");
  expect(() => {
    checkHostNotices("ios", ios);
  }).not.toThrow();
  expect((ios[""] ?? []).map(({ name }) => name)).toEqual(
    expect.arrayContaining([
      "nativium",
      "hermes",
      "llvh ConvertUTF",
      "rust standard library",
      "whatwg-url-minimum",
      "urlpattern-polyfill",
      "path-to-regexp",
      "fake-indexeddb",
      "decimal.js",
      "cldr-core",
    ]),
  );
  for (const [unit, library, revision] of [
    ["NativiumGL", "angle", ANGLE_REVISION],
    ["NativiumGPU", "dawn", DAWN_REVISION],
    ["NativiumWebRTC", "libwebrtc", WEBRTC_REVISION],
  ] as const)
    expect(ios[unit]).toEqual(
      expect.arrayContaining(readNotices(library, "ios", revision)),
    );
});
