import "./setup.ts";
import { render } from "@nativium/svelte/headless";
import { afterEach, expect, it } from "vitest";
import Combobox from "./fixtures/Combobox.svelte";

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

async function frames(target: App): Promise<void> {
  for (let index = 0; index < 4; index++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    target.settle();
  }
}

it("shrinks visualViewport by the keyboard and fires resize", () => {
  const target = render(Combobox);
  apps.push(target);
  let resizes = 0;
  visualViewport?.addEventListener("resize", () => resizes++);
  const height = visualViewport?.height ?? 0;
  target.keyboard(300);
  expect(visualViewport?.height).toBe(height - 300);
  expect(resizes).toBe(1);
  target.keyboard(0);
  expect(visualViewport?.height).toBe(height);
});

it("keeps combobox suggestions above the keyboard and focus in the input on tap", async () => {
  const target = render(Combobox);
  apps.push(target);
  const input = byClass(target, "fruit-input");
  target.tap(input);
  target.keyboard(300);
  target.type(input, "ap");
  await frames(target);
  const list = byClass(target, "fruit-list");
  const visible = visualViewport?.height ?? 0;
  const rect = target.rect(list);
  expect(rect.height).toBeGreaterThan(0);
  expect(rect.y + rect.height).toBeLessThanOrEqual(visible);
  target.tap(byClass(target, "fruit-option"));
  await frames(target);
  expect(target.text(byClass(target, "state")).trim()).toBe("Apple");
  expect(target.focused()).toBe(input);
});
