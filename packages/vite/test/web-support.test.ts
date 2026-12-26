import { expect, it, vi } from "vitest";
import { warnUnsupported } from "#plugins";
import { UNSUPPORTED_CUSTOM_MEDIA, unsupportedStylesheet } from "#web-support";

vi.mock("../src/web-support.json", () => ({
  default: {
    properties: [
      "-webkit-text-orientation",
      "-webkit-writing-mode",
      "color",
      "text-orientation",
      "text-wrap",
      "writing-mode",
    ],
    unsupported: [
      "at-rule:@scope",
      "attribute-value:* popover=hint",
      "attribute-value:input type=week",
      "attribute:* inert",
      "attribute:video controlslist",
      "container-feature:stuck",
      "element:marquee",
      "element:mathml mi",
      "element:svg animate",
      "media-feature:aspect-ratio",
      "media-feature:scripting",
      "selector:::first-line",
      "selector::lang()",
      "selector::target",
      "selector:||",
    ],
  },
}));

it("checks a stylesheet such as Tailwind's output once per feature", () => {
  expect(
    unsupportedStylesheet(`
@layer utilities {
  .a:target { color: red; }
  .b:target { color: red; }
  @media (scripting: enabled) { .c { color: red; } }
}
`).map(({ feature }) => feature),
  ).toEqual([":target", "@media (scripting)"]);
});

it("warns about custom media that the plugin doesn't define", () => {
  const warnings: Array<string> = [];
  warnUnsupported(
    { warn: (message) => void warnings.push(message) },
    unsupportedStylesheet(
      "@custom-media --narrow (width < 30rem); @media (--narrow) { a { color: red } }",
    ),
  );
  expect(warnings).toEqual([UNSUPPORTED_CUSTOM_MEDIA]);
});
