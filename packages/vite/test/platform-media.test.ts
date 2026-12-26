import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { withoutComments, withPlatformMedia } from "#plugins";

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
  expect(compact(withPlatformMedia(SOURCE, false))).toBe(compact(style));
});

it("compiles the platform custom media for native into the platform feature that the core evaluates", () => {
  const native = withPlatformMedia(SOURCE, true);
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
  expect(withPlatformMedia(css, true)).toBe(css);
  expect(withPlatformMedia(css, false)).toBe(css);
});

it.each([
  ['"./ios.css"', ""],
  ["'./a;b{c}(--web).css'", " layer(base)"],
  ['url("https://example.com/css?family=A;B{(--web)}")', ""],
  [
    String.raw`url(https://example.com/css?family=A;B{(--web\))`,
    " supports(gap: 1px)",
  ],
  [String.raw`/* ; { (--web) */ "a\";{.css"`, ""],
])(
  "compiles the platform custom media on an import of %s",
  (address, conditions) => {
    const source = (query: string): string =>
      `@import ${address}${conditions} ${query}, print;\na { color: red }`;
    expect(withPlatformMedia(source("(--ios)"), true)).toBe(
      source("(-nativium-platform: ios)"),
    );
    expect(withPlatformMedia(source("( --ios )"), false)).toBe(
      source("(width < 0)"),
    );
  },
);

it("leaves the names of the platform custom media alone outside a prelude", () => {
  const css = String.raw`/* @media (--ios) { */
a::before { content: "@media (--ios) {"; background: url(a@media\ (--ios\)) }
.\@media { --x: (--ios) }
@media-like (--ios) {}
`;
  expect(withPlatformMedia(css, true)).toBe(css);
});

it("empties the comments of a sheet and leaves strings, addresses, escapes, and licenses alone", () => {
  expect(
    withoutComments(
      String.raw`/*! license */a/* one */b/**/{content:"/* a */\"/* b */";margin:1px/* two
lines */2px;background:url(/*c*/d) URL( "/*e*/" )/* f */}.w-1\/2.\"x/* " */{--y:'/*g*/'}/* open`,
    ),
  ).toBe(
    String.raw`/*! license */a/**/b/**/{content:"/* a */\"/* b */";margin:1px/**/2px;background:url(/*c*/d) URL( "/*e*/" )/**/}.w-1\/2.\"x/**/{--y:'/*g*/'}/**/`,
  );
});
