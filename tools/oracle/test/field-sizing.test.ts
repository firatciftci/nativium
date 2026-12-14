import { render } from "@nativium/svelte/headless";
import { afterAll, describe, expect, it } from "vitest";
import { isolatedFixture, ORACLE_TIMEOUT, startOracle } from "./harness.ts";

const FIXTURE = "FieldSizing";

const oracle = await startOracle();
const { page } = oracle;

afterAll(async () => {
  await oracle.close();
});

type Field = {
  value: string;
  getBoundingClientRect: () => { width: number; height: number };
};

function edit(fields: Array<Field>): Array<Array<number>> {
  const sizes: Array<Array<number>> = [];
  const measure = (): void => {
    for (const field of fields) {
      const { width, height } = field.getBoundingClientRect();
      sizes.push([width, height]);
    }
  };
  for (const value of ["", "grown text", "two\nlines and more", "x"]) {
    for (const field of fields) field.value = value;
    measure();
  }
  return sizes;
}

const SELECTOR = "input.content, textarea.content";

describe("field-sizing", () => {
  it(
    "resizes text controls as their values change, as Chromium does",
    async () => {
      await oracle.open(FIXTURE);
      const expected = await page.evaluate(
        `(${edit.toString()})([...document.querySelectorAll(${JSON.stringify(SELECTOR)})].filter((field) => field.type !== "number"))`,
      );
      const component = await isolatedFixture(FIXTURE);
      const app = render(component, { viewport: oracle.viewport });
      app.settle();
      const fields = [...app.elements()].filter(
        (element): element is HTMLInputElement | HTMLTextAreaElement =>
          element.matches(SELECTOR) &&
          element.getAttribute("type") !== "number",
      );
      const sizes = edit(fields);
      await app.destroy();
      expect(sizes).toEqual(expected);
    },
    ORACLE_TIMEOUT,
  );
});
