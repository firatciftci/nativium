import { render } from "@nativium/svelte/headless";
import { afterAll, describe, expect, it } from "vitest";
import { isolatedFixture, ORACLE_TIMEOUT, startOracle } from "./harness.ts";

const FIXTURE = "Subgrid";

const oracle = await startOracle();
const { page } = oracle;

afterAll(async () => {
  await oracle.close();
});

function edit(root: Element): Array<Array<number>> {
  const rects: Array<Array<number>> = [];
  const measure = (): void => {
    for (const element of root.querySelectorAll(
      ":scope .cards *, :scope .outer *",
    )) {
      const { x, y, width, height } = element.getBoundingClientRect();
      rects.push([x, y, width, height]);
    }
  };
  const footer = root.querySelector(":scope .card footer");
  const inner = root.querySelector(":scope .inner .b");
  const middle = root.querySelector<HTMLElement>(":scope .middle");
  for (const [text, padding] of [
    ["A footer long enough to wrap over three lines", "9px"],
    ["Go", "0px"],
  ] as const) {
    if (footer != null) footer.textContent = text;
    if (inner != null) inner.textContent = text.slice(0, 7);
    middle?.style.setProperty("padding-left", padding);
    measure();
  }
  return rects;
}

describe("subgrid", () => {
  it(
    "lays out subgrids again when their items change, as Chromium does",
    async () => {
      await oracle.open(FIXTURE);
      const expected = await page.evaluate(
        `(${edit.toString()})(document.querySelector(".page"))`,
      );
      const component = await isolatedFixture(FIXTURE);
      const app = render(component, { viewport: oracle.viewport });
      app.settle();
      let root: Element | undefined;
      for (const element of app.elements())
        if (root == null && element.matches(".page")) root = element;
      const rects = root == null ? [] : edit(root);
      await app.destroy();
      expect(rects).toEqual(expected);
    },
    ORACLE_TIMEOUT,
  );
});
