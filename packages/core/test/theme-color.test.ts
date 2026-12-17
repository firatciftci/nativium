import { afterEach, expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const session: { app: Headless | null } = { app: null };

afterEach(async () => {
  for (const element of document.querySelectorAll("meta[name]"))
    element.remove();
  await session.app?.destroy();
  session.app = null;
});

function meta(content: string, media?: string): HTMLMetaElement {
  const element = document.createElement("meta");
  element.name = "theme-color";
  element.content = content;
  if (media != null) element.media = media;
  document.head.append(element);
  return element;
}

it("reads the first meta theme-color with a valid color and follows live changes", () => {
  const app = launch(Counter);
  session.app = app;
  expect(app.themeColor()).toBeNull();
  meta("not a color");
  const red = meta("red");
  meta("blue");
  expect(app.themeColor()).toBe("rgb(255, 0, 0)");
  red.content = "#800080";
  expect(app.themeColor()).toBe("rgb(128, 0, 128)");
  red.remove();
  expect(app.themeColor()).toBe("rgb(0, 0, 255)");
  for (const element of document.querySelectorAll("meta[name]"))
    element.remove();
  expect(app.themeColor()).toBeNull();
});

it("picks the variant whose media matches the color scheme preference", () => {
  const app = launch(Counter);
  session.app = app;
  meta("rgb(0, 0, 255)", "(prefers-color-scheme: light)");
  meta("rgb(0, 128, 0)", "(prefers-color-scheme: dark)");
  expect(app.themeColor()).toBe("rgb(0, 0, 255)");
  app.prefer({ dark: true });
  expect(app.themeColor()).toBe("rgb(0, 128, 0)");
  app.prefer({ dark: false });
  expect(app.themeColor()).toBe("rgb(0, 0, 255)");
  document.querySelector<HTMLMetaElement>("meta[name=theme-color]")!.media =
    "(prefers-color-scheme: dark)";
  expect(app.themeColor()).toBeNull();
});

it("leaves the bars alone for a translucent theme color", () => {
  const app = launch(Counter);
  session.app = app;
  meta("rgba(255, 0, 0, 0.5)");
  meta("red");
  expect(app.themeColor()).toBeNull();
});
