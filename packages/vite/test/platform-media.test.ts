import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { withPlatformMedia } from "#plugins";

const SOURCE = `.box {
  width: 10px;
  height: 10px;
}

@media (--web) {
  .web {
    width: 20px;
  }
}

@media (--native) {
  .native {
    width: 20px;
  }
}

@media (--ios) {
  .ios {
    width: 20px;
  }
}

@media (--android) {
  .android {
    width: 20px;
  }
}

@media not (--native) {
  .not-native {
    width: 20px;
  }
}

@media (--web) and (orientation: portrait) {
  .web-portrait {
    width: 20px;
  }
}

@media (--native) or (orientation: portrait) {
  .native-or-portrait {
    width: 20px;
  }
}

@media (--ios), (--android) {
  .either {
    width: 20px;
  }
}
`;

const compact = (css: string): string => css.replaceAll(/\s+/g, "");

it("compiles the platform custom media for the web into the oracle fixture's queries", () => {
  const fixture = readFileSync(
    new URL(
      "../../../tools/oracle/fixtures/PlatformMedia.html",
      import.meta.url,
    ),
    "utf8",
  );
  const style = /<style>([\s\S]*)<\/style>/.exec(fixture)?.[1] ?? "";
  expect(compact(withPlatformMedia(SOURCE, "platform.css", false))).toBe(
    compact(style),
  );
});

it("compiles the platform custom media for native into the platform feature that the core evaluates", () => {
  const native = withPlatformMedia(SOURCE, "platform.css", true);
  expect(native).toContain("@media (-nativium-platform: ios) {\n  .ios");
  expect(native).toContain(
    "@media (-nativium-platform: android) {\n  .android",
  );
  expect(native).toContain(
    "@media (-nativium-platform: ios), (-nativium-platform: android) {\n  .either",
  );
  expect(native).toContain("@media (width >= 0) {\n  .native {");
  expect(native).not.toContain("--");
});

it("leaves a sheet without platform custom media untouched", () => {
  const css = "a { color: rgb(0 0 255); }\n";
  expect(withPlatformMedia(css, "plain.css", true)).toBe(css);
  expect(withPlatformMedia(css, "plain.css", false)).toBe(css);
});
