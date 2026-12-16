import { render } from "@nativium/svelte/headless";
import { afterAll, describe, expect, it } from "vitest";
import { isolatedFixture, ORACLE_TIMEOUT, startOracle } from "./harness.ts";

const FIXTURE = "LayoutUnits";

function measure(root: Element): Array<Array<number | string>> {
  const scroller = root.querySelector(".scroller");
  if (scroller != null) scroller.scrollTop = 37;
  const rows: Array<Array<number | string>> = [];
  for (const element of root.querySelectorAll("*")) {
    const rect = element.getBoundingClientRect();
    const html = element as HTMLElement;
    rows.push([
      element.className,
      rect.x,
      rect.y,
      rect.width,
      rect.height,
      html.offsetLeft,
      html.offsetTop,
      html.offsetWidth,
      html.offsetHeight,
      html.clientWidth,
      html.scrollHeight,
    ]);
  }
  const text = root.querySelector(".para")?.firstChild;
  if (text != null) {
    const range = document.createRange();
    range.selectNodeContents(text);
    for (const rect of range.getClientRects())
      rows.push(["line", rect.x, rect.y, rect.width, rect.height]);
  }
  const reference = root.querySelector(".reference")?.getBoundingClientRect();
  const parent = scroller?.getBoundingClientRect();
  if (reference != null && parent != null)
    rows.push(["gap", reference.bottom - parent.top + 8]);
  return rows;
}

const TRANSFORMED = /^(?:transformed|leaf)\b/;

function settled(
  rows: Array<Array<number | string>>,
  expected: Array<Array<number | string>>,
): Array<Array<number | string>> {
  return rows.map((row, index) =>
    TRANSFORMED.test(String(row[0]))
      ? row.map((value, at) => {
          const wanted = expected[index]?.[at];
          return typeof value === "number" &&
            typeof wanted === "number" &&
            Math.abs(value - wanted) < 1e-4
            ? wanted
            : value;
        })
      : row,
  );
}

describe.each([2.625, 3])("layout units at %sx", (scale) => {
  const started = startOracle({ scale });

  afterAll(async () => {
    const oracle = await started;
    await oracle.close();
  });

  it(
    "reports geometry snapped to Blink's layout units",
    async () => {
      const oracle = await started;
      await oracle.open(FIXTURE);
      const expected = await oracle.page.evaluate<
        Array<Array<number | string>>
      >(`(${measure.toString()})(document.querySelector(".page"))`);
      const component = await isolatedFixture(FIXTURE);
      const app = render(component, { viewport: oracle.viewport });
      app.settle();
      let page: Element | undefined;
      for (const element of app.elements())
        if (page == null && element.matches(".page")) page = element;
      const actual = page == null ? [] : measure(page);
      await app.destroy();
      expect(settled(actual, expected)).toEqual(expected);
    },
    ORACLE_TIMEOUT,
  );
});
