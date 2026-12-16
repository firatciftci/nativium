import { afterAll, describe, expect, it } from "vitest";
import { ORACLE_TIMEOUT, renderFixture, startOracle } from "./harness.ts";

const FIXTURE = "BorderImage";

const oracle = await startOracle();
const { page } = oracle;

afterAll(async () => {
  await oracle.close();
});

type Styled = {
  style: {
    cssText: string;
    borderImage: string;
    setProperty: (name: string, value: string) => void;
  };
};

const INPUTS = [
  "linear-gradient(red, blue) 30",
  "url(a.png) 10% 20 fill / 5px 2 / 1px 3 round space",
  "fill 10 linear-gradient(red, blue)",
  "repeat 10 / / 2px",
  "10 fill 20%",
  "none",
  "inherit",
];

function serialized(inputs: Array<string>, make: () => Styled): Array<string> {
  const out: Array<string> = [];
  for (const input of inputs) {
    const element = make();
    element.style.setProperty("border-image", input);
    out.push(`${element.style.borderImage} | ${element.style.cssText}`);
    const prefixed = make();
    prefixed.style.setProperty("-webkit-border-image", input);
    out.push(prefixed.style.cssText);
  }
  const border = make();
  border.style.cssText =
    "border-image: linear-gradient(red, blue) 30; border: 2px solid";
  out.push(border.style.cssText);
  return out;
}

async function chromium(): Promise<Array<string>> {
  await oracle.open(FIXTURE);
  return page.evaluate(
    `(${serialized.toString()})(${JSON.stringify(INPUTS)}, () => document.createElement("div"))`,
  );
}

async function headless(): Promise<Array<string>> {
  const app = await renderFixture(FIXTURE, { viewport: oracle.viewport });
  app.settle();
  const result = serialized(INPUTS, () => document.createElement("div"));
  await app.destroy();
  return result;
}

describe("border-image in the CSSOM", () => {
  it(
    "parses and serializes the shorthands as Chromium does",
    async () => {
      const expected = await chromium();
      expect(expected[0]).toBe(
        "linear-gradient(red, blue) 30 / 1 / 0 stretch | border-image: linear-gradient(red, blue) 30 / 1 / 0 stretch;",
      );
      expect(await headless()).toEqual(expected);
    },
    ORACLE_TIMEOUT,
  );
});
