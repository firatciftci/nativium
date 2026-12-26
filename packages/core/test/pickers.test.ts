import { expect, it } from "vitest";
import { dom, internals, nodeIdOf } from "#headless-internals";
import { document, flush } from "#renderer";
import { resetActivation } from "#web/events";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";
import Pickers from "./fixtures/Pickers.ts";

it("takes a textarea's default value from its child text", async () => {
  const app = launch(Pickers);
  const { core } = internals(app);
  const area = (id: string): number => {
    const found = document.querySelector(`#${id}`);
    return found == null ? -1 : nodeIdOf(found);
  };
  expect(core.attribute(area("static"), "value")).toBe("multi\nline");
  expect(core.attribute(area("dynamic"), "value")).toBe("first");
  const edit = document.querySelector("button");
  if (edit == null) throw new Error("no button");
  app.tap(dom(edit));
  flush();
  expect(core.attribute(area("dynamic"), "value")).toBe("second");
  await app.destroy();
});

it("closes the native picker when its input leaves the document, as Chromium does", async () => {
  const app = launch(Counter);
  const web = internals(app).web;
  const section = document.createElement("section");
  const input = document.createElement("input");
  input.type = "color";
  section.append(input);
  document.body!.append(section);
  const events: Array<string> = [];
  input.addEventListener("input", () => {
    events.push("input");
  });
  app.tap(dom(input));
  expect(web.picker?.type).toBe("color");
  section.remove();
  expect(web.picker).toBeNull();
  document.body!.append(section);
  app.tap(dom(input));
  expect(web.picker?.type).toBe("color");
  web.choosePicked("#ff0000");
  expect(events).toEqual(["input"]);
  section.remove();
  await app.destroy();
});

it("asks the native picker and applies its choice like Chromium", async () => {
  const app = launch(Counter);
  const web = internals(app).web;
  const input = document.createElement("input");
  input.type = "date";
  input.value = "2026-12-10";
  input.setAttribute("min", "2026-01-01");
  document.body!.append(input);
  const events: Array<string> = [];
  for (const type of ["input", "change"])
    input.addEventListener(type, () => {
      events.push(type);
    });
  resetActivation();
  expect(() => {
    input.showPicker();
  }).toThrow("HTMLInputElement::showPicker() requires user activation.");
  app.tap(dom(input));
  expect(web.picker).toEqual({
    id: nodeIdOf(input),
    type: "date",
    value: "2026-12-10",
    min: "2026-01-01",
    max: "",
    step: "",
  });
  web.choosePicked("2026-12-25");
  expect(events).toEqual(["input", "change"]);
  expect(input.value).toBe("2026-12-25");
  app.tap(dom(input));
  web.choosePicked(null);
  expect(events).toEqual(["input", "change"]);
  input.disabled = true;
  expect(() => {
    input.showPicker();
  }).toThrow(
    "HTMLInputElement::showPicker() cannot be used on immutable controls.",
  );
  app.tap(dom(input));
  expect(web.picker).toBeNull();
  input.remove();
  await app.destroy();
});
