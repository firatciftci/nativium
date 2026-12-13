import { render } from "@nativium/svelte/headless";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { installWindow } from "#dom/window";
import { nodeIdOf } from "#headless-internals";
import { didPerformAction, hostInput, nativeHost } from "#renderer";
import Counter from "./fixtures/Counter.svelte";

const setup: { app?: Headless } = {};

beforeEach(() => {
  setup.app = render(Counter);
  const host = nativeHost();
  if (host == null) throw new Error("the headless host is not connected");
  host.url = "https://app.test/notes/";
  installWindow();
});

afterEach(async () => {
  installWindow();
  await setup.app?.destroy();
});

function app(): Headless {
  if (setup.app == null) throw new Error("no app");
  return setup.app;
}

async function rejection(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "resolved";
  } catch (error) {
    return error instanceof Error
      ? `${error.name}: ${error.message}`
      : String(error);
  }
}

async function readWith(formats: unknown): Promise<Array<ClipboardItem>> {
  const read: (formats: unknown) => Promise<Array<ClipboardItem>> =
    navigator.clipboard.read.bind(navigator.clipboard);
  return read(formats);
}

it("writes and reads text, HTML, and PNG items", async () => {
  await navigator.clipboard.write([
    new ClipboardItem({
      "text/plain": "plain",
      "text/html":
        '<p style="color:red" onclick="x()">rich<script>bad()</script></p>',
    }),
  ]);
  expect(app().copied()).toEqual({
    text: "plain",
    html: '<html><head></head><body><p style="color:red" onclick="x()">rich<script>bad()</script></p></body></html>',
  });
  const [item] = await navigator.clipboard.read();
  expect(item?.types).toEqual(["text/plain", "text/html"]);
  const sanitized = await item?.getType("text/html");
  expect(await sanitized?.text()).toBe('<p style="color:red">rich</p>');
  const [raw] = await readWith({ unsanitized: ["text/html"] });
  const unsanitized = await raw?.getType("text/html");
  expect(await unsanitized?.text()).toContain("<script>");
  await expect(navigator.clipboard.readText()).resolves.toBe("plain");

  const png = Uint8Array.from([
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0,
    0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 0, 73, 69, 78, 68, 174,
    66, 96, 130,
  ]);
  await navigator.clipboard.write([
    new ClipboardItem({ "image/png": new Blob([png], { type: "image/png" }) }),
  ]);
  const [image] = await navigator.clipboard.read();
  expect(image?.types).toEqual(["image/png"]);
  const blob = await image?.getType("image/png");
  expect(blob?.size).toBe(png.length);
  await expect(navigator.clipboard.readText()).resolves.toBe("");
});

it("throws Chromium's errors", async () => {
  expect(() => new ClipboardItem({})).toThrow(
    "Failed to construct 'ClipboardItem': Empty dictionary argument",
  );
  expect(
    [
      "text/plain",
      "text/html",
      "image/png",
      "image/svg+xml",
      "image/jpeg",
      "web text/custom",
      "web ",
    ].map((type) => ClipboardItem.supports(type)),
  ).toEqual([true, true, true, true, false, true, false]);
  expect(
    await rejection(
      new ClipboardItem({ "text/plain": "a" }).getType("text/html"),
    ),
  ).toBe(
    "NotFoundError: Failed to execute 'getType' on 'ClipboardItem': The type was not found",
  );
  expect(
    await rejection(
      navigator.clipboard.write([
        new ClipboardItem({ "text/plain": "a" }),
        new ClipboardItem({ "text/plain": "b" }),
      ]),
    ),
  ).toBe(
    "NotAllowedError: Failed to execute 'write' on 'Clipboard': Support for multiple ClipboardItems is not implemented.",
  );
  expect(
    await rejection(
      navigator.clipboard.write([
        new ClipboardItem({ "application/json": "{}" }),
      ]),
    ),
  ).toBe(
    "NotAllowedError: Failed to execute 'write' on 'Clipboard': Type application/json not supported on write.",
  );
  expect(
    await rejection(
      navigator.clipboard.write([
        new ClipboardItem({
          "image/png": new Blob(["x"], { type: "image/png" }),
        }),
      ]),
    ),
  ).toBe(
    "DataError: Failed to execute 'write' on 'Clipboard': Failed to read or decode ClipboardItemData for type image/png.",
  );
  expect(
    await rejection(
      navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": new Blob(["x"], { type: "text/html" }),
        }),
      ]),
    ),
  ).toBe(
    "NotAllowedError: Failed to execute 'write' on 'Clipboard': Type text/plain does not match the blob's type text/html",
  );
  expect(await rejection(readWith({ unsanitized: ["text/plain"] }))).toBe(
    "NotAllowedError: Failed to execute 'read' on 'Clipboard': The unsanitized type text/plain is not supported.",
  );
  app().denyPaste(true);
  expect(await rejection(navigator.clipboard.readText())).toBe(
    "NotAllowedError: Failed to execute 'readText' on 'Clipboard': Read permission denied.",
  );
});

it("follows Safari's user activation rule on iOS", async () => {
  app().profile = "ios";
  expect(await rejection(navigator.clipboard.writeText("x"))).toBe(
    "NotAllowedError: The request is not allowed by the user agent or the platform in the current context, possibly because the user denied permission.",
  );
  const button = document.createElement("button");
  button.textContent = "copy";
  document.body.append(button);
  const written: Array<Promise<void>> = [];
  button.addEventListener("click", () => {
    written.push(navigator.clipboard.writeText("from a tap"));
  });
  app().tap(button);
  await Promise.all(written);
  expect(app().copied()?.text).toBe("from a tap");
  button.remove();
});

it("fires paste and insertFromPaste before a text field takes the pasted text", () => {
  const input = document.createElement("input");
  document.body.append(input);
  app().settle();
  const events: Array<unknown> = [];
  input.addEventListener("paste", (event) => {
    const data = event.clipboardData;
    data?.setData("text/plain", "changed");
    events.push([
      event.type,
      event.cancelable,
      event.composed,
      data?.types,
      data?.getData("text"),
      data?.getData("text/html"),
      data?.items.length,
    ]);
  });
  for (const type of ["beforeinput", "input"])
    input.addEventListener(type, (event) => {
      events.push([
        type,
        (event as InputEvent).inputType,
        (event as InputEvent).data,
      ]);
    });
  input.addEventListener("keydown", () => {
    events.push("keydown");
  });
  app().setClipboard({ "text/plain": "pasted", "text/html": "<b>pasted</b>" });
  expect(app().paste(input)).toBe(true);
  expect(input.value).toBe("pasted");
  expect(events).toEqual([
    [
      "paste",
      true,
      true,
      ["text/plain", "text/html"],
      "pasted",
      "<b>pasted</b>",
      2,
    ],
    ["beforeinput", "insertFromPaste", "pasted"],
    ["input", "insertFromPaste", "pasted"],
  ]);
  events.length = 0;
  input.addEventListener("paste", (event) => event.preventDefault());
  expect(app().paste(input)).toBe(false);
  expect(input.value).toBe("pasted");
  input.remove();
});

it("fires historyUndo instead of a typed edit when a native text field undoes", () => {
  app().profile = "ios";
  const input = document.createElement("input");
  input.value = "abab";
  document.body.append(input);
  app().settle();
  input.focus();
  input.setSelectionRange(0, 0);
  app().settle();
  const events: Array<unknown> = [];
  for (const type of ["keydown", "beforeinput", "input", "keyup"])
    input.addEventListener(type, (event) => {
      events.push(
        event instanceof InputEvent
          ? [type, event.inputType, event.data]
          : [type],
      );
    });
  const id = nodeIdOf(input);
  expect(didPerformAction(id, "history", "undo")).toBe(true);
  hostInput(id, "ab");
  input.setSelectionRange(0, 0);
  didPerformAction(id, "history", "");
  app().settle();
  expect(input.value).toBe("ab");
  expect([input.selectionStart, input.selectionEnd]).toEqual([2, 2]);
  expect(events).toEqual([
    ["beforeinput", "historyUndo", null],
    ["input", "historyUndo", null],
  ]);
  events.length = 0;
  input.addEventListener("beforeinput", (event) => event.preventDefault());
  expect(didPerformAction(id, "history", "redo")).toBe(false);
  hostInput(id, "abab");
  app().settle();
  expect(input.value).toBe("ab");
  expect(events).toEqual([["beforeinput", "historyRedo", null]]);
  input.remove();
});

it("copies, cuts, and pastes in an editing host through the editor session", () => {
  app().profile = "ios";
  const editor = document.createElement("div");
  editor.contentEditable = "true";
  editor.textContent = "ab";
  document.body.append(editor);
  app().settle();
  editor.focus();
  app().settle();
  const text = editor.firstChild;
  if (text == null) throw new Error("no text");
  getSelection()?.setBaseAndExtent(text, 0, text, 2);
  app().settle();
  const events: Array<unknown> = [];
  for (const type of ["copy", "cut", "paste", "beforeinput", "input"])
    editor.addEventListener(type, (event) => {
      events.push(
        event instanceof InputEvent
          ? [type, event.inputType, event.data]
          : [type],
      );
    });
  app().ime("copy");
  expect(app().copied()?.text).toBe("ab");
  app().ime("cut");
  expect(editor.textContent).toBe("");
  app().ime("paste", {
    value: JSON.stringify([{ type: "text/plain", text: "ab" }]),
  });
  expect(editor.textContent).toBe("ab");
  expect(events).toEqual([
    ["copy"],
    ["cut"],
    ["beforeinput", "deleteByCut", null],
    ["input", "deleteByCut", null],
    ["paste"],
    ["beforeinput", "insertFromPaste", null],
    ["input", "insertFromPaste", null],
  ]);
  editor.remove();
});
