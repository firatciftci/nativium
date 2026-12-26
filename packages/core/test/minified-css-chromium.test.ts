import { chromium } from "playwright-core";
import { build } from "vite";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const ORIGIN = "https://app.test/";
const ENTRY = "\0minified-entry.css";
const FORMS = [
  "transform: translate(-50%, -50%) rotate(45deg) scale(2)",
  "transform: translate3d(10px, 0, 0) scale3d(2, 2, 1)",
  "transform: perspective(100px) rotateY(45deg) translateZ(5px)",
  "transform: matrix(1, 0, 0, 1, 10, 20) skew(10deg, 5deg)",
  "transform: rotate(calc(10deg + 20deg)) translate(calc(50% - 4px), 0)",
  "transform: var(--turn) translateX(var(--by)) scale(1.5)",
  "transform: translateX(10px)",
  "scale: 2",
  "scale: 50% 1.5",
  "translate: 10px 20px; rotate: 45deg",
  "translate: 10px 0; rotate: 0 0 1 45deg; scale: 1 1",
  "rotate: x 45deg",
  "filter: blur(2px) brightness(1.2)",
  "filter: drop-shadow(0 0 2px rgb(0 0 0 / 50%)) grayscale(50%) opacity(0.5)",
  "backdrop-filter: blur(2px) saturate(180%)",
  "mask: url(a.svg) no-repeat center / contain, linear-gradient(to right, #000 0%, transparent 100%)",
  "clip-path: inset(1px 2px round 2px / 4px) border-box",
  "clip-path: circle(10px at 50% 25%)",
  "background: url(a.png) no-repeat 25% 75% / cover, rgb(1 2 3 / 50%)",
  "background: linear-gradient(135deg, rgb(255 0 0 / 50%) 10%, blue 90%) top left / 10px 20px repeat-x border-box padding-box",
  "background-image: radial-gradient(circle at 25% 75%, red 0%, blue 100%), conic-gradient(from 90deg at 10% 20%, red, blue)",
  "grid-template: [top] 'a b' 10px [middle] 'c d' 20px [bottom] / [left] 1fr [center] minmax(10px, 2fr) [right]",
  "grid-template-areas: 'a b' 'c d'",
  "grid-template-columns: [a] repeat(2, [b] 10px [c]) [d] fit-content(20%)",
  "transition: transform 0.2s cubic-bezier(0.1, 0.2, 0.3, 0.4) 0.1s, opacity 1s steps(4, jump-end)",
  "transition-timing-function: linear(0, 0.5 20% 40%, 1), cubic-bezier(0, 0, 1, 1)",
  "animation: 2s cubic-bezier(0.1, 0.2, 0.3, 0.4) 1s infinite alternate both move",
  "will-change: transform, opacity",
  "font: italic 600 15px / 1.6 'Foo Bar', serif",
  "font: 600 15px 'Foo', 'Bar', sans-serif",
  "font: ultra-expanded 12px serif",
  "font-feature-settings: 'tnum' 1, 'liga' off",
  "font-variation-settings: 'wght' 500, 'wdth' 80",
  "border: 1px solid rgb(0 0 0 / 50%); border-radius: 1px 2px / 3px 4px",
  "border-image: linear-gradient(red, blue) 10 20% fill / 1px / 2px round stretch",
  "box-shadow: 0 0 0 1px rgb(0 0 0 / 50%), inset 0 1px #fff",
  "text-shadow: 1px 1px 2px rgb(0 0 0 / 50%), 0 0 1em #00f",
  "offset-path: path('M0 0L10 10'); offset-rotate: auto 45deg",
  "quotes: '\"' '\"' '(' ')'",
  "aspect-ratio: 16 / 9; width: 40px; height: auto",
  "color: color-mix(in srgb, red 20%, rgb(0 0 255 / 50%))",
  "inset: 1px calc(10% + 2px) auto max(1px, 2%)",
];
const PROPERTIES = [
  ...new Set(
    FORMS.flatMap((form) =>
      Array.from(form.matchAll(/(?:^|; )([a-z-]+):/g), (match) =>
        match[1] === "grid-template" ? "grid-template-rows" : (match[1] ?? ""),
      ),
    ),
  ),
  "font-size",
  "font-family",
  "line-height",
  "border-top-left-radius",
  "border-top-color",
  "display",
];
const BASE =
  "div { position: absolute; left: 100px; top: 100px; width: 20px; height: 20px; --turn: rotate(45deg) scale(2); --by: 5px }";
const written = `${BASE}\n${FORMS.map((form, index) => `.form${index} { ${form} }`).join("\n")}`;

async function minified(): Promise<string> {
  const output = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [
      {
        name: "minified-entry",
        resolveId: (id) =>
          id === ENTRY || id.endsWith(ENTRY.slice(1)) ? ENTRY : null,
        load: (id) => (id === ENTRY ? written : null),
      },
    ],
    build: {
      write: false,
      assetsInlineLimit: 0,
      rolldownOptions: { input: ENTRY, external: /^a\./ },
    },
  });
  const results = Array.isArray(output) ? output : [output];
  for (const result of results)
    if ("output" in result)
      for (const file of result.output)
        if (file.type === "asset" && file.fileName.endsWith(".css"))
          return String(file.source);
  throw new Error("the sheet did not build");
}

const { context, meta } = inject("phone");
const built = await minified();
const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(context);
await page.route(`${ORIGIN}**`, async (route) =>
  route.fulfill({
    contentType: "text/html",
    body: `<!doctype html><html><head>${meta}</head><body></body></html>`,
  }),
);
await page.goto(ORIGIN);

afterAll(async () => {
  await browser.close();
});

function looks(
  css: string,
  forms: ReadonlyArray<string>,
  properties: ReadonlyArray<string>,
): Array<Array<string>> {
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  const out = forms.map((form, index) => {
    const element = document.createElement("div");
    element.className = `form${index}`;
    document.body.append(element);
    const computed = getComputedStyle(element);
    const { x, y, width, height } = element.getBoundingClientRect();
    const look = [
      form,
      `rect: ${[x, y, width, height].map((side) => Math.round(side * 100) / 100).join(" ")}`,
      ...properties.map(
        (property) => `${property}: ${computed.getPropertyValue(property)}`,
      ),
    ];
    element.remove();
    return look;
  });
  style.remove();
  return out;
}

it("reads the CSS that Vite's minifier writes, without its spaces, as Chromium does", async () => {
  expect(built).toContain("translate(-50%,-50%)rotate(45deg)scale(2)");
  const read = async (css: string): Promise<Array<Array<string>>> =>
    page.evaluate(
      `(${looks.toString()})(${JSON.stringify(css)}, ${JSON.stringify(FORMS)}, ${JSON.stringify(PROPERTIES)})`,
    );
  const expected = [await read(written), await read(built)];
  const app = launch(Counter, { url: ORIGIN });
  const found = [written, built].map((css) => looks(css, FORMS, PROPERTIES));
  await app.destroy();
  expect(found).toEqual(expected);
});
