import type { License } from "@nativium/core/internal/build";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it } from "vitest";
import { bundleApp } from "nativium/internal/build";
import { stageLicenses } from "nativium/internal/hosts";

const folder = mkdtempSync(path.join(tmpdir(), "sn-licenses-"));
const app = await bundleApp(
  fileURLToPath(new URL("fixtures/platform-env", import.meta.url)),
  { outDir: path.join(folder, "out"), hasBytecode: false },
);

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

function staged(platform: "ios" | "android", units: Array<string>) {
  const target = path.join(folder, `${platform}-${units.length}`);
  stageLicenses(app.bundle, target, platform, units);
  return JSON.parse(
    readFileSync(path.join(target, "licenses.json"), "utf8"),
  ) as Array<License>;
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
