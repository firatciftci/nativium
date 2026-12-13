import { render } from "@nativium/svelte/headless";
import { expect, it, vi } from "vitest";
import type { AXNode } from "#a11y";
import { dom, internals, nodeIdOf } from "#headless-internals";
import { document } from "#renderer";
import { userActivation } from "#web/events";
import { FormData } from "#web/form-data";
import Counter from "./fixtures/Counter.svelte";

it("picks files through the native picker and submits them with the form", async () => {
  const app = render(Counter);
  const form = document.createElement("form");
  const input = document.createElement("input");
  input.type = "file";
  input.setAttribute("name", "photos");
  Object.assign(input, { accept: "image/*", multiple: true });
  form.append(input);
  document.body.append(form);
  const events: Array<string> = [];
  for (const type of ["input", "change", "cancel"])
    input.addEventListener(type, () => {
      events.push(type);
    });
  app.tap(dom(input));
  expect(internals(app).web.pick).toEqual({
    id: nodeIdOf(input),
    accept: "image/*",
    isMultiple: true,
  });
  internals(app).web.cancelPick();
  expect(events).toEqual(["cancel"]);
  app.tap(dom(input));
  internals(app).web.choose([
    { name: "a.png", type: "image/png", lastModified: 5, data: "first" },
    { name: "b.jpg", type: "image/jpeg", data: new Uint8Array([1, 2]) },
  ]);
  expect(events).toEqual(["cancel", "input", "change"]);
  const files = [...(input.files ?? [])];
  expect(
    files.map((file) => [file.name, file.type, file.size, file.lastModified]),
  ).toEqual([
    ["a.png", "image/png", 5, 5],
    ["b.jpg", "image/jpeg", 2, 0],
  ]);
  expect(await files[0]?.text()).toBe("first");
  expect(input.value).toBe(String.raw`C:\fakepath\a.png`);
  const entries = [...new FormData(form)];
  expect(
    entries.map(([name, value]) => [
      name,
      typeof value === "string" ? value : value.name,
    ]),
  ).toEqual([
    ["photos", "a.png"],
    ["photos", "b.jpg"],
  ]);
  expect(fileButton(app.a11y())).toEqual({
    name: "Choose Files",
    value: "2 files",
  });
  input.value = "";
  expect(fileButton(app.a11y())).toEqual({
    name: "Choose Files",
    value: "No file chosen",
  });
  form.remove();
  await app.destroy();
});

function fileButton(
  node: AXNode,
): { name: string | undefined; value: string | undefined } | null {
  if (node.role === "button" && node.name?.startsWith("Choose") === true)
    return { name: node.name, value: node.value };
  const children = node.children ?? [];
  for (const child of children) {
    const found = fileButton(child);
    if (found != null) return found;
  }
  return null;
}

it("opens the picker from script only with transient user activation", async () => {
  const app = render(Counter);
  const input = document.createElement("input");
  input.type = "file";
  const trigger = document.createElement("button");
  trigger.addEventListener("click", () => {
    input.click();
  });
  document.body.append(input, trigger);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  input.click();
  expect(internals(app).web.pick).toBeNull();
  expect(warn).toHaveBeenCalledWith(
    "File chooser dialog can only be shown with a user activation.",
  );
  expect(userActivation.isActive).toBe(false);
  app.tap(dom(trigger));
  expect(userActivation).toMatchObject({ hasBeenActive: true, isActive: true });
  expect(internals(app).web.pick?.id).toBe(nodeIdOf(input));
  internals(app).web.cancelPick();
  vi.spyOn(performance, "now").mockReturnValue(performance.now() + 5001);
  expect(userActivation).toMatchObject({
    hasBeenActive: true,
    isActive: false,
  });
  input.click();
  expect(internals(app).web.pick).toBeNull();
  vi.restoreAllMocks();
  input.remove();
  trigger.remove();
  await app.destroy();
});

it("opens the picker from a label whose htmlFor a script set", async () => {
  const app = render(Counter);
  const label = document.createElement("label");
  const input = document.createElement("input");
  input.type = "file";
  input.id = "documents";
  label.htmlFor = "documents";
  label.append("Pick documents");
  document.body.append(label, input);
  expect(label.getAttribute("for")).toBe("documents");
  expect(label.control).toBe(input);
  app.tap(dom(label));
  expect(internals(app).web.pick?.id).toBe(nodeIdOf(input));
  internals(app).web.cancelPick();
  label.remove();
  input.remove();
  await app.destroy();
});
