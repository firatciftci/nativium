import { describe, expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { installWindow } from "#dom/window";
import { nativeHost } from "#renderer";
import { launch } from "@nativium/core/headless";
import Dialogs from "./fixtures/Dialogs.ts";
import TopLayer from "./fixtures/TopLayer.ts";

const viewport = { width: 390, height: 844 };

function setup(): {
  app: Headless;
  byClass: (name: string) => HTMLElement;
  dialog: HTMLDialogElement;
} {
  const app = launch(Dialogs, { viewport });
  installWindow();
  const byClass = (name: string): HTMLElement =>
    app.find((element) => element.classList.contains(name));
  const dialog = app.find(
    (element) => element.localName === "dialog",
  ) as HTMLDialogElement;
  return { app, byClass, dialog };
}

describe("dialogs and popovers", () => {
  it("opens a modal dialog, focuses its autofocus field, and blocks the page", async () => {
    const { app, byClass, dialog } = setup();
    app.tap(byClass("opener"));
    expect(dialog.open).toBe(true);
    expect(app.focused()).toBe(byClass("field"));
    expect(app.style(dialog, "position")).toBe("fixed");
    app.tap(byClass("outside"));
    expect(app.text(byClass("outside-taps"))).toBe("0");
    expect(dialog.open).toBe(true);
    app.tap(byClass("close"));
    expect(dialog.open).toBe(false);
    expect(dialog.returnValue).toBe("done");
    expect(app.focused()).toBe(byClass("opener"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    app.settle();
    expect(app.text(byClass("closes"))).toBe("1");
    app.tap(byClass("outside"));
    expect(app.text(byClass("outside-taps"))).toBe("1");
    await app.destroy();
  });

  it("closes the modal dialog on Escape, the escape gesture, and Android back", async () => {
    const { app, byClass, dialog } = setup();
    app.tap(byClass("opener"));
    expect(app.press(byClass("field"), "Escape")).toBe(false);
    expect(dialog.open).toBe(false);
    app.tap(byClass("opener"));
    expect(app.act(byClass("field"), "escape")).toBe(true);
    expect(dialog.open).toBe(false);
    app.tap(byClass("opener"));
    dialog.addEventListener("cancel", (event) => event.preventDefault(), {
      once: true,
    });
    expect(nativeHost()?.back?.()).toBe(true);
    expect(dialog.open).toBe(true);
    expect(nativeHost()?.back?.()).toBe(true);
    expect(dialog.open).toBe(false);
    await app.destroy();
  });

  it("toggles a popover from its invoker and light-dismisses it", async () => {
    const { app, byClass } = setup();
    const menu = app.find((element) => element.id === "menu");
    expect(app.style(menu, "display")).toBe("none");
    app.tap(byClass("menu-button"));
    expect(menu.matches(":popover-open")).toBe(true);
    expect(app.style(menu, "display")).toBe("block");
    expect(app.style(menu, "position")).toBe("fixed");
    app.tap(byClass("item"));
    expect(menu.matches(":popover-open")).toBe(true);
    app.tap(byClass("outside"));
    expect(menu.matches(":popover-open")).toBe(false);
    expect(app.text(byClass("outside-taps"))).toBe("1");
    app.tap(byClass("menu-button"));
    app.tap(byClass("menu-button"));
    expect(menu.matches(":popover-open")).toBe(false);
    app.tap(byClass("menu-button"));
    expect(app.press(byClass("menu-button"), "Escape")).toBe(false);
    expect(menu.matches(":popover-open")).toBe(false);
    await app.destroy();
  });

  it("paints a modal dialog and its backdrop in the top layer", async () => {
    const app = launch(TopLayer, { viewport });
    installWindow();
    const byClass = (name: string): HTMLElement =>
      app.find((element) => element.classList.contains(name));
    const dialog = byClass("modal") as HTMLDialogElement;
    app.scroll(byClass("scroller"), 0, 150);
    window.scrollTo(0, 300);
    dialog.showModal();
    app.settle();
    expect(window.scrollY).toBe(300);
    const rect = app.rect(dialog);
    expect(rect.x).toBeCloseTo((viewport.width - 206) / 2, 0);
    expect(rect.y).toBeCloseTo((viewport.height - 106) / 2, 0);
    expect(app.tapAt(rect.x + 10, rect.y + 10)).toBe(byClass("inside"));
    expect(dialog.open).toBe(true);
    expect(app.tapAt(5, 5)).toBe(dialog);
    expect(dialog.open).toBe(false);
    expect(app.text(byClass("outside-taps"))).toBe("0");
    expect(app.tapAt(5, 5)).not.toBe(dialog);
    dialog.showModal();
    dialog.style.margin = "0";
    app.settle();
    expect(app.rect(dialog)).toEqual({ x: 0, y: 0, width: 206, height: 106 });
    expect(app.tapAt(10, 10)).toBe(byClass("inside"));
    await app.destroy();
  });
  it("runs button commands like Chromium", () => {
    setup();
    document.body.insertAdjacentHTML(
      "beforeend",
      `<form><button id=b1 commandfor=d command=show-modal></button><button id=b2 type=button commandfor=d command=show-modal></button><button id=b3 type=submit commandfor=d command=show-modal></button></form><dialog id=d></dialog><div id=v></div><div id=pp popover></div><button id=b4 commandfor=v command=show-modal></button><button id=b5 commandfor=v command=--go></button><button id=b6 commandfor=pp command=toggle-popover></button><button id=b7 commandfor=d command=bogus></button><button id=b8 commandfor=d command=Show-Modal></button><button id=b9 commandfor=d command=close value=rv></button><button id=b10 commandfor=d command=request-close value=rq></button>`,
    );
    const byId = (id: string): HTMLElement => {
      const found = document.querySelector<HTMLElement>(`#${id}`);
      if (found == null) throw new TypeError(id);
      return found;
    };
    const dialog = byId("d") as HTMLDialogElement;
    const log: Array<string> = [];
    document.addEventListener(
      "submit",
      (event) => {
        log.push("submit");
        event.preventDefault();
      },
      { capture: true },
    );
    for (const target of [dialog, byId("v"), byId("pp")])
      target.addEventListener("command", (event) => {
        const { command, source, cancelable, bubbles, composed } =
          event as CommandEvent;
        log.push(
          [
            target.id,
            command,
            (source as HTMLElement | null)?.id,
            cancelable,
            bubbles,
            composed,
          ].join(" "),
        );
      });
    dialog.addEventListener("cancel", () => {
      log.push("cancel");
    });
    const results: Record<string, string> = {};
    for (const id of ["b1", "b2", "b3", "b4", "b5", "b6", "b7", "b8"]) {
      byId(id).click();
      results[id] =
        `${log.splice(0).join(",")}|${dialog.open}|${byId("pp").matches(":popover-open")}`;
      if (dialog.open) dialog.close();
    }
    expect(results).toEqual({
      b1: "|false|false",
      b2: "d show-modal b2 true false true|true|false",
      b3: "submit|false|false",
      b4: "|false|false",
      b5: "v --go b5 true false true|false|false",
      b6: "pp toggle-popover b6 true false true|false|true",
      b7: "|false|true",
      b8: "d show-modal b8 true false true|true|false",
    });
    expect((byId("b1") as HTMLButtonElement).type).toBe("button");
    dialog.showModal();
    byId("b9").click();
    expect([dialog.returnValue, dialog.open]).toEqual(["rv", false]);
    dialog.showModal();
    log.length = 0;
    byId("b10").click();
    expect([dialog.returnValue, dialog.open, log]).toEqual([
      "rq",
      false,
      ["d request-close b10 true false true", "cancel"],
    ]);
    expect(() => new CommandEvent("x", { source: {} as Element })).toThrow(
      "Failed to convert value to 'Element'",
    );
  });
});
