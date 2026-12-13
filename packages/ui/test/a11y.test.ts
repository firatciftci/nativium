import "./setup.ts";
import type { HeadlessAXNode } from "@nativium/core/headless";
import { render, walk } from "@nativium/svelte/headless";
import { afterEach, expect, it } from "vitest";
import A11y from "./fixtures/A11y.svelte";

type App = ReturnType<typeof render>;
const apps: Array<App> = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.destroy();
});

function byClass(target: App, name: string): HTMLElement {
  return target.find((element) =>
    (element.getAttribute("class") ?? "").split(" ").includes(name),
  );
}

async function open(trigger: string): Promise<App> {
  const target = render(A11y);
  apps.push(target);
  target.tap(byClass(target, trigger));
  await new Promise((resolve) => setTimeout(resolve, 40));
  target.settle();
  return target;
}

function nodes(target: App): Array<HeadlessAXNode> {
  return [...walk(target.a11y())];
}

function surfaces(target: App): Array<HeadlessAXNode> {
  return nodes(target).filter((node) => node.surface === true);
}

function named(target: App, name: string): HeadlessAXNode | undefined {
  return nodes(target).find((node) => node.name === name);
}

it.each([
  ["dialog", "dialog", "Edit profile", "Make changes here."],
  ["alert", "alertdialog", "Are you sure?", "This cannot be undone."],
  ["drawer", "dialog", "Filters", "Narrow the results."],
])(
  "exposes %s content as a named modal surface and drops the inert page",
  async (kind, role, name, description) => {
    const target = await open(`${kind}-trigger`);
    const found = surfaces(target);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      role,
      name,
      description,
      modal: true,
      surface: true,
      rect: target.rect(byClass(target, kind)),
    });
    expect(byClass(target, "main").hasAttribute("inert")).toBe(true);
    expect(
      nodes(target).filter(
        (node) => node.role === "main" || node.name === "Before",
      ),
    ).toEqual([]);
  },
);

it("brings the page back when the modal closes", async () => {
  const target = await open("dialog-trigger");
  target.tap(target.find((element) => target.text(element).trim() === "Save"));
  expect(surfaces(target)).toEqual([]);
  expect(named(target, "Before")?.role).toBe("button");
});

it("leaves a popover an unnamed, non-modal dialog beside the live page", async () => {
  const target = await open("popover-trigger");
  const found = surfaces(target);
  expect(found).toHaveLength(1);
  expect(found[0]?.role).toBe("dialog");
  expect(found[0]?.name).toBeUndefined();
  expect(found[0]?.modal).toBeUndefined();
  expect(named(target, "Popover title")?.role).toBe("heading");
  expect(named(target, "Before")?.role).toBe("button");
});

it("keeps tooltip content generic and describes its trigger with it, as Bits UI does", async () => {
  const target = await open("show-tooltip");
  const found = surfaces(target);
  expect(found).toHaveLength(1);
  expect(found[0]?.role).toBe("generic");
  expect(found[0]?.focusable).toBeUndefined();
  expect(found[0]?.modal).toBeUndefined();
  expect(named(target, "Hint")?.description).toBe("Saved automatically");
});

it("keeps link preview content generic and unnamed, as Bits UI does", async () => {
  const target = await open("show-preview");
  const found = surfaces(target);
  expect(found).toHaveLength(1);
  expect(found[0]?.role).toBe("generic");
  expect(found[0]?.name).toBeUndefined();
  expect(found[0]?.modal).toBeUndefined();
  expect(named(target, "Ada")).toMatchObject({
    role: "button",
    expanded: true,
    haspopup: "dialog",
  });
});
