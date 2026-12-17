import { afterEach, expect, it, vi } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import { haptics } from "@nativium/core/native";
import Counter from "./fixtures/Counter.ts";

const session: { app: Headless | null } = { app: null };

afterEach(async () => {
  await session.app?.destroy();
  session.app = null;
});

it("plays the platform's impact, notification, and selection feedback", () => {
  const app = launch(Counter);
  session.app = app;
  expect(haptics.supported).toBe(true);
  haptics.impact();
  haptics.impact("rigid");
  haptics.notification();
  haptics.notification("error");
  haptics.selection();
  expect(app.haptics.played).toEqual([
    "impact medium",
    "impact rigid",
    "notification success",
    "notification error",
    "selection",
  ]);
});

it("falls back to navigator.vibrate on the web", async () => {
  const patterns: Array<Array<number>> = [];
  vi.stubGlobal("navigator", {
    vibrate: (pattern: Array<number>) => {
      patterns.push(pattern);
      return true;
    },
  });
  const { haptics: web } = await import("../src/native/web-haptics.ts");
  expect(web.supported).toBe(true);
  web.impact("heavy");
  web.notification("error");
  web.selection();
  expect(patterns).toEqual([[30], [30, 60, 30, 60, 30], [5]]);
  vi.unstubAllGlobals();
});
