import { expect, it } from "vitest";
import { installWindow } from "#dom/window";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

it("reports the screen scale and updates it with resolution queries", () => {
  const view = launch(Counter, {
    viewport: { width: 390, height: 844, scale: 2 },
  });
  installWindow();
  const changes: Array<boolean> = [];
  const twice = matchMedia("(resolution: 2dppx)");
  twice.addEventListener("change", (event) => {
    changes.push(event.matches);
  });
  expect([devicePixelRatio, twice.matches]).toEqual([2, true]);
  expect(matchMedia("(min-resolution: 3dppx)").matches).toBe(false);
  view.prefer({ scale: 3 });
  expect(devicePixelRatio).toBe(3);
  expect(twice.matches).toBe(false);
  expect(changes).toEqual([false]);
  expect(matchMedia("(min-resolution: 3dppx)").matches).toBe(true);
});

it("keeps the user-agent sheet's internal media features out of author queries", () => {
  launch(Counter, { profile: "android" });
  installWindow();
  expect(matchMedia("(-internal-profile: android)").matches).toBe(false);
  expect(matchMedia("not (-internal-profile: ios)").matches).toBe(false);
  expect(matchMedia("(-internal-profile: android)").media).toBe(
    "(-internal-profile: android)",
  );
  expect(CSS.supports("(-internal-profile: android)")).toBe(false);
  expect(CSS.supports("-internal-profile", "android")).toBe(false);
});
