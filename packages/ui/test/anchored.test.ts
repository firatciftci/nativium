import "./setup.ts";
import type { Headless } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import { internals, nodeIdOf, pointer } from "@nativium/core/internal/headless";
import { afterEach, expect, it } from "vitest";
import "@nativium/ui/link-preview";
import "@nativium/ui/popover";
import "@nativium/ui/tooltip";

const apps: Array<Headless> = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.destroy();
});

function open(): Headless {
  const app = launch((body) => {
    body.innerHTML = `
<button id="share">Share</button>
<nv-popover for="share" placement="bottom-start" distance="8"><button class="copy">Copy link</button></nv-popover>
<button id="info">Info</button>
<nv-tooltip for="info">More about this</nv-tooltip>`;
  });
  apps.push(app);
  return app;
}

function byId(app: Headless, id: string): HTMLElement {
  return app.find((element) => element.id === id);
}

async function frame(app: Headless): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20));
  app.settle();
}

it("opens a native popover from its anchor and closes on a tap outside", async () => {
  const app = open();
  app.tap(byId(app, "share"));
  await frame(app);
  const [popover] = app.surfaces();
  expect(popover?.name).toBe("popover");
  expect(popover?.props).toMatchObject({
    anchor: nodeIdOf(byId(app, "share")),
    side: "bottom",
    align: "start",
    sideOffset: 8,
    haptic: false,
  });
  expect(byId(app, "share").getAttribute("aria-expanded")).toBe("true");
  expect(app.dismiss("outside")).toBe(true);
  await frame(app);
  expect(app.surfaces()).toEqual([]);
  expect(
    app
      .find((element) => element.localName === "nv-popover")
      .hasAttribute("open"),
  ).toBe(false);
  expect(byId(app, "share").getAttribute("aria-expanded")).toBe("false");
});

it("mounts a native view only for the popover that opens", async () => {
  const app = open();
  await frame(app);
  const views = (): Array<string> =>
    [...internals(app).natives.views.values()].map((view) => view.name);
  expect(views()).toEqual([]);
  app.tap(byId(app, "share"));
  await frame(app);
  expect(views()).toEqual(["popover"]);
});

it("toggles closed from a second tap on its anchor", async () => {
  const app = open();
  app.tap(byId(app, "share"));
  await frame(app);
  app.tap(byId(app, "share"));
  await frame(app);
  expect(app.surfaces()).toEqual([]);
});

it("shows a tooltip above its anchor with a haptic", async () => {
  const app = open();
  app
    .find((element) => element.localName === "nv-tooltip")
    .setAttribute("open", "");
  await frame(app);
  expect(app.surfaces()[0]?.props).toMatchObject({
    anchor: nodeIdOf(byId(app, "info")),
    side: "top",
    haptic: true,
  });
});

it("keeps a tooltip opened by a long press after the release, until the next tap outside", async () => {
  const app = open();
  const info = byId(app, "info");
  pointer(app, info, "pointerdown");
  await new Promise((resolve) => setTimeout(resolve, 550));
  app.settle();
  pointer(app, info, "pointerup");
  await frame(app);
  const tooltip = app.find((element) => element.localName === "nv-tooltip");
  expect(tooltip.hasAttribute("open")).toBe(true);
  expect(app.surfaces()).toHaveLength(1);
  app.tap(byId(app, "share"));
  await frame(app);
  expect(tooltip.hasAttribute("open")).toBe(false);
});
