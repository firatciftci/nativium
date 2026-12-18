import { expect, it } from "vitest";
import type {
  HeadlessAXNode as AXNode,
  Headless,
} from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import Select from "./fixtures/Select.ts";

function findRole(node: AXNode, role: string): AXNode | null {
  if (node.role === role) return node;
  const children = node.children ?? [];
  for (const child of children) {
    const found = findRole(child, role);
    if (found != null) return found;
  }
  return null;
}

function byClass(app: Headless, name: string): HTMLElement {
  return app.find(
    (element) =>
      element.getAttribute("class")?.split(" ").includes(name) === true,
  );
}

it("opens a native picker on tap and fires input then change for a pick", async () => {
  const app = launch(Select);
  const one = byClass(app, "one") as HTMLSelectElement;
  app.tap(one);
  const [menu] = app.surfaces();
  expect(menu?.props.mode).toBe("picker");
  expect(menu?.items).toEqual([
    { kind: "radio", id: "0", title: "Apple", checked: false },
    { kind: "radio", id: "1", title: "Pear", checked: true },
    { kind: "radio", id: "2", title: "Fig", checked: false, disabled: true },
    {
      kind: "section",
      title: "Citrus",
      children: [{ kind: "radio", id: "3", title: "Lime", checked: false }],
    },
    {
      kind: "section",
      title: "Off",
      children: [
        {
          kind: "radio",
          id: "4",
          title: "Kiwi",
          checked: false,
          disabled: true,
        },
      ],
    },
  ]);
  expect(findRole(app.a11y(), "combobox")?.expanded).toBe(true);
  app.select("Lime");
  expect(app.surfaces()).toEqual([]);
  expect(app.text(byClass(app, "state"))).toBe(
    "lime|b|input:one:lime change:one:lime",
  );
  expect(one.matches(":focus")).toBe(true);
  await app.destroy();
});

it("toggles tapped options of a listbox in place, as Chrome does on touch", async () => {
  const app = launch(Select);
  const many = byClass(app, "many") as HTMLSelectElement;
  const [a, b] = [...many.options];
  if (a == null || b == null) throw new Error("missing options");
  app.tap(a);
  expect(app.surfaces()).toEqual([]);
  app.tap(b);
  expect(app.text(byClass(app, "state"))).toBe(
    "pear|a|input:many:a change:many:a input:many:a change:many:a",
  );
  await app.destroy();
});

it("steps through enabled options with arrow keys and opens on Space", async () => {
  const app = launch(Select);
  const one = byClass(app, "one") as HTMLSelectElement;
  one.focus();
  app.hardwareKey("ArrowDown");
  expect(one.value).toBe("lime");
  app.hardwareKey("End");
  expect(one.value).toBe("lime");
  app.hardwareKey("ArrowUp");
  app.hardwareKey("Home");
  expect(one.value).toBe("apple");
  app.hardwareKey("ArrowUp");
  expect(app.surfaces()).toEqual([]);
  app.hardwareKey(" ");
  expect(app.surfaces()).toHaveLength(1);
  expect(app.text(byClass(app, "state"))).toBe(
    "apple|b|input:one:lime change:one:lime input:one:pear change:one:pear input:one:apple change:one:apple",
  );
  await app.destroy();
});

it("ignores taps on a disabled select and fires nothing for script changes", async () => {
  const app = launch(Select);
  app.tap(byClass(app, "off"));
  expect(app.surfaces()).toEqual([]);
  const one = byClass(app, "one") as HTMLSelectElement;
  one.value = "apple";
  one.selectedIndex = 3;
  app.settle();
  expect(app.text(byClass(app, "state"))).toBe("pear|b|");
  await app.destroy();
});

it("closes the native picker when its select leaves the document, as Chromium does", async () => {
  const app = launch(Select);
  const one = byClass(app, "one") as HTMLSelectElement;
  const parent = one.parentElement;
  app.tap(one);
  expect(app.surfaces()).toHaveLength(1);
  one.remove();
  expect(app.surfaces()).toEqual([]);
  parent?.append(one);
  app.tap(one);
  expect(app.surfaces()).toHaveLength(1);
  app.select("Lime");
  expect(app.surfaces()).toEqual([]);
  await app.destroy();
});
