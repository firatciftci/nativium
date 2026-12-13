import { render } from "@nativium/svelte/headless";
import { afterAll, expect, it } from "vitest";
import { isolatedFixture, ORACLE_TIMEOUT, startOracle } from "./harness.ts";

const FIXTURE = "RootLanguage";

const oracle = await startOracle({
  scale: Number(process.env.SN_ORACLE_SCALE ?? 1),
});
const { page } = oracle;

afterAll(async () => {
  await oracle.close();
});

function measure(paragraphs: Array<Element>): Array<Array<number>> {
  return paragraphs.map((paragraph) => {
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    return [...range.getClientRects()].map((rect) => rect.width);
  });
}

it(
  "hyphenates in the language of the root element, as Chromium does",
  async () => {
    await oracle.open(FIXTURE);
    const expected: unknown = await page.evaluate(`(() => {
      document.documentElement.setAttribute("lang", "en");
      return (${measure.toString()})([...document.querySelectorAll("p")]);
    })()`);
    const component = await isolatedFixture(FIXTURE);
    const app = render(component, { viewport: oracle.viewport });
    const paragraphs = [...app.elements()].filter(
      (element) => element.localName === "p",
    );
    const root = paragraphs[0]?.ownerDocument.documentElement;
    root?.setAttribute("lang", "en");
    app.settle();
    const actual = measure(paragraphs);
    root?.removeAttribute("lang");
    await app.destroy();
    expect(actual).toEqual(expected);
    expect(actual[0]).not.toEqual(actual[1]);
  },
  ORACLE_TIMEOUT,
);
