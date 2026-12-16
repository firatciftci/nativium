import { render } from "@nativium/svelte/headless";
import { afterAll, describe, expect, it } from "vitest";
import { isolatedFixture, ORACLE_TIMEOUT, startOracle } from "./harness.ts";

const FIXTURE = "Smil";
const TIMES = [0, 0.1, 0.35, 0.6, 1.2, 1.7, 2.4];
const RECT_TOLERATED = { "getBoundingClientRect()": 1e-4 };

const oracle = await startOracle();
const { page } = oracle;

afterAll(async () => {
  await oracle.close();
});

function sample(
  root: Element,
  times: Array<number>,
): Array<Array<number | string>> {
  const svg = root.querySelector<SVGSVGElement>(":scope svg");
  const rows: Array<Array<number | string>> = [];
  if (svg == null) return rows;
  svg.pauseAnimations();
  for (const time of times) {
    svg.setCurrentTime(time);
    rows.push([time, svg.getCurrentTime(), String(svg.animationsPaused())]);
    for (const element of svg.querySelectorAll(":scope [class]")) {
      const style = getComputedStyle(element);
      const { x, y, width, height } = element.getBoundingClientRect();
      rows.push([
        element.getAttribute("class") ?? "",
        style.getPropertyValue("r"),
        style.getPropertyValue("cy"),
        style.getPropertyValue("fill"),
        style.getPropertyValue("fill-opacity"),
        style.getPropertyValue("opacity"),
        style.getPropertyValue("visibility"),
        style.getPropertyValue("stroke-dashoffset"),
        style.getPropertyValue("height"),
        x,
        y,
        width,
        height,
      ]);
    }
  }
  return rows;
}

describe("svg animation", () => {
  it(
    "animates attributes with animate, animateTransform, and set, as Chromium does",
    async () => {
      await oracle.open(FIXTURE);
      const expected = await page.evaluate(
        `(${sample.toString()})(document.querySelector(".page"), ${JSON.stringify(TIMES)})`,
      );
      const component = await isolatedFixture(FIXTURE);
      const app = render(component, { viewport: oracle.viewport });
      app.settle();
      let root: Element | undefined;
      for (const element of app.elements())
        if (root == null && element.matches(".page")) root = element;
      await Promise.resolve();
      const rows = root == null ? [] : sample(root, TIMES);
      await app.destroy();
      const limit = RECT_TOLERATED["getBoundingClientRect()"];
      expect(
        rows.map((row, i) =>
          row.map((cell, j) => {
            const want = (expected as typeof rows)[i]?.[j];
            return typeof cell === "number" &&
              typeof want === "number" &&
              Math.abs(cell - want) <= limit
              ? want
              : cell;
          }),
        ),
      ).toEqual(expected);
    },
    ORACLE_TIMEOUT,
  );
});
