import { render } from "@nativium/svelte/headless";
import { afterAll, describe, expect, it } from "vitest";
import { isolatedFixture, ORACLE_TIMEOUT, startOracle } from "./harness.ts";

const FIXTURE = "FirstLine";

const oracle = await startOracle();
const { page } = oracle;

afterAll(async () => {
  await oracle.close();
});

function probe(): Array<string> {
  const out: Array<string> = [];
  const host = document.createElement("p");
  const lines = (): string => {
    const range = document.createRange();
    range.selectNodeContents(host);
    return [...range.getClientRects()]
      .map((rect) => [rect.x, rect.y, rect.width, rect.height].join(","))
      .join(" | ");
  };
  const style = document.createElement("style");
  document.head.append(style);
  host.className = "probe";
  host.textContent = "aa bb cc dd ee ff gg";
  document.body.append(host);
  out.push(lines());
  style.textContent =
    ".probe { width: 100px; font-size: 10px; } .probe::first-line { font-size: 20px; letter-spacing: 1px; color: rgb(1 2 3); margin: 9px; display: block; }";
  out.push(lines());
  const computed = getComputedStyle(host, "::first-line");
  for (const name of [
    "font-size",
    "letter-spacing",
    "color",
    "margin-left",
    "display",
    "width",
  ])
    out.push(`${name} ${computed.getPropertyValue(name)}`);
  host.textContent = "xx yy zz";
  out.push(lines());
  host.classList.add("probe-off");
  style.textContent +=
    " .probe-off::first-line { font-size: inherit; letter-spacing: normal; }";
  out.push(lines());
  host.remove();
  style.remove();
  return out;
}

async function chromium(): Promise<Array<string>> {
  await oracle.open(FIXTURE);
  return page.evaluate(`(${probe.toString()})()`);
}

async function headless(): Promise<Array<string>> {
  const component = await isolatedFixture(FIXTURE);
  const app = render(component, { viewport: oracle.viewport });
  app.settle();
  const result = probe();
  await app.destroy();
  return result;
}

describe("::first-line", () => {
  it(
    "restyles and relays the first line as Chromium does",
    async () => {
      const expected = await chromium();
      expect(expected[3]).toBe("letter-spacing 1px");
      expect(await headless()).toEqual(expected);
    },
    ORACLE_TIMEOUT,
  );
});
