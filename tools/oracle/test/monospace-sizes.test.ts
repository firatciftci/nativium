import { removeStyle } from "@nativium/core/internal/renderer";
import { afterAll, expect, it } from "vitest";
import {
  AHEM_STYLE,
  ORACLE_TIMEOUT,
  renderFixture,
  startOracle,
} from "./harness.ts";

const FIXTURE = "MonospaceSizes";
const TAGS = new Set(["div", "span", "pre", "p", "code", "kbd", "samp", "tt"]);

const oracle = await startOracle();
const { page } = oracle;

afterAll(async () => {
  await oracle.close();
});

it(
  "sizes generic monospace text from 13px, as Chromium does",
  async () => {
    await oracle.open(FIXTURE);
    const expected: unknown = await page.evaluate(`(() => {
      for (const sheet of document.styleSheets)
        for (const [index, rule] of [...sheet.cssRules].entries())
          if (rule.selectorText === "*") sheet.deleteRule(index);
      return [...document.querySelectorAll("body *")]
        .filter((element) => ${JSON.stringify([...TAGS])}.includes(element.localName))
        .map((element) => element.localName + " " + getComputedStyle(element).fontSize);
    })()`);
    removeStyle(AHEM_STYLE);
    const app = await renderFixture(FIXTURE, { viewport: oracle.viewport });
    const actual = [...app.elements()]
      .filter((element) => TAGS.has(element.localName))
      .map(
        (element) =>
          `${element.localName} ${getComputedStyle(element).fontSize}`,
      );
    await app.destroy();
    expect(actual).toEqual(expected);
    expect(actual).toContain("pre 13px");
  },
  ORACLE_TIMEOUT,
);
