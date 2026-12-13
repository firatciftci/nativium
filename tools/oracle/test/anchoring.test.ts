import { render } from "@nativium/svelte/headless";
import { afterAll, describe, expect, it } from "vitest";
import { isolatedFixture, ORACLE_TIMEOUT, startOracle } from "./harness.ts";

const FIXTURE = "ScrollAnchoring";
const FRAMES = 4;

const oracle = await startOracle({
  scale: Number(process.env.SN_ORACLE_SCALE ?? 1),
});
const { page } = oracle;

afterAll(async () => {
  await oracle.close();
});

type Step = { top: number } | { set: "data-grow" | "data-shrink" };

type Anchored = { positions: Array<number>; events: Array<string> };

type Clock = { isSync: boolean; frame: number; base: number };

type Scroller = {
  scrollTop: number;
  setAttribute: (name: string, value: string) => void;
  addEventListener: (type: string, listener: () => void) => void;
};

function listen(scrollers: Array<Scroller>, clock: Clock): Array<string> {
  const log: Array<string> = [];
  for (const [index, scroller] of scrollers.entries())
    scroller.addEventListener("scroll", () => {
      log.push(
        `${index} ${clock.isSync ? "sync" : String(clock.frame - clock.base)} ${scroller.scrollTop}`,
      );
    });
  return log;
}

function act(scrollers: Array<Scroller>, action: Step): Array<number> {
  const read: Array<number> = [];
  for (const scroller of scrollers) {
    if ("top" in action) scroller.scrollTop = action.top;
    else scroller.setAttribute(action.set, "");
    read.push(scroller.scrollTop);
  }
  return read;
}

async function chromium(steps: Array<Step>): Promise<Anchored> {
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
    globalThis.__anchorLog = (${listen.toString()})([...document.querySelectorAll("[data-scroll]")], clock);
    globalThis.__reads = [];
    await frames();
  })()`);
  for (const action of steps)
    await page.evaluate(`(async () => {
      const clock = globalThis.__clock;
      clock.base = clock.frame;
      clock.isSync = true;
      globalThis.__reads.push(...(${act.toString()})([...document.querySelectorAll("[data-scroll]")], ${JSON.stringify(action)}));
      clock.isSync = false;
      while (clock.frame - clock.base < ${FRAMES})
        await new Promise((resolve) => requestAnimationFrame(resolve));
    })()`);
  return page.evaluate(`(() => ({
    positions: [...globalThis.__reads, ...[...document.querySelectorAll("[data-scroll]")].map((element) => element.scrollTop)],
    events: globalThis.__anchorLog,
  }))()`);
}

async function headless(steps: Array<Step>): Promise<Anchored> {
  const component = await isolatedFixture(FIXTURE);
  const app = render(component, { viewport: oracle.viewport });
  for (let frame = 0; frame < FRAMES; frame++) app.settle();
  const scrollers = [...app.elements()].filter((element) =>
    Object.hasOwn(element.dataset, "scroll"),
  );
  const clock: Clock = { isSync: false, frame: 0, base: 0 };
  const events = listen(scrollers, clock);
  const reads: Array<number> = [];
  for (const action of steps) {
    clock.base = clock.frame;
    clock.isSync = true;
    reads.push(...act(scrollers, action));
    clock.isSync = false;
    for (let frame = 0; frame < FRAMES; frame++) {
      app.settle();
      clock.frame += 1;
    }
  }
  const out: Anchored = {
    positions: [...reads, ...scrollers.map((element) => element.scrollTop)],
    events,
  };
  await app.destroy();
  return out;
}

const CASES: Array<[string, Array<Step>]> = [
  ["content grows above", [{ top: 75 }, { set: "data-grow" }]],
  ["content shrinks above", [{ top: 75 }, { set: "data-shrink" }]],
  ["at the top", [{ set: "data-grow" }]],
  [
    "scrolled again after an adjustment",
    [{ top: 75 }, { set: "data-grow" }, { top: 40 }],
  ],
];

describe("scroll anchoring", () => {
  for (const [name, steps] of CASES)
    it(
      `${name} matches Chromium`,
      async () => {
        expect(await headless(steps)).toEqual(await chromium(steps));
      },
      ORACLE_TIMEOUT,
    );
});
