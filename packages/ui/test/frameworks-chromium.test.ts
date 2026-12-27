import { svelte } from "@sveltejs/vite-plugin-svelte";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterAll, expect, it } from "vitest";
import type { Elements } from "@nativium/ui";
import type * as Fixture from "./fixtures/frameworks.ts";
import { webPage } from "./web.ts";

type Booleans<Attributes> = {
  [Name in keyof Attributes]: [Attributes[Name]] extends [boolean]
    ? Name
    : never;
}[keyof Attributes];

type BooleanName = {
  [Tag in keyof Elements]: Booleans<Elements[Tag]["attributes"]>;
}[keyof Elements];

const { browser, page } = await webPage("../test/fixtures/frameworks.ts", [
  svelte({ configFile: false }),
]);

afterAll(async () => {
  await browser.close();
});

const BOOLEANS: Record<BooleanName, keyof Elements> = {
  backHidden: "nv-navigation-bar",
  checked: "nv-menuitemcheckbox",
  context: "nv-menu",
  destructive: "nv-menuitemcheckbox",
  disabled: "nv-menuitemcheckbox",
  keepOpen: "nv-menuitemcheckbox",
  multiple: "nv-select",
  nonModal: "nv-sheet",
  open: "nv-sheet",
  required: "nv-select",
};
const VALUES = [true, false, null, undefined];
const FRAMEWORKS = ["preact", "react", "svelte", "vue"];

async function run<Name extends Exclude<keyof typeof Fixture, "IsKept">>(
  name: Name,
  ...args: Parameters<(typeof Fixture)[Name]>
): Promise<unknown> {
  return page.evaluate(
    ([key, values]) =>
      (Reflect.get(globalThis, key) as (...each: typeof values) => unknown)(
        ...values,
      ),
    [name, args as ReadonlyArray<unknown>] as const,
  );
}

async function click(name: string): Promise<void> {
  await page.getByText(name, { exact: true }).click();
  await page.waitForTimeout(50);
}

const spellings = Object.entries(BOOLEANS).flatMap(([name, tag]) =>
  Array.from(new Set([name, name.toLowerCase()]), (spelling) => ({
    spelling,
    tag,
  })),
);

it.each(
  FRAMEWORKS.flatMap((framework) =>
    spellings.map((each) => ({ framework, ...each })),
  ),
)("$framework sets $spelling on $tag", async ({ framework, spelling, tag }) => {
  const isIgnored = framework === "preact" && spelling === "checked";
  for (const value of VALUES)
    for (const before of VALUES) {
      const values = [before, value];
      const last = isIgnored ? (value ?? before) : value;
      expect([
        values,
        await run("show", framework, tag, spelling, values),
      ]).toEqual([values, last === true]);
    }
});

it.each(spellings)(
  "react's server render sets $spelling on $tag",
  async ({ spelling, tag }) => {
    for (const value of VALUES) {
      const html = renderToString(createElement(tag, { [spelling]: value }));
      expect([html, await run("parse", html, tag, spelling)]).toEqual([
        html,
        value === true,
      ]);
    }
  },
);

it.each(FRAMEWORKS)(
  "a click handler in %s can keep a menu open, and stopping the event can't",
  async (framework) => {
    expect(await run("choose", framework, "preventDefault")).toEqual({
      isOpen: true,
      isChecked: false,
    });
    expect(await run("choose", framework, "stopPropagation")).toEqual({
      isOpen: false,
      isChecked: true,
    });
  },
);

it.each(FRAMEWORKS)(
  "a menu item in %s that the app controls stays as the app's state says",
  async (framework) => {
    await run("control", framework, false);
    await click("bold");
    await click("large");
    expect(await run("controlled")).toEqual({
      state: "true large",
      checked: ["bold", "large"],
      log: [
        "click bold true",
        "change bold true",
        "click large true",
        "change large true",
      ],
    });
    await click("bold");
    await click("large");
    expect(await run("controlled")).toMatchObject({
      state: "false large",
      checked: ["large"],
    });
    await run("control", framework, true);
    await click("bold");
    await click("large");
    expect(await run("controlled")).toEqual({
      state: "false small",
      checked: ["small"],
      log: ["click bold true", "click large true"],
    });
  },
);
