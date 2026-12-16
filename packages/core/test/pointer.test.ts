import { expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { document } from "#renderer";
import { launch } from "@nativium/core/headless";
import Pointer from "./fixtures/Pointer.ts";

function byClass(app: Headless, name: string): HTMLElement {
  return app.find((element) =>
    (element.getAttribute("class") ?? "").split(" ").includes(name),
  );
}

it("fires pointer and compatibility mouse events around a tap, as a mobile browser does", async () => {
  const app = launch(Pointer);
  const field = byClass(app, "field");
  const keep = byClass(app, "keep");
  app.tap(field);
  expect(app.focused()).toBe(field);
  app.tap(keep);
  expect(app.text(byClass(app, "log"))).toBe(
    "keep:pointerdown keep:touchstart keep:pointerup keep:touchend keep:mousedown keep:mouseup keep:click",
  );
  const rect = app.rect(keep);
  expect(app.text(byClass(app, "at"))).toBe(
    `${Math.round(rect.x + rect.width / 2)},${Math.round(rect.y + rect.height / 2)},${Math.round(rect.x + rect.width / 2)}`,
  );
  expect(app.focused()).toBe(field);
  app.tap(byClass(app, "suppress"));
  app.tap(keep);
  expect(app.text(byClass(app, "log"))).toMatch(
    / keep:click keep:pointerdown keep:touchstart keep:pointerup keep:touchend keep:click$/,
  );
  expect(document.elementFromPoint(rect.x + 1, rect.y + 1)).toBe(keep);
  app.tap(byClass(app, "cancel"));
  expect(app.text(byClass(app, "log"))).not.toContain("cancel:click");
  await app.destroy();
});

it("reports touch coordinates while a finger drags", async () => {
  const app = launch(Pointer);
  app.drag(byClass(app, "pad"), [
    { x: 10, y: 20 },
    { x: 30, y: 25 },
    { x: 50, y: 30 },
  ]);
  expect(app.text(byClass(app, "moves"))).toBe(
    "touch:30,25 touch:30,1 touch:50,30 touch:50,1 end:0,1",
  );
  await app.destroy();
});
