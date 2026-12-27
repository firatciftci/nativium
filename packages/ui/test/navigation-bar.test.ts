import "./setup.ts";
import type { Headless } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import { afterEach, expect, it } from "vitest";
import type { NvNavigationBar } from "@nativium/ui/navigation-bar";
import "@nativium/ui/navigation-bar";

const apps: Array<Headless> = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.destroy();
});

function start(markup: string): Headless {
  const app = launch((body) => {
    body.innerHTML = markup;
  });
  apps.push(app);
  return app;
}

const BAR = `<nv-navigation-bar heading="Inbox" subheading="3 unread">
  <nv-bar-item slot="leading" symbol="pencil">Edit</nv-bar-item>
  <nv-bar-item symbol="square.and.pencil" priority="high">Compose</nv-bar-item>
  <nv-bar-item slot="trailing" symbol="trash" priority="low" disabled>Delete</nv-bar-item>
</nv-navigation-bar><main><p>Mail</p></main>`;

function barOf(app: Headless): NvNavigationBar {
  return app.find(
    (element) => element.localName === "nv-navigation-bar",
  ) as NvNavigationBar;
}

it("hands the native bar its title, items, and back button", async () => {
  const app = start(BAR);
  expect(app.natives.view("@nativium/ui/NvNavigationBar").props).toMatchObject({
    heading: "Inbox",
    subheading: "3 unread",
    back: false,
    items: [
      {
        id: 0,
        title: "Edit",
        symbol: "pencil",
        placement: "leading",
        priority: "auto",
        disabled: false,
      },
      {
        id: 1,
        title: "Compose",
        symbol: "square.and.pencil",
        placement: "trailing",
        priority: "high",
        disabled: false,
      },
      {
        id: 2,
        title: "Delete",
        symbol: "trash",
        placement: "trailing",
        priority: "low",
        disabled: true,
      },
    ],
  });
  const bar = barOf(app);
  bar.heading = "Archive";
  bar.querySelectorAll("nv-bar-item")[1]?.replaceChildren("Write");
  await Promise.resolve();
  expect(app.natives.view("@nativium/ui/NvNavigationBar").props).toMatchObject({
    heading: "Archive",
    items: [{ title: "Edit" }, { title: "Write" }, { title: "Delete" }],
  });
});

it("takes no box on the page while the native bar shows", () => {
  const app = start(BAR);
  const bar = barOf(app);
  expect(getComputedStyle(bar).display).toBe("contents");
  expect(app.text(app.find((element) => element.localName === "main"))).toBe(
    "Mail",
  );
});

it("clicks an item when the native bar reports a tap, and never a disabled one", () => {
  const app = start(BAR);
  const clicks: Array<string> = [];
  for (const item of barOf(app).querySelectorAll("nv-bar-item"))
    item.addEventListener("click", () => {
      clicks.push(item.textContent);
    });
  const view = app.natives.view("@nativium/ui/NvNavigationBar");
  app.natives.emit(view, "item", { id: 1 });
  app.natives.emit(view, "item", { id: 2 });
  app.natives.emit(view, "item", { id: 0 });
  expect(clicks).toEqual(["Compose", "Edit"]);
});

it("shows the back button once there is an entry to go back to, and goes back unless the page cancels", async () => {
  const app = start(BAR);
  const bar = barOf(app);
  history.pushState(null, "", "#message");
  await Promise.resolve();
  expect(app.natives.view("@nativium/ui/NvNavigationBar").props.back).toBe(
    true,
  );
  bar.backHidden = true;
  expect(app.natives.view("@nativium/ui/NvNavigationBar").props.back).toBe(
    false,
  );
  bar.backHidden = false;
  const events: Array<string> = [];
  bar.addEventListener(
    "back",
    (event) => {
      events.push("canceled");
      event.preventDefault();
    },
    { once: true },
  );
  const view = app.natives.view("@nativium/ui/NvNavigationBar");
  app.natives.emit(view, "back");
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(location.hash).toBe("#message");
  bar.addEventListener("back", () => {
    events.push("back");
  });
  app.natives.emit(view, "back");
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(events).toEqual(["canceled", "back"]);
  expect(location.hash).toBe("");
});

it("draws its skeleton with appearance: base", () => {
  const app = start(
    `<style>nv-navigation-bar { appearance: base }</style>${BAR}`,
  );
  const bar = barOf(app);
  expect(getComputedStyle(bar).display).toBe("block");
  const parts = bar.shadowRoot?.querySelectorAll("[part]") ?? [];
  expect(Array.from(parts, (part) => part.getAttribute("part"))).toEqual([
    "bar",
    "back",
    "leading",
    "title",
    "heading",
    "subheading",
    "trailing",
  ]);
  expect(bar.shadowRoot?.querySelector("[part=heading]")?.textContent).toBe(
    "Inbox",
  );
  expect(
    bar.shadowRoot?.querySelector<HTMLButtonElement>("[part=back]")?.hidden,
  ).toBe(true);
});
