import { expect, it } from "vitest";
import { nativeHost } from "#connection";
import { internals, nodeIdOf } from "#headless-internals";
import { document, hostInput, hostSelected } from "#renderer";
import { installDialogHost } from "#web/dialogs";
import { launch } from "@nativium/core/headless";
import Validation from "./fixtures/Validation.ts";

it("keeps a text field's selection in sync with the native field both ways", async () => {
  const app = launch(Validation);
  const name = app.find(
    (element): element is HTMLInputElement =>
      element.localName === "input" &&
      element.getAttribute("class")?.split(" ").includes("name") === true,
  );
  app.type(name, "hello");
  expect([name.selectionStart, name.selectionEnd]).toEqual([5, 5]);
  name.setSelectionRange(1, 3, "backward");
  expect(internals(app).web.selections.get(nodeIdOf(name))).toEqual({
    start: 1,
    end: 3,
    direction: "backward",
  });
  const events: Array<string> = [];
  for (const type of ["selectionchange", "select"])
    name.addEventListener(type, () => {
      events.push(type);
    });
  await new Promise((resolve) => setTimeout(resolve, 0));
  events.length = 0;
  internals(app).web.selectRange(nodeIdOf(name), 0, 4);
  expect([
    name.selectionStart,
    name.selectionEnd,
    name.selectionDirection,
  ]).toEqual([0, 4, "forward"]);
  expect(document.getSelection().toString()).toBe("hell");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(events).toEqual(["selectionchange", "select"]);
  internals(app).web.selectRange(nodeIdOf(name), 4, 1);
  expect([
    name.selectionStart,
    name.selectionEnd,
    name.selectionDirection,
  ]).toEqual([1, 4, "backward"]);
  internals(app).web.selectRange(nodeIdOf(name), 3, 3);
  expect(name.selectionDirection).toBe("forward");
  app.profile = "ios";
  expect(name.selectionDirection).toBe("none");
  internals(app).web.selectRange(nodeIdOf(name), 2, 2);
  app.type(name, "!");
  expect([name.value, name.selectionStart]).toEqual(["hello!", 6]);
  await app.destroy();
});

it("moves the native caret to the end when a script sets the value", async () => {
  const app = launch(Validation);
  const name = app.find(
    (element): element is HTMLInputElement =>
      element.localName === "input" &&
      element.getAttribute("class")?.split(" ").includes("name") === true,
  );
  app.type(name, "hi");
  name.setSelectionRange(1, 1);
  name.value = "hello world";
  expect(internals(app).web.selections.get(nodeIdOf(name))).toEqual({
    start: 11,
    end: 11,
    direction: "none",
  });
  await app.destroy();
});

it("keeps the native caret where the user typed in the middle of a field", async () => {
  const app = launch(Validation);
  const name = app.find(
    (element): element is HTMLInputElement =>
      element.localName === "input" &&
      element.getAttribute("class")?.split(" ").includes("name") === true,
  );
  app.type(name, "hello");
  const nodeId = nodeIdOf(name);
  internals(app).web.selectRange(nodeId, 1, 4);
  hostInput(nodeId, "hXo");
  expect(internals(app).web.selections.get(nodeId)).toEqual({
    start: 1,
    end: 4,
    direction: "forward",
  });
  expect([name.value, name.selectionStart, name.selectionEnd]).toEqual([
    "hXo",
    2,
    2,
  ]);
  await app.destroy();
});

it("puts the caret where the host left it on focus() before the script goes on, also after a dialog in the same task", async () => {
  const app = launch(Validation);
  const name = app.find(
    (element): element is HTMLInputElement =>
      element.localName === "input" &&
      element.getAttribute("class")?.split(" ").includes("name") === true,
  );
  app.type(name, "hello");
  name.blur();
  const host = nativeHost();
  if (host == null) throw new Error("no host");
  host.focus = () => [2, 2, 5];
  host.selected = hostSelected;
  installDialogHost(host);
  host.dialogPause?.();
  name.focus();
  expect([name.selectionStart, name.selectionEnd]).toEqual([2, 2]);
  name.setSelectionRange(1, 3);
  while (host.dialogResume?.() === true);
  expect([name.selectionStart, name.selectionEnd]).toEqual([1, 3]);
  await app.destroy();
});
