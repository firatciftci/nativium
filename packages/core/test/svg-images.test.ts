import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import Counter from "./fixtures/Counter.svelte";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const SOURCES: Record<string, string> = {
  sized: 'width="40" height="20"',
  sizedViewBox: 'width="40" height="20" viewBox="0 0 10 10"',
  wide: 'viewBox="0 0 100 50"',
  tall: 'viewBox="0 0 50 100"',
  bare: "",
  widthOnly: 'width="40"',
  widthViewBox: 'width="40" viewBox="0 0 100 50"',
  heightViewBox: 'height="40" viewBox="0 0 100 50"',
  percent: 'width="50%" height="100%" viewBox="0 0 100 50"',
  units: 'width="1in" height="2em"',
  zero: 'width="0" height="10"',
};

const PLACEMENTS: Array<[container: string, image: string]> = [
  ["width: 200px", ""],
  ["display: inline-block", ""],
  ["display: flex; width: 200px", ""],
  ["width: 200px", "height: 30px"],
  ["width: 200px", "width: 80px"],
  ["width: 200px", "max-width: 100px"],
  ["width: 200px; position: relative", "position: absolute"],
];

function build(
  sources: Record<string, string>,
  placements: Array<[string, string]>,
): void {
  const root = document.createElement("div");
  root.id = "svg-images";
  for (const [name, attributes] of Object.entries(sources)) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}><rect width="24" height="24" fill="red"/></svg>`;
    for (const [index, [container, style]] of placements.entries()) {
      const parent = document.createElement("div");
      parent.setAttribute("style", container);
      const image = document.createElement("img");
      image.dataset.name = name;
      image.setAttribute("style", style);
      image.src =
        index % 2 === 0
          ? `data:image/svg+xml,${encodeURIComponent(svg)}`
          : `data:image/svg+xml;base64,${btoa(svg)}`;
      parent.append(image);
      root.append(parent);
    }
  }
  document.body.append(root);
}

function measure(): Record<string, Array<string>> {
  const out: Record<string, Array<string>> = {};
  for (const image of document.querySelectorAll<HTMLImageElement>(
    "#svg-images img",
  )) {
    const { width, height } = image.getBoundingClientRect();
    const name = image.dataset.name ?? "";
    out[name] ??= [];
    out[name].push(
      `${image.complete} ${image.naturalWidth}x${image.naturalHeight} ${width.toFixed(1)}x${height.toFixed(1)}`,
    );
  }
  return out;
}

const browser = await chromium.connect(inject("chromium"));

afterAll(async () => {
  await browser.close();
});

it("sizes and lays out SVG images like Chromium", async () => {
  const page = await browser.newPage(PHONE);
  await page.setContent(
    `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
  );
  const expected: unknown = await page.evaluate(
    `(async () => {
      (${build.toString()})(${JSON.stringify(SOURCES)}, ${JSON.stringify(PLACEMENTS)});
      await Promise.all([...document.images].map((image) => image.decode().catch(() => {})));
      return (${measure.toString()})();
    })()`,
  );
  const app = render(Counter);
  installWindow();
  build(SOURCES, PLACEMENTS);
  app.settle();
  expect(measure()).toEqual(expected);
  await app.destroy();
});
