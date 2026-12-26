import type { License } from "@nativium/core/internal/build";
import {
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { afterAll, expect, it } from "vitest";
import { bundleApp } from "nativium/internal/build";
import {
  licenseIdentifier,
  sourceLicense,
  stageLicenses,
} from "nativium/internal/hosts";
import { codecsDir } from "../../../scripts/build-codecs.ts";

const folder = mkdtempSync(path.join(tmpdir(), "sn-licenses-"));
const app = await bundleApp(
  fileURLToPath(new URL("fixtures/platform-env", import.meta.url)),
  { outDir: path.join(folder, "out"), hasBytecode: false },
);

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

function listedIn(target: string): Array<License> {
  expect(existsSync(path.join(target, "licenses.json"))).toBe(false);
  return JSON.parse(
    gunzipSync(readFileSync(path.join(target, "licenses.json.gz"))).toString(
      "utf8",
    ),
  ) as Array<License>;
}

function staged(platform: "ios" | "android", units: Array<string>) {
  const target = path.join(folder, [platform, ...units].join("-"));
  stageLicenses(app.bundle, target, platform, units);
  return listedIn(target);
}

it("lists the bundle's npm packages, as Vite's build.license does", () => {
  const bundled = JSON.parse(
    readFileSync(path.join(app.bundle, "licenses.json"), "utf8"),
  ) as Array<License>;
  expect(bundled.length).toBeGreaterThan(0);
  for (const license of bundled)
    expect(Object.keys(license).toSorted((a, b) => a.localeCompare(b))).toEqual(
      ["identifier", "name", "text", "version"],
    );
});

it.each(["ios", "android"] as const)(
  "adds the native components that the %s app links to the bundle's licenses",
  (platform) => {
    const licenses = staged(platform, []);
    const names = licenses.map(({ name }) => name);
    expect(names.slice(0, 2)).toEqual(["nativium", "hermes"]);
    expect(names).toEqual(
      expect.arrayContaining([
        "taffy",
        "whatwg-url-minimum",
        "@formatjs/intl-locale",
        "decimal.js",
        "cldr-core",
      ]),
    );
    expect(names).not.toContain("symphonia-core");
    const bundled = JSON.parse(
      readFileSync(path.join(app.bundle, "licenses.json"), "utf8"),
    ) as Array<License>;
    expect(licenses.slice(-bundled.length)).toEqual(bundled);
  },
);

it.each([
  ["ios", "NativiumAudio", ["coreaudio-rs", "cpal", "web-audio-api"]],
  ["android", "audio", ["cpal", "ndk", "web-audio-api"]],
] as const)(
  "adds the crates that a build for an %s device links into %s, with the source of an MPL one",
  (platform, unit, linked) => {
    const licenses = staged(platform, [unit]);
    expect(licenses.map(({ name }) => name)).toEqual(
      expect.arrayContaining([...linked]),
    );
    for (const license of licenses) expect(license.text).not.toBe("");
    const symphonia = licenses.find(({ name }) => name === "symphonia-core");
    expect(symphonia?.identifier).toBe("MPL-2.0");
    expect(symphonia?.text).toContain("Mozilla Public License Version 2.0");
    expect(symphonia?.text).toContain(
      `https://crates.io/crates/symphonia-core/${symphonia?.version}`,
    );
    expect(licenses.filter(({ name }) => name === "futures")).toHaveLength(1);
  },
);

it.each([
  ["ios", ["NativiumWasm"]],
  ["ios", ["NativiumAudio", "NativiumWasm"]],
  ["android", ["wasm"]],
  ["android", ["audio", "wasm"]],
] as const)("lists a crate once on %s with %j", (platform, units) => {
  const licenses = staged(platform, [...units]);
  expect(licenses.filter(({ name }) => name === "futures")).toHaveLength(1);
});

it("names the license of a package from its license file or its POM", () => {
  expect(licenseIdentifier("The Apache Software License, Version 2.0")).toBe(
    "Apache-2.0",
  );
  expect(
    licenseIdentifier(
      "Apache License\n                           Version 2.0, January 2004",
    ),
  ).toBe("Apache-2.0");
  expect(licenseIdentifier("Apache-2")).toBe("Apache-2.0");
  expect(licenseIdentifier("Apache 2.0")).toBe("Apache-2.0");
  expect(licenseIdentifier("MIT License")).toBe("MIT");
  expect(
    licenseIdentifier(
      "Redistribution and use in source and binary forms ... Neither the name of Google",
    ),
  ).toBe("BSD-3-Clause");
  expect(
    licenseIdentifier(
      "Redistribution and use in source and binary forms, with or without",
    ),
  ).toBe("BSD-2-Clause");
  expect(
    licenseIdentifier("Android Software Development Kit License"),
  ).toBeNull();
  const checkout = path.join(folder, "Nuke");
  mkdirSync(checkout);
  writeFileSync(
    path.join(checkout, "LICENSE"),
    "The MIT License (MIT)\n\nCopyright (c) 2015-2024 Alexander Grebenyuk\n\nPermission is hereby granted, free of charge, to any person",
  );
  writeFileSync(path.join(checkout, "README.md"), "# Nuke");
  expect(sourceLicense("Nuke", "14.0.0", checkout)).toEqual({
    name: "Nuke",
    version: "14.0.0",
    identifier: "MIT",
    text: "The MIT License (MIT)\n\nCopyright (c) 2015-2024 Alexander Grebenyuk\n\nPermission is hereby granted, free of charge, to any person",
  });
  const native = [
    { name: "Nuke", version: "14.0.0", identifier: "MIT", text: "MIT" },
  ];
  const target = path.join(folder, "native");
  stageLicenses(app.bundle, target, "ios", [], native);
  const listed = listedIn(target);
  const bundled = JSON.parse(
    readFileSync(path.join(app.bundle, "licenses.json"), "utf8"),
  ) as Array<License>;
  expect(listed.slice(-bundled.length - 1, -bundled.length)).toEqual(native);
});

for (const [platform, unit, slice, linked] of [
  ["ios", "NativiumRecorder", "ios-arm64", ["libvpx", "libaom"]],
  ["android", "recorder", "android-arm64-v8a", ["libvpx", "opus", "libaom"]],
] as const)
  it.runIf(
    globSync(
      path.join(homedir(), ".cache/nativium/codecs/*", slice, "lib/libvpx.a"),
    ).length > 0,
  )(`lists the codecs that the recorder unit links on ${platform}`, () => {
    const archive = path.join(codecsDir(slice), "lib/libvpx.a");
    expect(
      existsSync(archive),
      `${archive} is missing; run node scripts/build-codecs.ts ${slice}`,
    ).toBe(true);
    const codecs = staged(platform, [unit]).filter(({ name }) =>
      ["libvpx", "opus", "libaom"].includes(name),
    );
    expect(codecs.map(({ name }) => name)).toEqual(linked);
    expect(codecs[0]?.text).toContain("Patents");
  });
