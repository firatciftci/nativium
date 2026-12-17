import { describe, expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { CloseWatcher } from "#dom/close-watchers";
import { installWindow } from "#dom/window";
import { nativeHost } from "#renderer";
import { AbortController } from "#web/events";
import { launch } from "@nativium/core/headless";
import Dialogs from "./fixtures/Dialogs.ts";

type Options = ConstructorParameters<typeof CloseWatcher>[0];

const viewport = { width: 390, height: 844 };

function setup(): {
  app: Headless;
  activate: () => void;
  events: Array<string>;
  watch: (name: string, options?: Options) => CloseWatcher;
  back: () => boolean | undefined;
} {
  const app = launch(Dialogs, { viewport });
  installWindow();
  const outside = app.find((element) => element.classList.contains("outside"));
  const events: Array<string> = [];
  const watch = (name: string, options?: Options): CloseWatcher => {
    const watcher = new CloseWatcher(options);
    watcher.addEventListener("cancel", (event) => {
      events.push(`${name} cancel ${event.cancelable}`);
    });
    watcher.addEventListener("close", () => {
      events.push(`${name} close`);
    });
    return watcher;
  };
  return {
    app,
    activate: () => {
      app.tap(outside);
    },
    events,
    watch,
    back: () => nativeHost()?.back?.(),
  };
}

describe("closeWatcher", () => {
  it("groups watchers created without user activation", async () => {
    const { app, back, events, watch } = setup();
    watch("a");
    watch("b");
    expect(back()).toBe(true);
    expect(events).toEqual([
      "b cancel false",
      "b close",
      "a cancel false",
      "a close",
    ]);
    await app.destroy();
  });

  it("lets one close request per activation be canceled", async () => {
    const { app, activate, back, events, watch } = setup();
    activate();
    const watcher = watch("a");
    watcher.addEventListener("cancel", (event) => {
      event.preventDefault();
    });
    back();
    back();
    expect(events).toEqual(["a cancel true", "a cancel false", "a close"]);
    await app.destroy();
  });

  it("closes, destroys, and aborts like Chromium", async () => {
    const { app, activate, back, events, watch } = setup();
    activate();
    const closed = watch("a");
    closed.close();
    closed.requestClose();
    activate();
    watch("b").requestClose();
    activate();
    watch("c").destroy();
    const controller = new AbortController();
    activate();
    watch("d", { signal: controller.signal });
    controller.abort();
    back();
    expect(events).toEqual(["a close", "b cancel true", "b close"]);
    await app.destroy();
  });

  it("keeps watchers made after a modal dialog in their own group", async () => {
    const { app, back, events, watch } = setup();
    const opener = app.find((element) => element.classList.contains("opener"));
    const dialog = app.find(
      (element) => element.localName === "dialog",
    ) as HTMLDialogElement;
    app.tap(opener);
    watch("a");
    watch("b");
    expect(back()).toBe(true);
    expect(events).toEqual([
      "b cancel false",
      "b close",
      "a cancel false",
      "a close",
    ]);
    expect(dialog.open).toBe(true);
    expect(back()).toBe(true);
    expect(dialog.open).toBe(false);
    await app.destroy();
  });
});
