import { afterAll, expect } from "vitest";
import { renderFixture, sharded, startOracle } from "./harness.ts";

const FIXTURE = "ScrollMarkerActions";
const FRAMES = 4;

const { group, test } = sharded();
const oracle = await startOracle();
const { page } = oracle;

afterAll(async () => {
  await oracle.close();
});

type Step =
  | { button: "left" | "right"; row?: number }
  | { marker: number; row?: number }
  | { tap: number; row?: number }
  | { left: number; row?: number }
  | { key: string; shift?: boolean; row?: number };

type Snapshot = {
  positions: Array<number>;
  markers: Array<Array<string>>;
  buttons: Array<Array<string>>;
  focused: Array<Array<boolean>>;
  active: number;
  label: string | null;
};

function snapshot(scrollers: Array<Element>): Snapshot {
  const color = (element: Element, pseudo: string): string =>
    getComputedStyle(element, pseudo).backgroundColor;
  const items = (scroller: Element): Array<Element> =>
    scroller.classList.contains("cols") ? [] : [...scroller.children];
  return {
    positions: scrollers.map((scroller) => scroller.scrollLeft),
    markers: scrollers.map((scroller) =>
      items(scroller).map((child) => color(child, "::scroll-marker")),
    ),
    buttons: scrollers.map((scroller) => [
      color(scroller, "::scroll-button(left)"),
      color(scroller, "::scroll-button(right)"),
    ]),
    focused: scrollers.map((scroller) =>
      [
        getComputedStyle(scroller, "::scroll-button(left)").color,
        getComputedStyle(scroller, "::scroll-button(right)").color,
        ...items(scroller).map(
          (child) => getComputedStyle(child, "::scroll-marker").color,
        ),
      ].map((value) => value === "rgb(1, 2, 3)"),
    ),
    active: scrollers.indexOf(document.activeElement!),
    label:
      (document.activeElement as HTMLElement | null)?.dataset.label ?? null,
  };
}

function point(row: { x: number; y: number }, action: Step): [number, number] {
  if ("button" in action)
    return [row.x + (action.button === "left" ? 215 : 245), row.y + 15];
  if ("marker" in action) return [row.x + 270 + action.marker * 20, row.y + 10];
  if ("tap" in action) return [row.x + action.tap, row.y + 40];
  return [0, 0];
}

async function settle(): Promise<unknown> {
  return page.evaluate(
    `new Promise((resolve) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(resolve)), 300))`,
  );
}

async function chromium(steps: Array<Step>): Promise<Snapshot> {
  await oracle.open(FIXTURE);
  await settle();
  const rows = await page.evaluate<Array<{ x: number; y: number }>>(
    `[...document.querySelectorAll("[data-row]")].map((row) => { const box = row.getBoundingClientRect(); return { x: box.left, y: box.top }; })`,
  );
  await page.evaluate(
    `document.activeElement instanceof HTMLElement && document.activeElement.blur()`,
  );
  for (const action of steps) {
    const row = rows[action.row ?? 0] ?? { x: 0, y: 0 };
    if ("left" in action)
      await page.evaluate(
        `document.querySelectorAll("[data-scroll]")[${action.row ?? 0}].scrollLeft = ${action.left}`,
      );
    else if ("key" in action)
      await page.keyboard.press(
        action.shift === true ? `Shift+${action.key}` : action.key,
      );
    else await page.mouse.click(...point(row, action));
    await settle();
  }
  return page.evaluate<Snapshot>(
    `(${snapshot.toString()})([...document.querySelectorAll("[data-scroll]")])`,
  );
}

async function headless(steps: Array<Step>): Promise<Snapshot> {
  const app = await renderFixture(FIXTURE, { viewport: oracle.viewport });
  for (let frame = 0; frame < FRAMES; frame++) app.settle();
  const all = [...app.elements()];
  const scrollers = all.filter((element) =>
    Object.hasOwn(element.dataset, "scroll"),
  );
  const rows = all
    .filter((element) => Object.hasOwn(element.dataset, "row"))
    .map((element) => app.rect(element));
  for (const action of steps) {
    const row = rows[action.row ?? 0] ?? { x: 0, y: 0 };
    const scroller = scrollers[action.row ?? 0];
    if ("left" in action) {
      if (scroller != null) scroller.scrollLeft = action.left;
    } else if ("key" in action)
      app.hardwareKey(action.key, { shiftKey: action.shift === true });
    else app.tapAt(...point(row, action));
    for (let frame = 0; frame < FRAMES; frame++) app.settle();
  }
  const out = snapshot(scrollers);
  await app.destroy();
  return out;
}

const CASES: Array<[string, Array<Step>]> = [
  ["at rest", []],
  ["next page", [{ button: "right" }]],
  [
    "pages to the end",
    [{ button: "right" }, { button: "right" }, { button: "right" }],
  ],
  ["page back", [{ button: "right" }, { button: "right" }, { button: "left" }]],
  ["disabled button", [{ button: "left" }]],
  ["marker", [{ marker: 2 }]],
  ["last marker", [{ marker: 4 }]],
  ["marker then scroll", [{ marker: 4 }, { left: 160 }]],
  ["scrolled near a target", [{ left: 74 }]],
  ["scrolled past halfway", [{ left: 76 }]],
  ["snapped page", [{ button: "right", row: 1 }]],
  ["snapped marker", [{ marker: 3, row: 1 }]],
  ["tab into markers", tabs(4)],
  ["tab past the markers", tabs(7)],
  ["shift tab", [...tabs(3), { key: "Tab", shift: true }]],
  ["enter on a button", [...tabs(6), { key: "Enter" }]],
  ["space on a marker", [...tabs(3), { key: " " }]],
  ["arrow from a marker", [...tabs(1), { key: "ArrowRight" }]],
  ["arrow back wraps", [...tabs(1), { key: "ArrowLeft" }]],
  ["tab into tabs", tabs(15)],
  ["arrow in tabs", [...tabs(15), { key: "ArrowRight" }]],
  ["tab after tabs", [...tabs(15), { key: "ArrowRight" }, ...tabs(1)]],
  ["tapped tab", [{ marker: 2, row: 2 }]],
  ["marker moves the tab start", [{ marker: 2, row: 3 }, { key: "Tab" }]],
  [
    "marker moves the shift tab start",
    [
      { marker: 2, row: 3 },
      { key: "Tab", shift: true },
    ],
  ],
  ["tap moves the tab start", [{ tap: 180, row: 3 }, { key: "Tab" }]],
  ["column marker", [{ marker: 3, row: 4 }]],
  ["column marker then tab", [{ marker: 3, row: 4 }, { key: "Tab" }]],
  [
    "column marker then shift tab",
    [
      { marker: 3, row: 4 },
      { key: "Tab", shift: true },
    ],
  ],
  ["column snap", [{ left: 130, row: 5 }]],
  ["snapped column marker", [{ marker: 2, row: 5 }]],
  [
    "tap moves the shift tab start",
    [
      { tap: 180, row: 3 },
      { key: "Tab", shift: true },
    ],
  ],
  [
    "arrow moves the tab start",
    [...tabs(18), { key: "ArrowRight" }, { key: "ArrowRight" }, ...tabs(1)],
  ],
];

function tabs(count: number): Array<Step> {
  return Array.from({ length: count }, () => ({ key: "Tab" }));
}

group("scroll markers", () => {
  for (const [name, steps] of CASES)
    test(`${name} matches Chromium`, async () => {
      expect(await headless(steps)).toEqual(await chromium(steps));
    });
});

const TARGETS = "ScrollTargetGroup";

type TargetStep = { top: number } | { anchor: number };

function anchorColors(): Array<string> {
  return [...document.querySelectorAll("a")].map(
    (anchor) => getComputedStyle(anchor).color,
  );
}

async function chromiumTargets(
  steps: Array<TargetStep>,
): Promise<Array<string>> {
  await oracle.open(TARGETS);
  await settle();
  for (const step of steps) {
    await page.evaluate(
      "top" in step
        ? `document.querySelector("[data-scroll]").scrollTop = ${step.top}`
        : `document.querySelectorAll("a")[${step.anchor}].click()`,
    );
    await settle();
  }
  return steadyColors();
}

async function steadyColors(): Promise<Array<string>> {
  const read = async (): Promise<Array<string>> =>
    page.evaluate<Array<string>>(`(${anchorColors.toString()})()`);
  let last = await read();
  for (let attempt = 0; attempt < 20; attempt++) {
    await settle();
    const next = await read();
    if (next.join(",") === last.join(",")) return next;
    last = next;
  }
  return last;
}

async function headlessTargets(
  steps: Array<TargetStep>,
): Promise<Array<string>> {
  const app = await renderFixture(TARGETS, { viewport: oracle.viewport });
  for (let frame = 0; frame < FRAMES; frame++) app.settle();
  const all = [...app.elements()];
  const scroller = all.find((element) =>
    Object.hasOwn(element.dataset, "scroll"),
  );
  const anchors = all.filter((element) => element.localName === "a");
  for (const step of steps) {
    if ("top" in step) {
      if (scroller != null) scroller.scrollTop = step.top;
    } else anchors[step.anchor]?.click();
    for (let frame = 0; frame < FRAMES; frame++) app.settle();
  }
  const out = anchors.map((anchor) => getComputedStyle(anchor).color);
  await app.destroy();
  return out;
}

const TARGET_CASES: Array<[string, Array<TargetStep>]> = [
  ["at rest", []],
  ["scrolled to the second", [{ top: 80 }]],
  ["scrolled to the end", [{ top: 400 }]],
  ["clicked an anchor", [{ anchor: 2 }]],
  ["clicked then scrolled", [{ anchor: 2 }, { top: 10 }]],
];

group("scroll target groups", () => {
  for (const [name, steps] of TARGET_CASES)
    test(`${name} matches Chromium`, async () => {
      expect(await headlessTargets(steps)).toEqual(
        await chromiumTargets(steps),
      );
    });
});
