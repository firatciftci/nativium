import { expect, it } from "vitest";
import type { AXNode } from "#a11y";
import type { Headless } from "@nativium/core/headless";
import { walk } from "#a11y";
import { internals, nodeIdOf, pseudo } from "#headless-internals";
import { launch } from "@nativium/core/headless";
import Generated from "./fixtures/Generated.ts";

type App = Headless;

function byClass(app: App, name: string): HTMLElement {
  return app.find((element) =>
    (element.getAttribute("class") ?? "").split(" ").includes(name),
  );
}

function markers(root: AXNode): Array<string> {
  const out: Array<string> = [];
  for (const node of walk(root))
    if (node.role === "ListMarker") out.push(node.name ?? "");
  return out;
}

function texts(root: AXNode): Array<string> {
  const out: Array<string> = [];
  for (const node of walk(root))
    if (node.role === "StaticText") out.push(node.name ?? "");
  return out;
}

it("renumbers list markers when items come and go", async () => {
  const app = launch(Generated);
  expect(markers(app.a11y())).toEqual(["1. ", "2. ", "3. "]);
  app.tap(byClass(app, "add"));
  expect(markers(app.a11y())).toEqual(["1. ", "2. ", "3. ", "4. "]);
  app.tap(byClass(app, "remove"));
  app.tap(byClass(app, "remove"));
  expect(markers(app.a11y())).toEqual(["1. ", "2. "]);
  await app.destroy();
});

it("updates attr() content and resolves Tailwind's content variable", async () => {
  const app = launch(Generated);
  expect(texts(app.a11y())).toContain("First: ");
  const before = pseudo(app, byClass(app, "label"), "::before");
  expect(before).not.toBeNull();
  app.tap(byClass(app, "rename"));
  expect(texts(app.a11y())).toContain("Second: ");
  expect(pseudo(app, byClass(app, "label"), "::before")).toBe(before);
  const tw = byClass(app, "tw");
  const empty = pseudo(app, tw, "::after");
  expect(empty).not.toBeNull();
  expect(internals(app).core.rect(empty ?? 0)?.[2]).toBe(0);
  app.tap(byClass(app, "grow"));
  expect(texts(app.a11y())).toContain("!");
  await app.destroy();
});

it("lays out generated boxes and hit tests them to the originating element", async () => {
  const app = launch(Generated);
  const wide = byClass(app, "wide");
  const before = pseudo(app, wide, "::before");
  const [x = 0, y = 0, width = 0, height = 0] =
    internals(app).core.rect(before ?? 0) ?? [];
  expect(height).toBe(40);
  expect(app.rect(wide).height).toBe(56);
  expect(internals(app).core.hitTest(x + width / 2, y + height / 2)).toBe(
    nodeIdOf(wide),
  );
  await app.destroy();
});

it("hides closed details content and shows it when opened", async () => {
  const app = launch(Generated);
  const secret = byClass(app, "secret");
  expect(app.rect(secret).height).toBe(0);
  app.tap(byClass(app, "toggle"));
  expect(app.rect(secret).height).toBeGreaterThan(0);
  await app.destroy();
});
