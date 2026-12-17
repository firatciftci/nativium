import { afterEach, expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import { appReview } from "@nativium/core/native";
import Counter from "./fixtures/Counter.ts";

const session: { app: Headless | null } = { app: null };

afterEach(async () => {
  await session.app?.destroy();
  session.app = null;
});

it("asks the store for a review only where the store can show one", async () => {
  const app = launch(Counter);
  session.app = app;
  expect(appReview.supported).toBe(true);
  await appReview.request();
  expect(app.appReview.requests).toBe(1);
  app.appReview.available = false;
  expect(appReview.supported).toBe(false);
  await appReview.request();
  expect(app.appReview.requests).toBe(1);
});

it("does nothing on the web", async () => {
  const { appReview: webAppReview } =
    await import("../src/native/web-app-review.ts");
  expect(webAppReview.supported).toBe(false);
  await expect(webAppReview.request()).resolves.toBeUndefined();
});
