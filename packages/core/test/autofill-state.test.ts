import { afterEach, expect, it } from "vitest";
import { installWindow } from "#dom/window";
import { nodeIdOf } from "#headless-internals";
import { didPerformAction, hostInput, nativeHost } from "#renderer";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const apps: Array<{ destroy: () => Promise<void> }> = [];

afterEach(async () => {
  installWindow();
  for (const app of apps.splice(0)) await app.destroy();
});

it("matches :autofill after the platform autofills a field until its value changes", () => {
  const app = launch(Counter);
  apps.push(app);
  installWindow();
  const form = document.createElement("form");
  const input = document.createElement("input");
  input.autocomplete = "username";
  form.append(input);
  const style = document.createElement("style");
  style.textContent = "input:autofill { color: red }";
  document.head.append(style);
  document.body.append(form);
  app.settle();
  const id = nodeIdOf(input);
  const states: Array<string> = [];
  input.addEventListener("input", () => {
    states.push(`${input.value} ${input.matches(":autofill")}`);
  });
  expect(input.matches(":autofill")).toBe(false);
  expect(didPerformAction(id, "autofill", "ada")).toBe(true);
  app.settle();
  expect(input.matches(":autofill")).toBe(true);
  expect(input.matches(":-webkit-autofill")).toBe(true);
  expect(getComputedStyle(input).color).toBe("rgb(255, 0, 0)");
  input.value = "ada";
  expect(input.matches(":autofill")).toBe(true);
  hostInput(id, "adam");
  app.settle();
  expect(input.matches(":autofill")).toBe(false);
  didPerformAction(id, "autofill", "grace");
  app.settle();
  input.value = "other";
  expect(input.matches(":autofill")).toBe(false);
  didPerformAction(id, "autofill", "grace");
  app.settle();
  form.reset();
  expect(input.matches(":autofill")).toBe(false);
  expect(didPerformAction(id, "setValue", "plain")).toBe(true);
  expect(input.matches(":autofill")).toBe(false);
  expect(states).toEqual([
    "ada true",
    "adam false",
    "grace true",
    "grace true",
    "plain false",
  ]);
});

it("commits autofill when a form submits, or after a canceled submit once the form leaves or the URL changes", () => {
  const app = launch(Counter);
  apps.push(app);
  installWindow();
  const host = nativeHost();
  if (host == null) throw new Error("the headless host is not connected");
  let commits = 0;
  host.commitAutofill = () => {
    commits += 1;
  };
  const form = document.createElement("form");
  form.method = "dialog";
  const button = document.createElement("button");
  form.append(document.createElement("input"), button);
  document.body.append(form);
  app.settle();
  button.click();
  app.settle();
  expect(commits).toBe(1);
  form.addEventListener("submit", (event) => event.preventDefault());
  button.click();
  app.settle();
  expect(commits).toBe(1);
  history.pushState(null, "", "#signed-in");
  app.settle();
  expect(commits).toBe(2);
  button.click();
  app.settle();
  app.settle();
  expect(commits).toBe(2);
  form.remove();
  app.settle();
  expect(commits).toBe(3);
  history.pushState(null, "", "#again");
  app.settle();
  expect(commits).toBe(3);
});
