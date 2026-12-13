import "./setup.ts";
import type { HeadlessAXNode } from "@nativium/core/headless";
import {
  internals,
  nodeIdOf,
  pointer,
  stats,
} from "@nativium/core/internal/headless";
import { nativeViews } from "@nativium/core/internal/native";
import { render, walk } from "@nativium/svelte/headless";
import { afterEach, expect, it } from "vitest";
import Overlays from "./fixtures/Overlays.svelte";

type App = ReturnType<typeof render>;
const apps: Array<App> = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.destroy();
});

function open(): App {
  const app = render(Overlays);
  apps.push(app);
  return app;
}

function byClass(target: App, name: string): HTMLElement {
  return target.find((element) =>
    (element.getAttribute("class") ?? "").split(" ").includes(name),
  );
}

function state(target: App): Array<string> {
  return target.text(byClass(target, "state")).trim().split(/\s+/);
}

function findNode(
  target: App,
  isMatch: (node: HeadlessAXNode) => boolean,
): HeadlessAXNode | undefined {
  for (const node of walk(target.a11y())) if (isMatch(node)) return node;
  return undefined;
}

function menuHandles(): Array<number> {
  return nativeViews()
    .filter((view) => view.name === "menu")
    .map((view) => view.handle);
}

async function frame(target: App): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(() => {
      target.settle();
      resolve();
    }, 40);
  });
}

it("presents a dialog as a surface, moves focus in, and makes the page inert", async () => {
  const target = open();
  const trigger = byClass(target, "dialog-trigger");
  target.tap(trigger);
  await frame(target);
  const [surface] = target.surfaces();
  const content = byClass(target, "dialog");
  expect(surface?.name).toBe("dialog");
  expect(surface?.props.surface).toBe(nodeIdOf(content));
  expect(content.dataset.nativiumSurface).toBe("fill");
  expect(content.dataset.state).toBe("open");
  expect(content.getAttribute("role")).toBe("dialog");
  expect(target.focused().getAttribute("class")).toBe("name");
  expect(byClass(target, "main").hasAttribute("inert")).toBe(true);
  expect(target.rect(content).width).toBe(390);
  expect(target.rect(trigger).height).toBeGreaterThan(0);
});

it("closes a dialog from its close button and returns focus to the trigger", async () => {
  const target = open();
  const trigger = byClass(target, "dialog-trigger");
  trigger.focus();
  target.tap(trigger);
  await frame(target);
  target.tap(byClass(target, "dialog-close"));
  expect(state(target)[0]).toBe("false");
  expect(target.surfaces()).toEqual([]);
  expect(() => byClass(target, "dialog")).toThrow();
  expect(byClass(target, "main").hasAttribute("inert")).toBe(false);
  expect(target.focused().getAttribute("class")).toBe("dialog-trigger");
});

it("lets onInteractOutside cancel a native dismissal synchronously", () => {
  const target = open();
  target.tap(byClass(target, "dialog-trigger"));
  expect(target.dismiss("outside")).toBe(false);
  expect(state(target)[0]).toBe("true");
  expect(target.surfaces()).toHaveLength(1);
  expect(target.dismiss("outside")).toBe(true);
  expect(state(target)[0]).toBe("false");
  expect(target.surfaces()).toEqual([]);
  expect(target.text(byClass(target, "log"))).toBe("outside outside");
});

it("closes on back as Escape and ignores outside taps on an alert dialog", () => {
  const target = open();
  target.tap(byClass(target, "alert-trigger"));
  expect(target.surfaces()[0]?.name).toBe("alert");
  expect(byClass(target, "alert").dataset.nativiumSurface).toBe("fit");
  expect(target.dismiss("outside")).toBe(false);
  expect(state(target)[1]).toBe("true");
  expect(target.dismiss("escape")).toBe(true);
  expect(state(target)[1]).toBe("false");
});

it("tears down the page while an alert dialog holds it inert", async () => {
  const target = render(Overlays);
  target.tap(byClass(target, "alert-trigger"));
  const main = byClass(target, "main");
  expect(main.hasAttribute("inert")).toBe(true);
  stats(target);
  await target.destroy();
  expect(main.hasAttribute("inert")).toBe(false);
  expect(stats(target).sent).toBeGreaterThan(0);
});

it("maps drawer snap points to detents and follows the selected detent", () => {
  const target = open();
  target.tap(byClass(target, "drawer-trigger"));
  const [sheet] = target.surfaces();
  expect(sheet?.name).toBe("sheet");
  expect(sheet?.props.detents).toEqual([{ fraction: 0.5 }, { fraction: 1 }]);
  expect(sheet?.props.selected).toBe(0);
  expect(sheet?.props.grabber).toBe(true);
  expect(sheet?.props.overlay).toBe(
    nodeIdOf(byClass(target, "drawer-overlay")),
  );
  expect(sheet?.props.fade).toBe(1);
  internals(target).core.setSurface(
    nodeIdOf(byClass(target, "drawer")),
    390,
    [0, 0, 34, 0],
  );
  expect(target.dismiss("outside")).toBe(true);
  target.settle();
  expect(state(target)[2]).toBe("false");
});

it("builds a native menu from the content and runs the selected item", () => {
  const target = open();
  target.tap(byClass(target, "menu-trigger"));
  const [menu] = target.surfaces();
  expect(menu?.name).toBe("menu");
  expect(menu?.items).toMatchObject([
    {
      kind: "section",
      title: "Account",
      children: [
        { kind: "item", title: "Profile", shortcut: "⌘P" },
        { kind: "item", title: "Billing", disabled: true },
      ],
    },
    {
      kind: "section",
      children: [
        { kind: "checkbox", title: "Bold", checked: false },
        { kind: "radio", title: "Small", checked: false },
        { kind: "radio", title: "Medium", checked: true },
        {
          kind: "submenu",
          title: "Share",
          children: [{ kind: "item", title: "Email" }],
        },
      ],
    },
  ]);
  const [account, rest] = (menu?.items ?? []) as Array<{
    children: Array<Record<string, unknown>>;
  }>;
  expect(account?.children[0]?.icon).toBe(
    nodeIdOf(byClass(target, "profile-icon")),
  );
  const others = rest?.children ?? [];
  for (const entry of others)
    expect(entry.icon, String(entry.title)).toBeUndefined();
  expect(state(target)[6]).toBe("true");
  target.select("Profile");
  expect(target.text(byClass(target, "log"))).toBe("profile");
  expect(state(target)[6]).toBe("false");
  target.tap(byClass(target, "menu-trigger"));
  target.select("Bold");
  target.tap(byClass(target, "menu-trigger"));
  target.select("Small");
  expect(state(target).slice(7)).toEqual(["true", "small"]);
});

it("opens a context menu from the platform's long press", () => {
  const target = open();
  target.longPress(byClass(target, "area"));
  expect(target.surfaces()[0]?.items).toMatchObject([{ title: "Copy" }]);
  target.select("Copy");
  expect(target.text(byClass(target, "log"))).toBe("copy");
});

it("opens only the context menu when a long press lands on its text", () => {
  const target = open();
  const area = byClass(target, "area");
  const box = target.rect(area);
  document.getSelection()?.removeAllRanges();
  expect(target.longPressAt(box.x + 2, box.y + box.height / 2)).toBe(false);
  expect(target.surfaces()).toHaveLength(1);
  expect(target.surfaces()[0]?.items).toMatchObject([{ title: "Copy" }]);
  expect(document.getSelection()?.rangeCount ?? 0).toBe(0);
  expect(target.textSelection()).toBeNull();
});

it("offers a context menu and its items to the screen reader", () => {
  const target = open();
  const area = byClass(target, "area");
  const node = findNode(target, (entry) =>
    (entry.customActions ?? []).some((action) => action.name === "Copy"),
  );
  expect(node?.actions).toEqual(
    expect.arrayContaining(["showContextMenu", "customAction"]),
  );
  const copy = node?.customActions?.[0]?.id ?? 0;
  expect(target.act(area, "customAction", String(copy))).toBe(true);
  target.settle();
  expect(target.text(byClass(target, "log"))).toBe("copy");
  expect(target.act(area, "showContextMenu")).toBe(true);
  expect(target.surfaces()[0]?.items).toMatchObject([{ title: "Copy" }]);
});

it("keeps each menu's native view while it opens and closes", () => {
  const target = open();
  const before = menuHandles();
  expect(before).toHaveLength(2);
  target.longPress(byClass(target, "area"));
  target.tap(byClass(target, "menu-trigger"));
  expect(menuHandles()).toEqual(before);
  target.dismiss("escape");
  expect(menuHandles()).toEqual(before);
});

it("anchors a popover to its trigger and closes from inside", () => {
  const target = open();
  const trigger = byClass(target, "popover-trigger");
  target.tap(trigger);
  const [popover] = target.surfaces();
  expect(popover?.props).toMatchObject({
    anchor: nodeIdOf(trigger),
    side: "top",
    arrow: true,
  });
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(byClass(target, "popover").dataset.nativiumSurface).toBe("fit");
  const content = byClass(target, "popover");
  const done = byClass(target, "popover-close");
  const box = target.rect(done);
  expect(target.tapAt(box.x + 1, box.y + 1, content)).toBe(done);
  expect(state(target)[4]).toBe("false");
  expect(target.surfaces()).toEqual([]);
});

it("opens a tooltip on long press", async () => {
  const target = open();
  const trigger = byClass(target, "tooltip-trigger");
  pointer(target, trigger, "pointerdown");
  await new Promise((resolve) => setTimeout(resolve, 600));
  target.settle();
  expect(state(target)[5]).toBe("true");
  expect(target.surfaces()[0]?.props).toMatchObject({
    side: "top",
    haptic: true,
  });
  expect(byClass(target, "tooltip").hasAttribute("role")).toBe(false);
  target.dismiss("outside");
  expect(state(target)[5]).toBe("false");
});

it("opens a tooltip from the screen reader's long press, and leaves a popover trigger without one", () => {
  const target = open();
  const actionsOf = (name: string): Array<string> =>
    findNode(target, (node) => node.role === "button" && node.name === name)
      ?.actions ?? [];
  expect(actionsOf("Details")).not.toContain("showContextMenu");
  expect(
    target.act(byClass(target, "tooltip-trigger"), "showContextMenu"),
  ).toBe(true);
  target.settle();
  expect(state(target)[5]).toBe("true");
});
