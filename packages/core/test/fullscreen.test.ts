import { describe, expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { CloseWatcher } from "#dom/close-watchers";
import { installWindow } from "#dom/window";
import { nativeHost } from "#renderer";
import { launch } from "@nativium/core/headless";
import Dialogs from "./fixtures/Dialogs.ts";

const viewport = { width: 390, height: 844 };

function box(name: string): HTMLElement {
  const element = document.createElement("div");
  element.className = name;
  element.style.width = "50px";
  element.style.margin = "10px";
  document.body.append(element);
  return element;
}

function setup(): {
  app: Headless;
  activate: () => void;
  events: Array<string>;
} {
  const app = launch(Dialogs, { viewport });
  installWindow();
  const outside = app.find((element) => element.classList.contains("outside"));
  const events: Array<string> = [];
  for (const type of ["fullscreenchange", "fullscreenerror"])
    document.addEventListener(type, (event) => {
      const target = event.target as Element | Document;
      const name =
        target instanceof Element ? target.className : target.nodeName;
      events.push(
        `${type} ${name} ${String(document.fullscreenElement?.className ?? null)}`,
      );
    });
  return { app, activate: () => app.tap(outside), events };
}

async function next(type: string): Promise<void> {
  await new Promise((resolve) => {
    document.addEventListener(type, resolve, { once: true });
  });
}

async function frame(): Promise<void> {
  await new Promise((resolve) => requestAnimationFrame(resolve));
}

describe("element fullscreen", () => {
  it("needs a user activation, consumes it, and styles the element as Chromium does", async () => {
    const { app, activate, events } = setup();
    const element = box("a");
    const errored = next("fullscreenerror");
    await expect(element.requestFullscreen()).rejects.toThrow(
      new TypeError("Permissions check failed"),
    );
    await errored;
    expect(events).toEqual(["fullscreenerror a null"]);
    activate();
    const entered = next("fullscreenchange");
    await element.requestFullscreen();
    expect(navigator.userActivation.isActive).toBe(false);
    expect(document.fullscreenElement).toBe(element);
    expect(element.matches(":fullscreen")).toBe(true);
    expect(app.device.fullscreen).toBe("hidden");
    const style = getComputedStyle(element);
    expect([
      style.position,
      style.width,
      style.height,
      style.marginLeft,
    ]).toEqual(["fixed", "390px", "844px", "0px"]);
    await entered;
    expect(events).toEqual(["fullscreenerror a null", "fullscreenchange a a"]);
    const exited = next("fullscreenchange");
    await document.exitFullscreen();
    expect(document.fullscreenElement).toBeNull();
    expect(element.matches(":fullscreen")).toBe(false);
    expect(app.device.fullscreen).toBe("off");
    await exited;
    expect(events.at(-1)).toBe("fullscreenchange a null");
    await expect(document.exitFullscreen()).rejects.toThrow(
      new TypeError("Document not active"),
    );
    await app.destroy();
  });

  it("resolves the request before it fires fullscreenchange, as Chromium does", async () => {
    const { app, activate } = setup();
    const element = box("a");
    const order: Array<string> = [];
    document.addEventListener("fullscreenchange", () => {
      order.push("change");
      queueMicrotask(() => {
        order.push("change microtask");
      });
    });
    activate();
    const request = element.requestFullscreen();
    requestAnimationFrame(() => {
      order.push("frame");
      requestAnimationFrame(() => {
        order.push("frame");
      });
    });
    await request;
    order.push("resolved");
    await frame();
    await frame();
    const change = order.indexOf("change");
    expect(order.indexOf("resolved")).toBeLessThan(change);
    expect(order[change + 1]).toBe("change microtask");
    await app.destroy();
  });

  it("stacks elements, pops one per exit, and exits when the element is removed", async () => {
    const { app, activate, events } = setup();
    const first = box("a");
    const second = box("b");
    activate();
    await first.requestFullscreen({ navigationUI: "show" });
    expect(app.device.fullscreen).toBe("navigation");
    activate();
    await second.requestFullscreen();
    expect(document.fullscreenElement).toBe(second);
    await document.exitFullscreen();
    expect(document.fullscreenElement).toBe(first);
    expect(app.device.fullscreen).toBe("navigation");
    activate();
    await second.requestFullscreen();
    second.remove();
    expect(document.fullscreenElement).toBe(first);
    first.remove();
    expect(document.fullscreenElement).toBeNull();
    expect(app.device.fullscreen).toBe("off");
    await frame();
    expect(events.at(-1)).toBe("fullscreenchange #document null");
    await app.destroy();
  });

  it("denies dialogs and bad options, and exits on a close request before close watchers", async () => {
    const { app, activate } = setup();
    const dialog = document.querySelector("dialog");
    const invalid: unknown = { navigationUI: "never" };
    activate();
    await expect(dialog?.requestFullscreen()).rejects.toThrow(TypeError);
    expect(navigator.userActivation.isActive).toBe(true);
    await expect(
      box("a").requestFullscreen(invalid as FullscreenOptions),
    ).rejects.toThrow(TypeError);
    const element = box("b");
    await element.requestFullscreen();
    const closes: Array<string> = [];
    const watcher = new CloseWatcher();
    watcher.addEventListener("close", () => {
      closes.push("close");
    });
    expect(nativeHost()?.back?.()).toBe(true);
    expect(document.fullscreenElement).toBeNull();
    expect(closes).toEqual([]);
    expect(nativeHost()?.back?.()).toBe(true);
    expect(closes).toEqual(["close"]);
    await app.destroy();
  });
});
