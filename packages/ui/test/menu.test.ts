import "./setup.ts";
import type { Headless } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import { internals } from "@nativium/core/internal/headless";
import { afterEach, expect, it } from "vitest";
import "@nativium/ui/menu";

const apps: Array<Headless> = [];
const log: Array<string> = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.destroy();
  log.length = 0;
});

function open(style = ""): Headless {
  const app = launch((body) => {
    body.innerHTML = `<style>${style}</style><div class="root">
<button id="options">Options</button>
<nv-menu for="options">
  <nv-menuitem class="profile">Profile <kbd>⌘P</kbd></nv-menuitem>
  <nv-menuitem disabled destructive>Billing</nv-menuitem>
  <hr>
  <nv-menuitemcheckbox class="bold" keepopen>Bold</nv-menuitemcheckbox>
  <fieldset>
    <legend>Size</legend>
    <nv-menuitemradio checked>Small</nv-menuitemradio>
    <nv-menuitemradio class="large">Large</nv-menuitemradio>
  </fieldset>
  <nv-submenu>
    <nv-menuitem>Share</nv-menuitem>
    <nv-menu><nv-menuitem class="mail">Mail</nv-menuitem><nv-menuitemcheckbox>Copy me</nv-menuitemcheckbox></nv-menu>
  </nv-submenu>
</nv-menu>
<p id="saved">Saved</p>
<nv-menu for="saved" context><nv-menuitem class="rename">Rename</nv-menuitem></nv-menu></div>`;
    const root = body.querySelector(".root");
    root?.addEventListener("click", (event) => {
      const target = event.target as Element;
      if (target.localName.startsWith("nv-menuitem"))
        log.push(`click:${target.textContent.trim().split(" ", 1).join("")}`);
      if (target.classList.contains("profile")) event.preventDefault();
    });
    root?.addEventListener("select", () => {
      log.push("select");
    });
    root?.addEventListener("change", (event) => {
      log.push(`change:${(event.target as Element).textContent.trim()}`);
    });
  });
  apps.push(app);
  return app;
}

it("builds a native menu from its items and runs the one the user picks", () => {
  const app = open();
  app.tap(app.find((element) => element.id === "options"));
  const [menu] = app.surfaces();
  expect(menu?.name).toBe("menu");
  expect(menu?.items).toMatchObject([
    {
      kind: "section",
      children: [
        { kind: "item", title: "Profile", shortcut: "⌘P" },
        { kind: "item", title: "Billing", disabled: true, destructive: true },
      ],
    },
    {
      kind: "section",
      children: [{ kind: "checkbox", title: "Bold", checked: false }],
    },
    {
      kind: "section",
      title: "Size",
      children: [
        { kind: "radio", title: "Small", checked: true },
        { kind: "radio", title: "Large", checked: false },
      ],
    },
    {
      kind: "section",
      children: [
        { kind: "submenu", title: "Share", children: [{ title: "Mail" }, {}] },
      ],
    },
  ]);
  app.select("Profile");
  expect(app.surfaces()).toHaveLength(1);
  app.select("Bold");
  expect(JSON.stringify(app.surfaces()[0]?.items)).toContain(
    '"title":"Bold","checked":true',
  );
  app.select("Large");
  expect(log).toEqual([
    "click:Profile",
    "click:Bold",
    "change:Bold",
    "click:Large",
    "change:Large",
  ]);
  expect(app.surfaces()).toEqual([]);
  expect(
    app.find((element) => element.localName === "nv-menu").hasAttribute("open"),
  ).toBe(false);
});

it("toggles a checkbox in a native submenu once", () => {
  const app = open();
  app.tap(app.find((element) => element.id === "options"));
  app.select("Copy me");
  expect(log).toEqual(["click:Copy", "change:Copy me"]);
  expect(app.surfaces()).toEqual([]);
});

it.each([false, true])(
  "gives a click handler the item's new state in a native menu, and takes it back when the click is canceled: %s",
  async (isCanceled) => {
    const app = launch((body) => {
      body.innerHTML = `<button id="style">Style</button><nv-menu for="style">
  <nv-menuitemcheckbox keepopen>Bold</nv-menuitemcheckbox>
  <nv-menuitemradio keepopen checked>Small</nv-menuitemradio>
  <nv-menuitemradio keepopen>Large</nv-menuitemradio>
</nv-menu>`;
      for (const type of ["click", "change"])
        body.querySelector("nv-menu")?.addEventListener(type, (event) => {
          const item =
            event.target as HTMLElementTagNameMap["nv-menuitemcheckbox"];
          const { checked } = item;
          log.push(`${type}:${item.textContent}:${checked}`);
          if (isCanceled) event.preventDefault();
          else
            queueMicrotask(() => {
              item.checked = checked;
            });
        });
    });
    apps.push(app);
    app.tap(app.find((element) => element.id === "style"));
    const checked = (): Array<string> =>
      app
        .surfaces()[0]
        ?.items?.filter((item) => "checked" in item && item.checked)
        .map((item) => item.title ?? "") ?? [];
    app.select("Bold");
    app.select("Large");
    await Promise.resolve();
    expect(checked()).toEqual(isCanceled ? ["Small"] : ["Bold", "Large"]);
    const menu = app.find((element) => element.localName === "nv-menu");
    expect(
      Array.from(
        menu.querySelectorAll("[checked]"),
        (item) => item.textContent,
      ),
    ).toEqual(checked());
    expect(log).toEqual(
      isCanceled
        ? ["click:Bold:true", "click:Large:true"]
        : [
            "click:Bold:true",
            "change:Bold:true",
            "click:Large:true",
            "change:Large:true",
          ],
    );
  },
);

it("mounts a dropdown's native menu when it first opens, and a context menu's at once", () => {
  const app = open();
  app.settle();
  const modes = (): Array<unknown> =>
    [...internals(app).natives.views.values()].map((view) => view.props.mode);
  expect(modes()).toEqual(["context"]);
  app.tap(app.find((element) => element.id === "options"));
  expect(modes()).toEqual(["context", "dropdown"]);
  expect(app.surfaces()).toHaveLength(1);
});

it("mounts a context menu's native menu when the context attribute is added", () => {
  const app = launch((body) => {
    body.innerHTML = `<p id="note">Note</p><nv-menu for="note"><nv-menuitem>Pin</nv-menuitem></nv-menu>`;
  });
  apps.push(app);
  const modes = (): Array<unknown> =>
    [...internals(app).natives.views.values()].map((view) => view.props.mode);
  expect(modes()).toEqual([]);
  app
    .find((element) => element.localName === "nv-menu")
    .toggleAttribute("context", true);
  app.settle();
  expect(modes()).toEqual(["context"]);
});

it("opens its skeleton instead of a native menu with appearance: base", () => {
  const app = open("nv-menu { appearance: base; }");
  app.tap(app.find((element) => element.id === "options"));
  expect(app.surfaces()).toEqual([]);
  expect(
    app.find((element) => element.localName === "nv-menu").hasAttribute("open"),
  ).toBe(true);
});

it("opens a context menu from a long press", () => {
  const app = open();
  app.longPress(app.find((element) => element.id === "saved"));
  app.select("Rename");
  expect(log).toEqual(["click:Rename"]);
});

function toggles(menu: Element): void {
  for (const type of ["beforetoggle", "toggle"])
    menu.addEventListener(type, (event) => {
      if (event instanceof ToggleEvent)
        log.push(`${type}:${event.oldState}-${event.newState}`);
    });
}

it.each(["", "nv-menu { appearance: base; }"])(
  "fires beforetoggle and toggle as it opens and closes, with the style %j",
  async (style) => {
    const app = open(style);
    const menu = app.find((element) => element.localName === "nv-menu");
    toggles(menu);
    const tick = async (): Promise<void> => {
      app.settle();
      await new Promise((resolve) => setTimeout(resolve, 20));
      app.settle();
    };
    app.tap(app.find((element) => element.id === "options"));
    await tick();
    menu.toggleAttribute("open", false);
    await tick();
    expect(log).toEqual([
      "beforetoggle:closed-open",
      "toggle:closed-open",
      "beforetoggle:open-closed",
      "toggle:open-closed",
    ]);
    log.length = 0;
    for (const isOpen of [true, false, true])
      menu.toggleAttribute("open", isOpen);
    await tick();
    expect(log).toEqual([
      "beforetoggle:closed-open",
      "beforetoggle:open-closed",
      "beforetoggle:closed-open",
      "toggle:closed-open",
    ]);
  },
);

it("fires them when the user picks an item or dismisses a native menu, and opens nothing when beforetoggle is canceled", async () => {
  const app = open();
  const menu = app.find((element) => element.localName === "nv-menu");
  const context = app.find((element) => element.hasAttribute("context"));
  const tick = async (): Promise<void> => {
    app.settle();
    await new Promise((resolve) => setTimeout(resolve, 20));
  };
  const button = app.find((element) => element.id === "options");
  const saved = app.find((element) => element.id === "saved");
  toggles(menu);
  toggles(context);
  app.tap(button);
  await tick();
  log.length = 0;
  app.select("Mail");
  await tick();
  expect(log).toEqual([
    "click:Mail",
    "beforetoggle:open-closed",
    "toggle:open-closed",
  ]);
  log.length = 0;
  app.longPress(saved);
  await tick();
  app.dismiss();
  await tick();
  expect(log).toEqual([
    "beforetoggle:closed-open",
    "toggle:closed-open",
    "beforetoggle:open-closed",
    "toggle:open-closed",
  ]);
  for (const each of [menu, context])
    each.addEventListener("beforetoggle", (event) => {
      event.preventDefault();
    });
  log.length = 0;
  app.tap(button);
  app.longPress(saved);
  await tick();
  expect(app.surfaces()).toEqual([]);
  expect([menu, context].map((each) => each.hasAttribute("open"))).toEqual([
    false,
    false,
  ]);
  expect(log).toEqual(["beforetoggle:closed-open", "beforetoggle:closed-open"]);
});

it("runs a late pick from a menu that a script closed, and keeps the menu it opened since", () => {
  const app = open();
  const menu = app.find((element) => element.localName === "nv-menu");
  app.tap(app.find((element) => element.id === "options"));
  const shown = internals(app).natives.top();
  const large = shown?.items
    ?.flatMap((item) => ("children" in item ? item.children : [item]))
    .find((item) => item.title === "Large");
  if (shown == null || large == null || !("id" in large))
    throw new Error("no menu is open");
  const { showing } = shown;
  menu.removeAttribute("open");
  menu.setAttribute("open", "");
  log.length = 0;
  const reply = shown.emit("select", { showing, id: large.id });
  expect(reply).toEqual({ keep: false, items: [] });
  expect(log).toContain("click:Large");
  expect(menu.hasAttribute("open")).toBe(true);
});

it("stays open when a script closes and opens it again before the host tells that the user dismissed it", () => {
  const app = open();
  const menu = app.find((element) => element.localName === "nv-menu");
  app.tap(app.find((element) => element.id === "options"));
  const shown = internals(app).natives.top();
  if (shown == null) throw new Error("no menu is open");
  const first = shown.showing;
  menu.removeAttribute("open");
  menu.setAttribute("open", "");
  shown.emit("dismissed", { showing: first });
  expect(menu.hasAttribute("open")).toBe(true);
  shown.emit("dismissed", { showing: shown.showing });
  expect(menu.hasAttribute("open")).toBe(false);
});
