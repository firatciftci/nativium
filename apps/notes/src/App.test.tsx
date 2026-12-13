import type { HeadlessOptions } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import { onSettle } from "@nativium/core/integration";
import { render } from "preact";
import { setupRerender } from "preact/test-utils";
import { expect, it } from "vitest";
import { App } from "./App.tsx";

onSettle(setupRerender());

function open(options?: HeadlessOptions) {
  return launch((body) => {
    render(<App />, body);
    return () => render(null, body);
  }, options);
}

async function frame(app: ReturnType<typeof open>): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20));
  app.settle();
}

it("adds, pins, edits, finds, and deletes notes", async () => {
  const localStorage = new Map<string, string>();
  const app = open({ localStorage });
  const texts = (): Array<string> =>
    [...app.elements()]
      .filter((element) => element.matches("li p"))
      .map((element) => app.text(element));
  const find = (selector: string) =>
    app.find((element) => element.matches(selector));

  for (const text of ["Milk", "Bread"]) {
    app.type(find(".new"), text);
    app.tap(find(".add"));
  }
  expect(texts()).toEqual(["Bread", "Milk"]);

  app.tap(find("li:last-child .more"));
  app.select("Pin");
  expect(texts()).toEqual(["Milk", "Bread"]);
  expect(app.text(find(".pin"))).toBe("Unpin");

  app.tap(find("li:first-child .edit"));
  app.type(find("li textarea"), ", two pints");
  app.tap(find(".save"));
  expect(texts()).toEqual(["Milk, two pints", "Bread"]);

  app.type(find(".search"), "pint");
  expect(texts()).toEqual(["Milk, two pints"]);
  expect(app.text(find(".found"))).toBe("1 note");

  app.tap(find(".more"));
  app.select("Delete");
  expect(app.surfaces().map((surface) => surface.name)).toEqual(["alert"]);
  app.tap(find(".cancel"));
  await frame(app);
  expect(texts()).toEqual(["Milk, two pints"]);
  app.tap(find(".more"));
  app.select("Delete");
  expect(app.surfaces().map((surface) => surface.name)).toEqual(["alert"]);
  app.tap(find(".confirm"));
  await frame(app);
  expect(texts()).toEqual([]);
  expect(app.surfaces()).toEqual([]);
  await app.destroy();

  const relaunched = open({ localStorage });
  expect(relaunched.text(relaunched.byTag("ul"))).toContain("Bread");
  await relaunched.destroy();
});
