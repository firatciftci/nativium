import { expect, it, vi } from "vitest";
import { unsupported } from "#unsupported";

vi.mock("../../vite/src/web-support.json", () => ({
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
      "element:svg animateMotion",
      "media-feature:aspect-ratio",
      "media-feature:scripting",
      "selector:::first-line",
      "selector::lang()",
      "selector::target",
      "selector:||",
    ],
  },
}));

function flagged(code: string): Array<string> {
  return unsupported(code, "Test.svelte").map(({ feature }) => feature);
}

function html(code: string): Array<string> {
  return unsupported(code, "Test.svelte")
    .filter(({ kind }) => kind === "html")
    .map(({ feature }) => feature);
}

it("warns about selectors the core lacks, inside :global() and nesting too", () => {
  expect(
    flagged(`
<p>A</p>
<style>
  p:target, p:hover { color: red; }
  :global(p::first-line) { color: red; }
  p { &:lang(en) { color: red; } }
  col || td { color: red; }
  p:focus-visible::before { color: red; }
</style>
`),
  ).toEqual([":target", "::first-line", ":lang()", "||"]);
});

it("warns about at-rules, media features, and container features the core lacks", () => {
  expect(
    flagged(`
<p>A</p>
<style>
  @scope (p) { p { color: red; } }
  @media (min-aspect-ratio: 1/1) and (hover: hover) { p { color: red; } }
  @media (scripting: none), (100px < width < 200px) { p { color: red; } }
  @container scroll-state(stuck: top) { p { color: red; } }
  @container (width > 10px) { p { color: red; } }
</style>
`),
  ).toEqual([
    "@scope",
    "@media (aspect-ratio)",
    "@media (scripting)",
    "@container (stuck)",
  ]);
});

it("warns about elements the core lacks, in every namespace", () => {
  expect(
    html(`
<marquee>A</marquee>
<svg><animateMotion /><foreignObject><p>B</p></foreignObject></svg>
<math><mi>x</mi></math>
<p>C</p>
`),
  ).toEqual(["<marquee>", "<animateMotion>", "<mi>"]);
});

it("warns about attributes and static attribute values the core lacks", () => {
  expect(
    html(`
<video controlslist="nodownload"></video>
<div inert></div>
<input type="week" />
<input type={"we" + "ek"} />
<input type="text" />
<div popover="hint"></div>
<div popover="auto"></div>
`),
  ).toEqual([
    "<video controlslist>",
    "<div inert>",
    '<input type="week">',
    '<div popover="hint">',
  ]);
});

it("warns about SMIL timing that waits for an event or another animation", () => {
  expect(
    flagged(`
<svg>
  <animate begin="0.5s; -1s" end="2s" />
  <set begin="indefinite" />
  <animate begin="click" />
  <animateTransform end="spin.end + 1s" />
</svg>
`),
  ).toEqual([
    '<animate begin="click">',
    '<animateTransform end="spin.end + 1s">',
  ]);
});

it("warns about writing modes only on SVG text spans", () => {
  expect(
    flagged(`
<div style="writing-mode: vertical-rl"></div>
<div style="writing-mode: horizontal-tb; text-orientation: mixed"></div>
<svg style="writing-mode: tb">
  <text style="writing-mode: vertical-lr; text-orientation: upright">A</text>
  <foreignObject style="writing-mode: vertical-rl"><p>B</p></foreignObject>
  <text writing-mode="tb">C<tspan writing-mode="vertical-rl">D</tspan></text>
  <text><textPath style="writing-mode: inherit; text-orientation: upright">E</textPath></text>
</svg>
<style>
  .label { writing-mode: sideways-rl; }
  text, .tall { text-orientation: upright; }
  .plain { writing-mode: lr-tb; }
  svg text.vertical, g > tspan { writing-mode: vertical-rl; }
  :global(textPath) { -webkit-writing-mode: vertical-lr; }
  g { & text { text-orientation: sideways; } }
  a { writing-mode: tb; }
</style>
`),
  ).toEqual([
    "writing-mode: vertical-rl",
    "writing-mode: vertical-rl",
    "-webkit-writing-mode: vertical-lr",
  ]);
});
