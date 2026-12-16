import { expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { installWindow } from "#dom/window";
import { launch } from "@nativium/core/headless";
import Motion from "./fixtures/Motion.ts";

installWindow();

type App = Headless;

function byClass(app: App, name: string): HTMLElement {
  return app.find((element) =>
    (element.getAttribute("class") ?? "").split(" ").includes(name),
  );
}

function opacity(app: App): number {
  return Number(app.style(byClass(app, "swatch"), "opacity"));
}

it("samples CSS transitions at fixed times and fires events in order", async () => {
  const app = launch(Motion);
  const swatch = byClass(app, "swatch");
  const seen: Array<string> = [];
  for (const type of [
    "transitionrun",
    "transitionstart",
    "transitionend",
    "transitioncancel",
  ])
    swatch.addEventListener(type, (event) => {
      if (event instanceof TransitionEvent)
        seen.push(`${type}:${event.propertyName}:${event.elapsedTime}`);
    });
  app.tap(byClass(app, "toggle"));
  expect(opacity(app)).toBe(1);
  app.advance(0);
  app.advance(50);
  expect(opacity(app)).toBeCloseTo(0.5, 2);
  app.advance(60);
  expect(opacity(app)).toBe(0);
  expect(seen).toEqual([
    "transitionrun:opacity:0",
    "transitionstart:opacity:0",
    "transitionend:opacity:0.1",
  ]);
  await app.destroy();
});

it("runs CSS animations and exposes them through getAnimations", async () => {
  const app = launch(Motion);
  const spinner = byClass(app, "spinner");
  app.advance(250);
  expect(app.style(spinner, "rotate")).toBe("90deg");
  const animation = spinner
    .getAnimations()
    .find((each): each is CSSAnimation => "animationName" in each);
  expect(animation?.animationName).toBe("spin");
  expect(animation?.playState).toBe("running");
  animation?.pause();
  app.advance(0);
  app.advance(500);
  expect(app.style(spinner, "rotate")).toBe("90deg");
  expect(document.getAnimations()).toHaveLength(1);
  await app.destroy();
});

it("resolves WAAPI promises and tracks playState", async () => {
  const app = launch(Motion);
  const swatch = byClass(app, "swatch");
  const animation = swatch.animate(
    [{ transform: "translateX(0px)" }, { transform: "translateX(100px)" }],
    { duration: 100, easing: "linear" },
  );
  expect(animation.playState).toBe("running");
  expect(animation.pending).toBe(true);
  const { ready } = animation;
  app.advance(0);
  await expect(ready).resolves.toBe(animation);
  expect(animation.pending).toBe(false);
  app.advance(50);
  expect(app.style(swatch, "transform")).toBe("matrix(1, 0, 0, 1, 50, 0)");
  const events: Array<string> = [];
  animation.onfinish = () => {
    events.push("finish");
  };
  const finished = animation.finished;
  app.advance(60);
  await finished;
  events.push("resolved");
  expect(animation.playState).toBe("finished");
  expect(events).toEqual(["finish", "resolved"]);
  expect(app.style(swatch, "transform")).toBe("none");
  animation.play();
  expect(animation.currentTime).toBe(0);
  const canceled = animation.finished;
  animation.cancel();
  await expect(canceled).rejects.toMatchObject({ name: "AbortError" });
  expect(animation.playState).toBe("idle");
  await app.destroy();
});
