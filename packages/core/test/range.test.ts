import { expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import Range from "./fixtures/Range.ts";

type App = Headless;

function named(app: App, name: string): HTMLInputElement {
  return app.find(
    (element): element is HTMLInputElement =>
      element.localName === "input" && element.getAttribute("name") === name,
  );
}

function at(
  app: App,
  input: HTMLInputElement,
  fraction: number,
  dy = 0,
): { x: number; y: number } {
  const rect = app.rect(input);
  return {
    x: rect.x + 8 + fraction * (rect.width - 16),
    y: rect.y + rect.height / 2 + dy,
  };
}

function log(app: App): string {
  return app.text(
    app.find((element) => element.getAttribute("class") === "log"),
  );
}

it("sets a range from where a finger presses and drags, firing input on each change and change on release", async () => {
  const app = launch(Range);
  const plain = named(app, "plain");
  app.drag(plain, [
    at(app, plain, 0.25),
    at(app, plain, 0.5),
    at(app, plain, 0.5),
    at(app, plain, 2),
  ]);
  expect(plain.value).toBe("100");
  expect(log(app)).toBe(
    "plain:input:25 plain:input:50 plain:input:100 plain:change:100",
  );
  app.drag(plain, [{ x: app.rect(plain).x - 40, y: at(app, plain, 0).y }]);
  expect(plain.value).toBe("0");
  expect(log(app)).toMatch(/ plain:input:0 plain:change:0$/);
  await app.destroy();
});

it("snaps a dragged range to its step and mirrors it in right-to-left text", async () => {
  const app = launch(Range);
  const stepped = named(app, "stepped");
  app.drag(stepped, [at(app, stepped, 0.4)]);
  expect(stepped.value).toBe("5");
  const rtl = named(app, "rtl");
  app.drag(rtl, [at(app, rtl, 0.25)]);
  expect(rtl.value).toBe("75");
  const padded = named(app, "padded");
  const rect = app.rect(padded);
  app.drag(padded, [{ x: rect.x + 10 + 8 + 0.3 * 117, y: rect.y + 8 }]);
  expect(padded.value).toBe("30");
  await app.destroy();
});

it("leaves a range alone for a vertical swipe, a disabled input, or a canceled touch", async () => {
  const app = launch(Range);
  const plain = named(app, "plain");
  app.drag(plain, [
    at(app, plain, 0.25),
    at(app, plain, 0.3, 40),
    at(app, plain, 0.9, 40),
  ]);
  expect(plain.value).toBe("25");
  expect(log(app)).toBe("plain:input:25 plain:change:25");
  const off = named(app, "off");
  app.drag(off, [at(app, off, 0.1)]);
  expect(off.value).toBe("50");
  const guarded = named(app, "guarded");
  app.drag(guarded, [at(app, guarded, 0.1)]);
  expect(guarded.value).toBe("50");
  expect(log(app)).toBe("plain:input:25 plain:change:25");
  await app.destroy();
});

it("steps a focused range with arrow, page, home, and end keys", async () => {
  const app = launch(Range);
  const plain = named(app, "plain");
  plain.focus();
  expect(app.hardwareKey("ArrowRight")).toBe(true);
  expect(plain.value).toBe("51");
  app.hardwareKey("ArrowDown");
  app.hardwareKey("PageUp");
  expect(plain.value).toBe("60");
  app.hardwareKey("End");
  app.hardwareKey("End");
  expect(plain.value).toBe("100");
  app.hardwareKey("Home");
  expect(plain.value).toBe("0");
  expect(log(app)).toBe(
    "plain:input:51 plain:change:51 plain:input:50 plain:change:50 plain:input:60 plain:change:60 plain:input:100 plain:change:100 plain:input:0 plain:change:0",
  );
  const rtl = named(app, "rtl");
  rtl.focus();
  app.hardwareKey("ArrowRight");
  expect(rtl.value).toBe("49");
  const stepped = named(app, "stepped");
  stepped.focus();
  app.hardwareKey("ArrowUp");
  expect(stepped.value).toBe("10");
  await app.destroy();
});
