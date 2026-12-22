import { expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { internals, nodeIdOf } from "#headless-internals";
import { launch } from "@nativium/core/headless";
import Validation from "./fixtures/Validation.ts";

type App = Headless;

function byClass(app: App, name: string): HTMLElement {
  return app.find((element) => element.classList.contains(name));
}

function field(app: App, name: string): HTMLInputElement {
  return app.find(
    (element): element is HTMLInputElement =>
      element.localName === "input" && element.classList.contains(name),
  );
}

it("checks lengths only after the user edits, and marks the field user-invalid once the edit is committed", async () => {
  const app = launch(Validation);
  const name = field(app, "name");
  name.value = "toolong";
  expect(name.validity.tooLong).toBe(false);
  name.value = "";
  app.type(name, "ab");
  expect(name.validity.tooShort).toBe(true);
  expect(name.validationMessage).toBe(
    "Please lengthen this text to 3 characters or more (you are currently using 2 characters).",
  );
  expect(name.matches(":user-invalid")).toBe(false);
  app.type(name, "cdefg");
  expect(name.validity.tooLong).toBe(true);
  app.blur();
  expect(name.matches(":user-invalid")).toBe(true);
  expect(app.style(name, "border-top-color")).toBe("rgb(255, 0, 0)");
  app.type(name, "");
  name.value = "abc";
  app.blur();
  expect(name.matches(":user-valid")).toBe(true);
  await app.destroy();
});

it("blocks a submit with invalid fields, fires invalid at each, and focuses the first", async () => {
  const app = launch(Validation);
  const name = field(app, "name");
  const email = field(app, "email");
  const log = byClass(app, "log");
  app.tap(byClass(app, "save"));
  expect(app.text(log)).toBe("invalid name, invalid email");
  expect(app.focused()).toBe(name);
  expect(email.matches(":user-invalid")).toBe(true);
  app.type(name, "milk");
  app.type(email, "milk@\n");
  expect(app.text(log)).toBe("invalid name, invalid email, invalid email");
  expect(app.focused()).toBe(email);
  expect(email.validationMessage).toBe(
    "Please enter a part following '@'. 'milk@' is incomplete.",
  );
  app.type(email, "shop.test\n");
  expect(app.text(log)).toBe(
    "invalid name, invalid email, invalid email, submit milk",
  );
  await app.destroy();
});

it("reports bad input when the user types something that is not a number", async () => {
  const app = launch(Validation);
  const count = field(app, "count");
  count.value = "x";
  expect([count.value, count.validity.badInput]).toEqual(["", false]);
  app.type(count, "1e");
  expect([
    count.value,
    count.validity.badInput,
    count.validationMessage,
  ]).toEqual(["", true, "Please enter a number."]);
  await app.destroy();
});

it("shows the validation bubble next to the first invalid field and hides it when the user types", async () => {
  const app = launch(Validation);
  const name = field(app, "name");
  const email = field(app, "email");
  app.tap(byClass(app, "save"));
  expect(internals(app).web.bubble).toMatchObject({
    id: nodeIdOf(name),
    message: "Please fill out this field.",
  });
  const { limit } = internals(app).web.bubble ?? { limit: 0 };
  app.keyboard(300);
  expect(internals(app).web.bubble).toMatchObject({
    id: nodeIdOf(name),
    limit: limit - 300,
  });
  app.keyboard(0);
  app.type(name, "milk");
  expect(internals(app).web.bubble).toBeNull();
  expect(email.reportValidity()).toBe(false);
  expect(internals(app).web.bubble).toMatchObject({
    id: nodeIdOf(email),
    message: "Please fill out this field.",
  });
  app.blur();
  expect(internals(app).web.bubble).toBeNull();
  expect(internals(app).web.bubbles).toHaveLength(4);
  await app.destroy();
});

it("trims a long run of spaces inside an email value in linear time", async () => {
  const app = launch(Validation);
  const email = field(app, "email");
  const value = `a${" ".repeat(300_000)}b@c.d`;
  const begun = performance.now();
  email.value = ` ${value}\t`;
  expect(email.value).toBe(value);
  expect(email.validity.typeMismatch).toBe(true);
  email.multiple = true;
  expect(email.value).toBe(value);
  expect(performance.now() - begun).toBeLessThan(2000);
  await app.destroy();
});
