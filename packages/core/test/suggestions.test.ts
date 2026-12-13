import { render } from "@nativium/svelte/headless";
import { expect, it } from "vitest";
import { dom, internals, nodeIdOf } from "#headless-internals";
import { document } from "#renderer";
import Suggestions from "./fixtures/Suggestions.svelte";

it("offers datalist suggestions while a listed field has focus, as Chromium does", async () => {
  const app = render(Suggestions);
  const { web } = internals(app);
  const fruit = document.querySelector("#fruit");
  const plain = document.querySelector("#plain");
  if (fruit == null || plain == null) throw new Error("no fields");
  const events: Array<string> = [];
  for (const type of ["input", "change"])
    fruit.addEventListener(type, () => {
      events.push(type);
    });
  fruit.focus();
  expect(web.suggestions).toEqual({
    id: nodeIdOf(fruit),
    options: [
      { value: "Apple", label: "" },
      { value: "Banana", label: "Yellow" },
    ],
  });
  app.type(dom(fruit), "yel");
  expect(web.suggestions?.options).toEqual([
    { value: "Banana", label: "Yellow" },
  ]);
  events.length = 0;
  web.suggest("Banana");
  expect(fruit.value).toBe("Banana");
  expect(events).toEqual(["input", "change"]);
  expect(web.suggestions).toBeNull();
  fruit.value = "";
  app.type(dom(fruit), "zz");
  expect(web.suggestions).toBeNull();
  app.type(dom(fruit), "");
  plain.focus();
  expect(web.suggestions).toBeNull();
  await app.destroy();
});
