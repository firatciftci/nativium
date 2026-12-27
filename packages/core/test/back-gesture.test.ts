import { expect, it } from "vitest";
import { CloseWatcher } from "#dom/close-watchers";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

async function tick(app: { settle: () => void }): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
  app.settle();
}

function record(seen: Array<string>): () => void {
  const onNavigate = (event: NavigateEvent): void => {
    seen.push(
      `navigate ${event.navigationType} ${event.userInitiated} ${event.hasUAVisualTransition}`,
    );
  };
  const onPopState = (event: PopStateEvent): void => {
    seen.push(`popstate ${event.hasUAVisualTransition}`);
  };
  navigation.addEventListener("navigate", onNavigate);
  addEventListener("popstate", onPopState);
  return () => {
    navigation.removeEventListener("navigate", onNavigate);
    removeEventListener("popstate", onPopState);
  };
}

it("tells the host what a system back would do", async () => {
  const app = launch(Counter);
  expect(app.backAction()).toEqual({ step: 0, action: "none" });
  history.pushState(null, "", "#second");
  expect(app.backAction()).toEqual({ step: 1, action: "history" });
  const watcher = new CloseWatcher();
  expect(app.backAction()).toEqual({ step: 1, action: "close" });
  watcher.destroy();
  expect(app.backAction()).toEqual({ step: 1, action: "history" });
  history.back();
  await tick(app);
  expect(app.backAction()).toEqual({ step: 0, action: "none" });
  await app.destroy();
});

it("reports nothing for a page that is leaving", async () => {
  const app = launch(Counter, { url: "http://nativium.test/" });
  history.pushState(null, "", "#second");
  expect(app.backAction()).toEqual({ step: 1, action: "history" });
  location.assign("/elsewhere");
  await expect.poll(() => location.pathname).toBe("/elsewhere");
  expect(app.backAction()).toEqual({ step: 1, action: "history" });
  await app.destroy();
});

it("marks a swipe back as a UA visual transition, as Safari and Chrome do", async () => {
  const app = launch(Counter);
  history.pushState(null, "", "#second");
  const seen: Array<string> = [];
  const stop = record(seen);
  expect(app.back({ animated: true })).toBe(true);
  await tick(app);
  expect(seen).toEqual(["navigate traverse true true", "popstate true"]);
  expect(location.hash).toBe("");
  history.pushState(null, "", "#third");
  seen.length = 0;
  expect(app.back()).toBe(true);
  await tick(app);
  expect(seen).toEqual(["navigate traverse true false", "popstate false"]);
  stop();
  expect(app.back({ animated: true })).toBe(false);
  await app.destroy();
});

it("closes the top close watcher before it goes back", async () => {
  const app = launch(Counter);
  history.pushState(null, "", "#second");
  const watcher = new CloseWatcher();
  const closed: Array<string> = [];
  watcher.addEventListener("close", () => {
    closed.push("close");
  });
  expect(app.back({ animated: true })).toBe(true);
  await tick(app);
  expect(closed).toEqual(["close"]);
  expect(location.hash).toBe("#second");
  expect(app.backAction().action).toBe("history");
  await app.destroy();
});

it("carries hasUAVisualTransition through PopStateEventInit", () => {
  expect(
    new PopStateEvent("popstate", { hasUAVisualTransition: true })
      .hasUAVisualTransition,
  ).toBe(true);
  expect(new PopStateEvent("popstate").hasUAVisualTransition).toBe(false);
});
