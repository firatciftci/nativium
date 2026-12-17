import { installWindow } from "@nativium/core/headless";
import { expect, it } from "vitest";
import { render } from "#headless";
import Motion from "./fixtures/Motion.svelte";

installWindow();

type App = ReturnType<typeof render>;

function byClass(app: App, name: string): HTMLElement {
  return app.find((element) =>
    (element.getAttribute("class") ?? "").split(" ").includes(name),
  );
}

function isPresent(app: App, name: string): boolean {
  try {
    byClass(app, name);
    return true;
  } catch {
    return false;
  }
}

function opacity(app: App, name: string): number {
  return Number(app.style(byClass(app, name), "opacity"));
}

async function frames(app: App, milliseconds: number): Promise<void> {
  const end = app.now() + milliseconds;
  while (app.now() < end) {
    app.advance(Math.min(1000 / 60, end - app.now()));
    await Promise.resolve();
    await Promise.resolve();
  }
}

it("keeps outroing elements until their transition finishes", async () => {
  const app = render(Motion);
  app.tap(byClass(app, "show"));
  await frames(app, 100);
  const flier = byClass(app, "flier");
  expect(opacity(app, "flier")).toBeGreaterThan(0.3);
  expect(opacity(app, "flier")).toBeLessThan(1);
  expect(app.style(flier, "transform")).not.toBe("none");
  await frames(app, 150);
  expect(opacity(app, "flier")).toBe(1);
  app.tap(byClass(app, "show"));
  await frames(app, 50);
  expect(isPresent(app, "flier")).toBe(true);
  await frames(app, 100);
  expect(isPresent(app, "flier")).toBe(false);
  await app.destroy();
});

it("runs global transitions when an outer block goes away", async () => {
  const app = render(Motion);
  await frames(app, 150);
  expect(opacity(app, "global")).toBe(1);
  app.tap(byClass(app, "outer"));
  await frames(app, 50);
  expect(isPresent(app, "global")).toBe(true);
  expect(opacity(app, "global")).toBeLessThan(1);
  await frames(app, 100);
  expect(isPresent(app, "global")).toBe(false);
  await app.destroy();
});

it("animates keyed each moves with animate:flip", async () => {
  const app = render(Motion);
  const first = app.byText("1");
  const top = app.rect(first).y;
  app.tap(byClass(app, "shuffle"));
  await frames(app, 20);
  const moving = app.rect(first).y;
  expect(moving).toBeGreaterThan(top);
  expect(moving).toBeLessThan(top + 20);
  await frames(app, 120);
  expect(app.rect(first).y).toBeCloseTo(top + 20, 3);
  await app.destroy();
});
