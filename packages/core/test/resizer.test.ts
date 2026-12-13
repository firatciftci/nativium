import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, assert, describe, expect, inject, it } from "vitest";
import { document, SNElement } from "#renderer";
import { RESIZER_CASES } from "./fixtures/resizer-cases.ts";
import Resizer from "./fixtures/Resizer.svelte";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const EVENTS = [
  "pointerdown",
  "pointermove",
  "pointerup",
  "mousedown",
  "mouseup",
  "click",
];
const STEPS = 4;

type Result = { width: string; height: string; events: Array<string> };
type Point = { x: number; y: number };

function path(
  from: [number, number],
  by: [number, number],
): [Point, ...Array<Point>] {
  const points: [Point, ...Array<Point>] = [{ x: from[0], y: from[1] }];
  if (by[0] === 0 && by[1] === 0) return points;
  for (let step = 1; step <= STEPS; step++)
    points.push({
      x: from[0] + (by[0] * step) / STEPS,
      y: from[1] + (by[1] * step) / STEPS,
    });
  return points;
}

const browser = await chromium.connect(inject("chromium"));
const context = await browser.newContext(PHONE);

afterAll(async () => {
  await browser.close();
});

function touch(
  x: number,
  y: number,
): Array<{ x: number; y: number; id: number }> {
  return [{ x, y, id: 1 }];
}

async function chromiumResults(): Promise<Array<Result>> {
  const page = await context.newPage();
  const areas = RESIZER_CASES.map(
    (item) =>
      `<textarea${item.dir == null ? "" : ` dir="${item.dir}"`} style="position: absolute; ${item.style}"></textarea>`,
  );
  await page.setContent(
    `<!doctype html>${PHONE_META}<body>${areas.join("")}</body>`,
  );
  await page.evaluate((types) => {
    const log: Array<string> = [];
    Reflect.set(globalThis, "log", log);
    for (const type of types)
      globalThis.document.addEventListener(
        type,
        () => {
          log.push(type);
        },
        { capture: true },
      );
  }, EVENTS);
  const session = await context.newCDPSession(page);
  const results: Array<Result> = [];
  for (const [index, item] of RESIZER_CASES.entries()) {
    const [first, ...rest] = path(item.from, item.by);
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: touch(first.x, first.y),
    });
    for (const point of rest)
      await session.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: touch(point.x, point.y),
      });
    await session.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await page.waitForTimeout(rest.length === 0 ? 400 : 50);
    results.push(
      await page.evaluate((at) => {
        const area = globalThis.document.querySelectorAll("textarea")[at];
        const log = Reflect.get(globalThis, "log") as Array<string>;
        const events = log.splice(0);
        return {
          width: area?.style.width ?? "",
          height: area?.style.height ?? "",
          events,
        };
      }, index),
    );
  }
  await page.close();
  return results;
}

const expected = await chromiumResults();

describe("dragging the resizer matches Chromium", () => {
  const app = render(Resizer, { viewport: { width: 390, height: 844 } });
  const areas = [...document.querySelectorAll("textarea")].filter(
    (node) => node instanceof SNElement,
  );
  const log: Array<string> = [];
  for (const type of EVENTS)
    document.addEventListener(
      type,
      () => {
        log.push(type);
      },
      { capture: true },
    );

  for (const [index, item] of RESIZER_CASES.entries())
    it(item.name, () => {
      app.dragAt(path(item.from, item.by));
      const area = areas[index];
      const events = log.splice(0);
      const result = expected[index];
      assert(area != null && result != null);
      expect({
        width: area.style.getPropertyValue("width"),
        height: area.style.getPropertyValue("height"),
      }).toEqual({ width: result.width, height: result.height });
      if (item.name !== "none") expect(events).toEqual(result.events);
    });
});
