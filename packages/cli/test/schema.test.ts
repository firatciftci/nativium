import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { nativeConfig } from "#config";
import { loadConfig } from "nativium/internal/build";

const FIXTURES = new URL("fixtures/capabilities/", import.meta.url);

it("accepts a package's package.json config", () => {
  const file = fileURLToPath(new URL("../../ui/package.json", import.meta.url));
  const { nativium } = JSON.parse(readFileSync(file, "utf8")) as {
    nativium: unknown;
  };
  expect(nativeConfig(nativium, file)).toBe(nativium);
});

it("accepts the native config of the example app and every fixture app", async () => {
  const roots = [
    new URL("../../../apps/native", import.meta.url),
    ...readdirSync(FIXTURES).map((name) => new URL(name, FIXTURES)),
  ].map((url) => fileURLToPath(url));
  for (const root of roots) {
    const { native = {} } = await loadConfig(root);
    expect(nativeConfig(native, root)).toBe(native);
  }
}, 60_000);

it("names each key and value that the schema rejects", () => {
  expect(() =>
    nativeConfig(
      {
        android: { permissions: ["android.permission.CAMERA"] },
        ios: { backgroundModes: "audio", extensions: [{ kind: "watch" }] },
      },
      "lib/package.json",
    ),
  ).toThrow(
    [
      "lib/package.json has an invalid nativium config:",
      "  nativium.ios.backgroundModes must be array",
      "  nativium.ios.extensions.0 must have required property 'sources'",
      "  nativium.ios.extensions.0.kind must be equal to one of the allowed values",
      "  nativium.android.permissions isn't a setting",
    ].join("\n"),
  );
});
