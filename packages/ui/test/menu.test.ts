import "./setup.ts";
import { render } from "@nativium/svelte/headless";
import { expect, it } from "vitest";
import MenuItems from "./fixtures/MenuItems.svelte";

it("toggles checkbox and radio items that keep the menu open, unless onSelect cancels", async () => {
  const app = render(MenuItems);
  const byClass = (name: string): ReturnType<typeof app.find> =>
    app.find((element) => element.getAttribute("class") === name);
  const choose = (title: string): void => {
    if (app.surfaces().length === 0) app.tap(byClass("trigger"));
    app.select(title);
  };
  for (const title of ["Wrap", "Grid", "Locked", "Small"]) choose(title);
  expect(app.text(byClass("state")).trim().split(/\s+/)).toEqual([
    "true",
    "true",
    "false",
    "small",
  ]);
  await app.destroy();
});

it("keeps the native menu open and updates it when an item keeps it open, as Bits UI does", async () => {
  const app = render(MenuItems);
  const trigger = app.find(
    (element) => element.getAttribute("class") === "trigger",
  );
  const entry = (title: string): unknown =>
    (app.surfaces()[0]?.items as Array<{ title: string }> | null)?.find(
      (item) => item.title === title,
    );
  app.tap(trigger);
  app.select("Wrap");
  expect(app.surfaces()).toHaveLength(1);
  expect(trigger.dataset.state).toBe("open");
  expect(entry("Wrap")).toMatchObject({ checked: true });
  app.select("Locked");
  expect(app.surfaces()).toHaveLength(1);
  app.select("Small");
  expect(entry("Small")).toMatchObject({ checked: true });
  app.select("Reset");
  expect(app.surfaces()).toHaveLength(0);
  expect(trigger.dataset.state).toBe("closed");
  await app.destroy();
});
