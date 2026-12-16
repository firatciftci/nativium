import { expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { getComputedStyle } from "#dom/window";
import { own } from "#headless-internals";
import { launch } from "@nativium/core/headless";
import Computed from "./fixtures/Computed.ts";

function byClass(app: Headless, name: string): HTMLElement {
  return app.find((element) =>
    (element.getAttribute("class") ?? "").split(" ").includes(name),
  );
}

function read(from: object, name: string): unknown {
  return Reflect.get(from, name);
}

function compare(a: string, b: string): number {
  return a < b ? -1 : Number(a > b);
}

it("serializes every listed property, in Chromium's order", async () => {
  const app = launch(Computed);
  const style = getComputedStyle(own(byClass(app, "text")));
  const names = [...style];
  expect(names).toHaveLength(style.length);
  expect(names.slice(0, 3)).toEqual([
    "accent-color",
    "align-content",
    "align-items",
  ]);
  const prefixed = names.findIndex((name) => name.startsWith("-"));
  const ordered = [
    ...names.slice(0, prefixed).toSorted(compare),
    ...names.slice(prefixed).toSorted(compare),
  ];
  expect(names).toEqual(ordered);
  for (const name of names) {
    expect(style.getPropertyValue(name), name).not.toBe("");
    expect(app.style(byClass(app, "text"), name), name).not.toBeNull();
  }
  await app.destroy();
});

it("exposes camelCase getters, shorthands, and custom properties", async () => {
  const app = launch(Computed);
  const style = getComputedStyle(own(byClass(app, "text")));
  const flex = getComputedStyle(own(byClass(app, "flex")));
  expect(read(style, "fontFamily")).toBe('"Helvetica Neue", Inter, sans-serif');
  expect(read(style, "fontVariantNumeric")).toBe("tabular-nums");
  expect(read(style, "flex")).toBe("1 1 0%");
  expect(read(style, "minWidth")).toBe("auto");
  expect(read(style, "minHeight")).toBe("10%");
  expect(read(style, "overflow")).toBe("hidden");
  expect(read(style, "whiteSpace")).toBe("nowrap");
  expect(read(style, "textWrapMode")).toBe("nowrap");
  expect(read(style, "webkitLineClamp")).toBe("none");
  expect(read(style, "0")).toBe("accent-color");
  expect(read(style, String(style.length))).toBeUndefined();
  expect(style.getPropertyValue("--accent")).toBe("red");
  expect(read(flex, "gap")).toBe("4px");
  expect(read(flex, "minWidth")).toBe("0px");
  expect(() => Reflect.set(style, "color", "blue")).toThrow();
  await app.destroy();
});
