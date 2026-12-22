import "./setup.ts";
import type { Headless } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import { afterEach, expect, it } from "vitest";
import type { NvFrame } from "./fixtures/frame.ts";
import "./fixtures/frame.ts";

const apps: Array<Headless> = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.destroy();
});

function start(): Headless {
  const app = launch((body) => {
    body.innerHTML = `<button id="anchor">More</button><div id="card"><p>Card</p></div><div id="other"></div><nv-frame content="card" anchor="anchor"></nv-frame>`;
  });
  apps.push(app);
  return app;
}

function byId(app: Headless, id: string): HTMLElement {
  const found = app.find((element) => element.id === id);
  if (!(found instanceof HTMLElement)) throw new TypeError(`no #${id}`);
  return found;
}

it("hands element props to the view and draws a content element as a surface", () => {
  const app = start();
  const card = byId(app, "card");
  const anchor = byId(app, "anchor");
  expect(app.natives.view("@nativium/ui/Frame").props).toEqual({
    content: card,
    anchor,
  });
  expect(card.dataset.nativiumSurface).toBe("fill");
  expect(anchor.dataset.nativiumSurface).toBeUndefined();
  const frame = app.find(
    (element) => element.localName === "nv-frame",
  ) as NvFrame;
  const other = byId(app, "other");
  frame.content = other;
  expect(app.natives.view("@nativium/ui/Frame").props.content).toBe(other);
  expect(card.dataset.nativiumSurface).toBeUndefined();
  expect(other.dataset.nativiumSurface).toBe("fill");
  frame.remove();
  expect(other.dataset.nativiumSurface).toBeUndefined();
});
