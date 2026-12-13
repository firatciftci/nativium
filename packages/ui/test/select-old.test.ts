import "./setup.ts";
import { nodeIdOf } from "@nativium/core/internal/headless";
import { render } from "@nativium/svelte/headless";
import { afterEach, expect, it } from "vitest";
import Select from "./fixtures/Select.svelte";

type App = ReturnType<typeof render>;
const apps: Array<App> = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.destroy();
});

function open(): App {
  const app = render(Select);
  apps.push(app);
  return app;
}

function byClass(target: App, name: string): HTMLElement {
  return target.find((element) =>
    (element.getAttribute("class") ?? "").split(" ").includes(name),
  );
}

function text(target: App, name: string): string {
  return target.text(byClass(target, name)).replaceAll(/\s+/g, " ").trim();
}

it("presents a single select as a native radio menu anchored to its trigger", () => {
  const target = open();
  const trigger = byClass(target, "fruit-trigger");
  expect(trigger.getAttribute("role")).toBe("combobox");
  expect(trigger.getAttribute("aria-haspopup")).toBe("listbox");
  expect(text(target, "fruit-value")).toBe("Apple");
  target.tap(trigger);
  const [menu] = target.surfaces();
  expect(menu?.name).toBe("menu");
  expect(menu?.props.anchor).toBe(nodeIdOf(trigger));
  expect(menu?.items).toMatchObject([
    {
      kind: "section",
      title: "Fruits",
      children: [
        { kind: "radio", title: "Apple", checked: true },
        { kind: "radio", title: "Banana", checked: false },
        { kind: "radio", title: "Cherry", disabled: true },
      ],
    },
  ]);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  target.select("Banana");
  expect(text(target, "state")).toBe("banana none banana");
  expect(text(target, "fruit-value")).toBe("Banana");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  const input = target.find(
    (element) =>
      element.localName === "input" && element.getAttribute("name") === "fruit",
  );
  expect((input as HTMLInputElement).value).toBe("banana");
});

it("does not deselect the chosen value of a single select", () => {
  const target = open();
  target.tap(byClass(target, "fruit-trigger"));
  target.select("Apple");
  expect(text(target, "state")).toBe("apple none -");
});

it("toggles values of a multiple select as native checkbox items", () => {
  const target = open();
  const trigger = byClass(target, "toppings-trigger");
  expect(trigger.dataset.placeholder).toBe("");
  expect(text(target, "toppings-value")).toBe("No toppings");
  target.tap(trigger);
  expect(target.surfaces()[0]?.items).toMatchObject([
    { kind: "checkbox", title: "Nuts", checked: false },
    { kind: "checkbox", title: "Honey", checked: false },
  ]);
  target.select("Nuts");
  expect(target.surfaces()[0]?.items).toMatchObject([
    { title: "Nuts", checked: true },
    { title: "Honey", checked: false },
  ]);
  target.select("Honey");
  expect(text(target, "state")).toBe("apple nuts+honey -");
  expect(text(target, "toppings-value")).toBe("Nuts, Honey");
  expect(trigger.dataset.placeholder).toBeUndefined();
  target.select("Nuts");
  expect(text(target, "state")).toBe("apple honey -");
});
