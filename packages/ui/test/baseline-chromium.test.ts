import "./setup.ts";
import { launch } from "@nativium/core/headless";
import { readFileSync } from "node:fs";
import { afterAll, expect, it } from "vitest";
import "@nativium/ui";
import { webPage } from "./web.ts";

const CSS = readFileSync(
  new URL("../src/baseline.css", import.meta.url),
  "utf8",
);

function scenario(css: string): Array<string> {
  document.body.innerHTML = `<nv-dialog>Dialog</nv-dialog><nv-sheet>Sheet</nv-sheet><button id="more">More</button><nv-menu for="more"><nv-menuitem>Item</nv-menuitem></nv-menu><nv-popover>Popover</nv-popover>`;
  const style = document.createElement("style");
  style.textContent = css;
  const properties = [
    "padding-top",
    "border-top-style",
    "border-top-left-radius",
    "background-color",
    "color",
    "min-width",
    "opacity",
  ];
  const read = (isStyled = true): Array<string> => {
    const log: Array<string> = [];
    for (const element of document.querySelectorAll(
      "nv-dialog, nv-sheet, nv-menu, nv-popover",
    )) {
      const parts = element.shadowRoot?.querySelectorAll("[part]") ?? [];
      for (const part of parts) {
        const computed = getComputedStyle(part);
        log.push(
          `${element.localName}::part(${part.getAttribute("part") ?? ""}) ${properties.map((name) => computed.getPropertyValue(name)).join(" ")} ${isStyled ? getComputedStyle(part, "::backdrop").backgroundColor : ""}`,
        );
      }
    }
    return log;
  };
  const without = read(false);
  document.head.append(style);
  const baseline = read();
  const own = document.createElement("style");
  own.textContent =
    "nv-sheet::part(dialog)::backdrop { background-color: rgb(1 2 3 / 0.5); }";
  document.head.append(own);
  const overridden = read();
  own.remove();
  style.remove();
  return [...baseline, "-- own", ...overridden, "-- dropped", ...without];
}

const { browser, page } = await webPage("index.ts");
const app = launch(() => null);

afterAll(async () => {
  await browser.close();
  await app.destroy();
});

const chromium = await page.evaluate(scenario, CSS);
const native = scenario(CSS);

it("draws the baseline look and drops it as in Chromium", () => {
  expect(chromium).toContain(
    "nv-dialog::part(dialog) 16px solid 0px rgb(255, 255, 255) rgb(0, 0, 0) 0px 1 rgba(0, 0, 0, 0.1)",
  );
  expect(chromium).toContain(
    "nv-sheet::part(dialog) 16px none 12px rgb(255, 255, 255) rgb(0, 0, 0) 0px 1 rgba(1, 2, 3, 0.5)",
  );
  expect(native).toEqual(chromium);
});
