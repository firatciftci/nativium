import type { License } from "@nativium/core/internal/build";
import {
  existsSync,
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
  const target = path.join(folder, `${platform}-${units.length}`);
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
    const audio = platform === "ios" ? "NativiumAudio" : "audio";
    const bare = staged(platform, []);
    const names = bare.map(({ name }) => name);
    expect(names.slice(0, 2)).toEqual(["nativium", "hermes"]);
    expect(names).toContain("taffy");
    expect(names).not.toContain("symphonia-core");
    const bundled = JSON.parse(
      readFileSync(path.join(app.bundle, "licenses.json"), "utf8"),
    ) as Array<License>;
    expect(bare.slice(-bundled.length)).toEqual(bundled);
    const withAudio = staged(platform, [audio]);
    const symphonia = withAudio.find(({ name }) => name === "symphonia-core");
    expect(symphonia?.identifier).toBe("MPL-2.0");
    expect(symphonia?.text).toContain("Mozilla Public License Version 2.0");
    for (const license of withAudio) expect(license.text).not.toBe("");
  },
);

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

it.runIf(existsSync(path.join(homedir(), ".cache", "nativium", "codecs")))(
  "lists the codecs that the recorder unit links",
  () => {
    for (const [platform, unit] of [
      ["ios", "NativiumRecorder"],
      ["android", "recorder"],
    ] as const) {
      const codecs = staged(platform, [unit]).filter(({ name }) =>
        ["libvpx", "opus", "libaom"].includes(name),
      );
      expect(
        codecs.map(({ name, identifier }) => `${name} ${identifier}`),
      ).toEqual([
        "libvpx BSD-3-Clause",
        "opus BSD-3-Clause",
        "libaom BSD-2-Clause",
      ]);
      expect(codecs[0]?.text).toContain("Patents");
    }
  },
);
