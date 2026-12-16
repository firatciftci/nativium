import { expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { scrollState } from "#headless-internals";
import { launch } from "@nativium/core/headless";
import Form from "./fixtures/Form.ts";
import Toggles from "./fixtures/Toggles.ts";

function byClass(app: Headless, name: string): HTMLElement {
  return app.find((element) =>
    (element.getAttribute("class") ?? "").split(" ").includes(name),
  );
}

function field(app: Headless, name: string): HTMLInputElement {
  return app.find(
    (element): element is HTMLInputElement =>
      element.localName === "input" &&
      (element.getAttribute("class") ?? "").split(" ").includes(name),
  );
}

it("binds text, number, checkbox, radio, and group values through typing and taps", async () => {
  const app = launch(Form);
  const state = byClass(app, "state");
  app.type(byClass(app, "title"), "milk");
  app.type(byClass(app, "amount"), "2");
  app.tap(byClass(app, "done"));
  app.tap(byClass(app, "s"));
  app.tap(byClass(app, "tag-b"));
  app.tap(byClass(app, "tag-a"));
  expect(app.text(state)).toBe("milk|12|true|s|a,b|false|");
  app.tap(byClass(app, "tag-b"));
  app.type(byClass(app, "amount"), "");
  expect(app.text(state)).toBe("milk|12|true|s|a|false|");
  expect(field(app, "m").checked).toBe(false);
  await app.destroy();
});

it("reverts a checkbox when its click is canceled", async () => {
  const app = launch(Form);
  const guarded = field(app, "guarded");
  app.tap(guarded);
  expect(guarded.checked).toBe(false);
  expect(app.text(byClass(app, "state"))).toContain("|false|");
  await app.destroy();
});

it("submits on Enter, fires change on commit, and persists to localStorage", async () => {
  const storage = new Map<string, string>();
  const app = launch(Form, { localStorage: storage });
  const title = field(app, "title");
  app.type(title, "bread\n");
  expect(app.text(byClass(app, "submitted"))).toBe("bread");
  expect(title.value).toBe("");
  expect(app.focused()).toBe(title);
  app.tap(byClass(app, "state"));
  expect(app.focused().localName).toBe("body");
  expect(app.text(byClass(app, "events"))).toBe("focus,input,change,blur");
  expect(storage.get("saved")).toBe("bread");
  await app.destroy();

  const again = launch(Form, { localStorage: storage });
  expect(again.text(byClass(again, "saved"))).toBe("bread");
  await again.destroy();
});

it("focuses a textarea through its label and keeps newlines", async () => {
  const app = launch(Form);
  const notes = app.byTag("textarea");
  app.tap(app.find((element) => element.getAttribute("for") === "notes"));
  expect(app.focused()).toBe(notes);
  app.type(notes, "a\nb");
  expect(notes.value).toBe("a\nb");
  await app.destroy();
});

it("scrolls an overflow container and clamps to its range", async () => {
  const app = launch(Form);
  const scroller = byClass(app, "scroller");
  expect(scrollState(app, scroller)).toMatchObject({
    axes: 3,
    contentHeight: 400,
  });
  app.scroll(scroller, 0, 1000);
  expect(scroller.scrollTop).toBe(300);
  scroller.scrollTop = 50;
  expect(scrollState(app, scroller).y).toBe(50);
  await app.destroy();
});

it("resolves env(safe-area-inset-*) from the viewport", async () => {
  const plain = launch(Form);
  expect(plain.style(byClass(plain, "safe"), "padding-top")).toBe("0px");
  await plain.destroy();
  const notched = launch(Form, {
    viewport: { width: 390, height: 844, safeArea: [47, 0, 34, 0] },
  });
  expect(notched.style(byClass(notched, "safe"), "padding-top")).toBe("47px");
  await notched.destroy();
});

it("resolves system colors and form controls from the used color-scheme", async () => {
  const light = launch(Form, {
    viewport: { width: 390, height: 844, dark: true },
  });
  expect(light.style(byClass(light, "title"), "background-color")).toBe(
    "rgb(255, 255, 255)",
  );
  const scheme = byClass(light, "scheme");
  expect(light.style(scheme, "background-color")).toBe("rgb(59, 59, 59)");
  expect(light.style(scheme, "color")).toBe("rgb(255, 255, 255)");
  expect(light.style(byClass(light, "only-light"), "color")).toBe(
    "rgb(0, 0, 0)",
  );
  await light.destroy();
  const day = launch(Form, {
    viewport: { width: 390, height: 844, dark: false },
  });
  expect(day.style(byClass(day, "scheme"), "background-color")).toBe(
    "rgb(255, 255, 255)",
  );
  await day.destroy();
});

it("binds indeterminate and open both ways", async () => {
  const app = launch(Toggles);
  const mixed = field(app, "mixed");
  const state = byClass(app, "state");
  expect(mixed.indeterminate).toBe(true);
  app.tap(mixed);
  expect(mixed.indeterminate).toBe(false);
  expect(app.text(state)).toBe("false|false");
  app.tap(byClass(app, "reset"));
  expect(mixed.indeterminate).toBe(true);
  app.tap(byClass(app, "summary"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(app.text(state)).toBe("true|true");
  await app.destroy();
});

function assigned(tag: string, name: string, value: unknown): unknown {
  const element = document.createElement(tag);
  Reflect.set(element, name, value);
  return Reflect.get(element, name);
}

it("converts what scripts assign to the members of form controls, as Web IDL does", () => {
  for (const tag of ["input", "textarea"]) {
    expect(assigned(tag, "value", 1)).toBe("1");
    expect(assigned(tag, "value", null)).toBe("");
    expect(assigned(tag, "defaultValue", null)).toBe("null");
  }
  expect(assigned("option", "value", 1)).toBe("1");
  expect(assigned("option", "value", null)).toBe("null");
  expect(assigned("option", "selected", 1)).toBe(true);
  expect(assigned("input", "checked", undefined)).toBe(false);
  expect(assigned("label", "htmlFor", 1)).toBe("1");
});
