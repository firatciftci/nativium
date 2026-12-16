import { afterAll, describe, expect, it } from "vitest";
import { ORACLE_TIMEOUT, renderFixture, startOracle } from "./harness.ts";

const FIXTURE = "ScrollSnap";
const FRAMES = 4;

const oracle = await startOracle();
const { page } = oracle;

afterAll(async () => {
  await oracle.close();
});

type ScrollerStep =
  | { to: [number | null, number | null] }
  | { top: number }
  | { left: number }
  | { by: [number, number] }
  | { twice: true }
  | { set: "data-grow" | "data-hide" | "data-unalign" | "data-plain" };

type Step = ScrollerStep | { element: "target" | "focus" | "hash" };

type Snapped = { positions: Array<[number, number]>; events: Array<string> };

type Clock = { isSync: boolean; frame: number; base: number };

type Scroller = {
  scrollTop: number;
  scrollLeft: number;
  scrollTo: (options: { left?: number; top?: number }) => void;
  scrollBy: (x: number, y: number) => void;
  setAttribute: (name: string, value: string) => void;
  addEventListener: (type: string, listener: (event: Event) => void) => void;
};

type Target = {
  id: string;
  dataset: Record<string, string | undefined>;
  scrollIntoView: () => void;
  focus: (options: { preventScroll: boolean }) => void;
};

function listen(scrollers: Array<Scroller>, clock: Clock): Array<string> {
  const log: Array<string> = [];
  for (const [index, scroller] of scrollers.entries())
    for (const type of [
      "scroll",
      "scrollend",
      "scrollsnapchanging",
      "scrollsnapchange",
    ])
      scroller.addEventListener(type, (event) => {
        const names: Array<string> = [
          String(index),
          clock.isSync ? "sync" : String(clock.frame - clock.base),
          type,
        ];
        if (type.startsWith("scrollsnap")) {
          const snap = event as Event & {
            snapTargetBlock: unknown;
            snapTargetInline: unknown;
          };
          for (const target of [snap.snapTargetBlock, snap.snapTargetInline])
            names.push(
              (target as { dataset?: Record<string, string> } | null)?.dataset
                ?.name ?? "-",
            );
        }
        log.push(names.join(" "));
      });
  return log;
}

function act(scroller: Scroller, action: ScrollerStep): void {
  if ("to" in action) {
    const [left, top] = action.to;
    if (left == null) scroller.scrollTo({ top: top ?? 0 });
    else if (top == null) scroller.scrollTo({ left });
    else scroller.scrollTo({ left, top });
  } else if ("top" in action) scroller.scrollTop = action.top;
  else if ("left" in action) scroller.scrollLeft = action.left;
  else if ("by" in action) scroller.scrollBy(...action.by);
  else if ("twice" in action) {
    scroller.scrollTo({ left: 70, top: 70 });
    scroller.scrollTo({ left: 140, top: 140 });
  } else scroller.setAttribute(action.set, "");
}

function step(
  scrollers: Array<Scroller>,
  targets: Array<Target>,
  action: Step,
  perform: typeof act,
): void {
  if (!("element" in action)) {
    for (const scroller of scrollers) perform(scroller, action);
    return;
  }
  for (const target of targets) {
    if (target.dataset[action.element] == null) continue;
    if (action.element === "target") target.scrollIntoView();
    else if (action.element === "focus") target.focus({ preventScroll: true });
    else location.hash = `#${target.id}`;
  }
}

async function chromium(steps: Array<Step>): Promise<Snapped> {
  await oracle.open(FIXTURE);
  await page.evaluate(`(async () => {
    const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await frames();
    const clock = { isSync: false, frame: 0, base: 0 };
    globalThis.__clock = clock;
    const tick = () => {
      clock.frame += 1;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    globalThis.__snapLog = (${listen.toString()})([...document.querySelectorAll("[data-scroll]")], clock);
    await frames();
  })()`);
  for (const action of steps)
    await page.evaluate(`(async () => {
      const clock = globalThis.__clock;
      clock.base = clock.frame;
      clock.isSync = true;
      (${step.toString()})([...document.querySelectorAll("[data-scroll]")], [...document.querySelectorAll("[data-name]")], ${JSON.stringify(action)}, ${act.toString()});
      clock.isSync = false;
      while (clock.frame - clock.base < ${FRAMES})
        await new Promise((resolve) => requestAnimationFrame(resolve));
    })()`);
  return page.evaluate(`(() => ({
    positions: [...document.querySelectorAll("[data-scroll]")].map((element) => [element.scrollLeft, element.scrollTop]),
    events: globalThis.__snapLog,
  }))()`);
}

async function headless(steps: Array<Step>): Promise<Snapped> {
  const app = await renderFixture(FIXTURE, { viewport: oracle.viewport });
  for (let frame = 0; frame < FRAMES; frame++) app.settle();
  const all = [...app.elements()];
  const scrollers = all.filter((element) =>
    Object.hasOwn(element.dataset, "scroll"),
  );
  const targets = all.filter((element) =>
    Object.hasOwn(element.dataset, "name"),
  );
  const clock: Clock = { isSync: false, frame: 0, base: 0 };
  const events = listen(scrollers, clock);
  for (const action of steps) {
    clock.base = clock.frame;
    clock.isSync = true;
    step(scrollers, targets, action, act);
    clock.isSync = false;
    for (let frame = 0; frame < FRAMES; frame++) {
      app.settle();
      clock.frame += 1;
    }
  }
  const out: Snapped = {
    positions: scrollers.map((element) => [
      element.scrollLeft,
      element.scrollTop,
    ]),
    events,
  };
  await app.destroy();
  return out;
}

const CASES: Array<[string, Array<Step>]> = [
  ["at rest", []],
  ["scrollTo", [{ to: [100, 100] }]],
  ["scrollTo past the end", [{ to: [5000, 5000] }]],
  ["scrollTo on one axis", [{ to: [null, 95] }]],
  ["scrollTo the current position", [{ to: [0, 0] }]],
  ["scrollTo twice in one task", [{ twice: true }]],
  ["scrollTop", [{ top: 110 }]],
  ["scrollLeft", [{ left: 110 }]],
  ["scrollLeft negative", [{ left: -110 }]],
  ["scrollBy", [{ by: [20, 20] }]],
  ["scrollBy backward", [{ to: [200, 200] }, { by: [-20, -20] }]],
  ["scrollBy one pixel", [{ by: [1, 1] }]],
  ["scrollBy past a stop", [{ by: [100, 100] }]],
  ["scrollIntoView", [{ element: "target" }]],
  ["scrollIntoView then back", [{ element: "target" }, { to: [0, 0] }]],
  ["layout change", [{ to: [100, 100] }, { set: "data-grow" }]],
  ["snap target hidden", [{ element: "target" }, { set: "data-hide" }]],
  ["snap target unaligned", [{ element: "target" }, { set: "data-unalign" }]],
  ["snapping turned off", [{ to: [100, 100] }, { set: "data-plain" }]],
  ["focused area", [{ element: "focus" }, { to: [70, 70] }]],
  [
    "targeted area",
    [{ element: "hash" }, { to: [140, 140] }, { to: [70, 70] }],
  ],
];

function byScroller({ positions, events }: Snapped): Snapped {
  const frames: Array<string> = [];
  for (const event of events) {
    const [, frame = ""] = event.split(" ", 2);
    if (!frames.includes(frame)) frames.push(frame);
  }
  const key = (event: string): [number, number] => {
    const [scroller = "", frame = ""] = event.split(" ", 2);
    return [frames.indexOf(frame), Number(scroller)];
  };
  return {
    positions,
    events: events.toSorted((a, b) => {
      const [frameA, scrollerA] = key(a);
      const [frameB, scrollerB] = key(b);
      return frameA - frameB || scrollerA - scrollerB;
    }),
  };
}

describe("scroll snap", () => {
  for (const [name, steps] of CASES)
    it(
      `${name} matches Chromium`,
      async () => {
        expect(byScroller(await headless(steps))).toEqual(
          byScroller(await chromium(steps)),
        );
      },
      ORACLE_TIMEOUT,
    );
});
