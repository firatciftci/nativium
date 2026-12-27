import "./setup.ts";
import { launch } from "@nativium/core/headless";
import { compile } from "tailwindcss";
import { afterAll, expect, it } from "vitest";
import "@nativium/ui";
import { webPage } from "./web.ts";

const CLASSES = [
  "open:opacity-10",
  "checked:opacity-20",
  "aria-checked:opacity-30",
  "disabled:opacity-40",
  "aria-disabled:opacity-50",
];
const compiler = await compile("@tailwind utilities;");
const css = compiler.build(CLASSES);
const { browser, page } = await webPage("index.ts");

afterAll(async () => {
  await browser.close();
});

function matches([classes, style]: readonly [
  Array<string>,
  string,
]): Array<string> {
  const markup = classes
    .map(
      (name) =>
        `<nv-menuitemcheckbox checked disabled class="${name}">Bold</nv-menuitemcheckbox>`,
    )
    .join("");
  document.body.innerHTML = `<style>${style}</style><nv-popover open class="open:opacity-10"></nv-popover><nv-select disabled class="disabled:opacity-40"></nv-select><nv-combobox disabled class="disabled:opacity-40"></nv-combobox>${markup}`;
  return [
    ...document.querySelectorAll(
      "nv-popover, nv-select, nv-combobox, nv-menuitemcheckbox",
    ),
  ]
    .filter((element) => getComputedStyle(element).opacity !== "1")
    .map((element) => `${element.localName} ${element.className}`);
}

const EXPECTED = [
  "nv-popover open:opacity-10",
  "nv-select disabled:opacity-40",
  "nv-combobox disabled:opacity-40",
  "nv-menuitemcheckbox aria-checked:opacity-30",
  "nv-menuitemcheckbox aria-disabled:opacity-50",
];

it("reaches an element's state with Tailwind's variants in Chromium", async () => {
  expect(await page.evaluate(matches, [CLASSES, css] as const)).toEqual(
    EXPECTED,
  );
});

it("reaches the same elements on the engine", async () => {
  const app = launch(() => null);
  expect(matches([CLASSES, css])).toEqual(EXPECTED);
  await app.destroy();
});
