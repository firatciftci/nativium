import "#window";
import { installWindow } from "@nativium/core/headless";
import { internals, nodeIdOf } from "@nativium/core/internal/headless";
import { transform } from "lightningcss";
import { Buffer } from "node:buffer";
import { afterAll, expect, it } from "vitest";
import type { Measured } from "#properties";
import { fixtureNames } from "#fixtures";
import { isSameStyle, PROPERTIES, SHAPES, TOLERANCE } from "#properties";
import { ORACLE_TIMEOUT, renderFixture, startOracle } from "./harness.ts";

type Look = { rect: Array<number>; styles: Record<string, string> };

installWindow();

const COMPARED = [...PROPERTIES, "mask"];
const oracle = await startOracle();

afterAll(async () => {
  await oracle.close();
});

function minified(css: string): string {
  return transform({
    filename: "fixture.css",
    code: Buffer.from(css),
    minify: true,
    errorRecovery: true,
  }).code.toString();
}

async function headless(
  name: string,
  rewrite: (css: string) => string,
): Promise<Array<Look>> {
  const { viewport } = oracle;
  const app = await renderFixture(name, { viewport }, rewrite);
  app.settle();
  for (let round = 0; round < 10; round++) await Promise.resolve();
  app.settle();
  const { core } = internals(app);
  const looks = Array.from(app.elements(), (element) => {
    const { x, y, width, height } = app.rect(element);
    const styles: Record<string, string> = {};
    for (const property of COMPARED)
      styles[property] = core.computed(nodeIdOf(element), property) ?? "";
    return { rect: [x, y, width, height], styles };
  });
  await app.destroy();
  return looks;
}

async function chromium(
  name: string,
  sheets: ReadonlyMap<string, string>,
): Promise<Array<Measured>> {
  await oracle.open(name);
  return oracle.page.evaluate(`{
    const sheets = new Map(${JSON.stringify([...sheets])});
    for (const style of document.querySelectorAll("style")) {
      const sheet = sheets.get(style.textContent);
      if (sheet != null) style.textContent = sheet;
    }
    for (const animation of document.getAnimations()) {
      animation.pause();
      animation.currentTime = 0;
    }
    measure(${JSON.stringify(COMPARED)}, ${JSON.stringify(SHAPES)});
  }`);
}

const LAYOUT_UNIT = 1 / 64;
const PIXELS = /-?\d+(?:\.\d+)?(?=px)/g;

function isRounded(want = "", got = ""): boolean {
  if (want.replaceAll(PIXELS, "0") !== got.replaceAll(PIXELS, "0"))
    return false;
  const numbers = Array.from(got.matchAll(PIXELS), Number);
  return Array.from(want.matchAll(PIXELS), Number).every(
    (value, index) =>
      Math.abs(value - (numbers[index] ?? Infinity)) <= LAYOUT_UNIT,
  );
}

function differences(
  wanted: ReadonlyArray<Look>,
  found: ReadonlyArray<Look>,
): Array<string> {
  const out: Array<string> = [];
  if (wanted.length !== found.length)
    out.push(`${wanted.length} elements, ${found.length} found`);
  for (const [index, want] of wanted.entries()) {
    const got = found[index];
    if (got == null) break;
    if (
      want.rect.some(
        (value, side) =>
          Math.abs(value - (got.rect[side] ?? Infinity)) > TOLERANCE,
      )
    )
      out.push(`#${index} rect: ${want.rect.join(" ")}; ${got.rect.join(" ")}`);
    for (const property of COMPARED)
      if (
        !isSameStyle(want.styles[property], got.styles[property]) &&
        !isRounded(want.styles[property], got.styles[property])
      )
        out.push(
          `#${index} ${property}: ${want.styles[property]}; ${got.styles[property]}`,
        );
  }
  return out;
}

it.each(fixtureNames)(
  "%s looks the same from minified CSS, or as Chromium shows that CSS",
  async (name) => {
    const sheets = new Map<string, string>();
    const written = await headless(name, (css) => css);
    const built = await headless(name, (css) => {
      sheets.set(css, minified(css));
      return sheets.get(css) ?? css;
    });
    if (differences(written, built).length > 0)
      expect(differences(await chromium(name, sheets), built)).toEqual([]);
  },
  ORACLE_TIMEOUT,
);
