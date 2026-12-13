import { render } from "@nativium/svelte/headless";
import { expect, it } from "vitest";
import { installWindow } from "#dom/window";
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

it("samples CSS transitions at fixed times and fires events in order", async () => {
  const app = render(Motion);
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
  expect(opacity(app, "swatch")).toBe(1);
  app.advance(0);
  app.advance(50);
  expect(opacity(app, "swatch")).toBeCloseTo(0.5, 2);
  app.advance(60);
  expect(opacity(app, "swatch")).toBe(0);
  expect(seen).toEqual([
    "transitionrun:opacity:0",
    "transitionstart:opacity:0",
    "transitionend:opacity:0.1",
  ]);
  await app.destroy();
});

it("runs CSS animations and exposes them through getAnimations", async () => {
  const app = render(Motion);
  const spinner = byClass(app, "spinner");
  app.advance(250);
  expect(app.style(spinner, "rotate")).toBe("90deg");
  const animation = spinner
    .getAnimations()
    .find((each): each is CSSAnimation => "animationName" in each);
  expect(animation?.animationName).toMatch(/-spin$/);
  expect(animation?.playState).toBe("running");
  animation?.pause();
  app.advance(0);
  app.advance(500);
  expect(app.style(spinner, "rotate")).toBe("90deg");
  expect(document.getAnimations()).toHaveLength(1);
  await app.destroy();
});

it("resolves WAAPI promises and tracks playState", async () => {
  const app = render(Motion);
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
