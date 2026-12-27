import { expect, it } from "vitest";
import type {
  HeadlessAXNode as AXNode,
  Headless,
} from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import { internals } from "@nativium/core/internal/headless";
import Select from "./fixtures/Select.ts";

function findCombobox(node: AXNode): AXNode | null {
  if (node.role === "combobox") return node;
  const children = node.children ?? [];
  for (const child of children) {
    const found = findCombobox(child);
    if (found != null) return found;
  }
  return null;
}

function optionIds(app: Headless): Array<string> {
  const items = app.surfaces()[0]?.items ?? [];
  return items
    .flatMap((item) => ("children" in item ? item.children : [item]))
    .filter((item) => "id" in item)
    .map((item) => item.id);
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
  const ids = optionIds(app);
  expect(new Set(ids).size).toBe(5);
  const [apple, pear, fig, lime, kiwi] = ids;
  expect(menu?.items).toEqual([
    { kind: "radio", id: apple, title: "Apple", checked: false },
    { kind: "radio", id: pear, title: "Pear", checked: true },
    { kind: "radio", id: fig, title: "Fig", checked: false, disabled: true },
    {
      kind: "section",
      title: "Citrus",
      children: [{ kind: "radio", id: lime, title: "Lime", checked: false }],
    },
    {
      kind: "section",
      title: "Off",
      children: [
        {
          kind: "radio",
          id: kiwi,
          title: "Kiwi",
          checked: false,
          disabled: true,
        },
      ],
    },
  ]);
  expect(findCombobox(app.a11y())?.expanded).toBe(true);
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

it("picks the option that the user saw when the options change under an open picker", async () => {
  const app = launch(Select);
  const one = byClass(app, "one") as HTMLSelectElement;
  app.tap(one);
  one.prepend(new Option("First", "first"));
  app.select("Lime");
  expect(one.value).toBe("lime");
  await app.destroy();
});

it("keeps a reopened picker open when a pick or a dismissal of the old one arrives late", async () => {
  const app = launch(Select);
  const one = byClass(app, "one") as HTMLSelectElement;
  const parent = one.parentElement;
  const open = () => {
    app.tap(one);
    const shown = internals(app).natives.top();
    if (shown == null) throw new Error("no picker is open");
    return shown;
  };
  const { showing, emit } = open();
  const lime = optionIds(app)[3];
  one.remove();
  parent?.prepend(one);
  const reopened = open().showing;
  expect(reopened).not.toBe(showing);
  emit("dismissed", { showing });
  expect(open().showing).toBe(reopened);
  emit("select", { showing, id: lime });
  expect(one.value).toBe("lime");
  expect(open().showing).toBe(reopened);
  emit("dismissed", { showing: reopened });
  expect(open().showing).not.toBe(reopened);
  await app.destroy();
});
