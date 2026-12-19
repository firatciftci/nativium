import { afterAll, describe, expect, it } from "vitest";
import { ORACLE_TIMEOUT, renderFixture, startOracle } from "./harness.ts";

const FIXTURE = "ScrollBehavior";
const WAIT = 2000;
const FRAME = 16;
const LONG = 1;
const SHORT = 5;

const oracle = await startOracle();
const { page } = oracle;

afterAll(async () => {
  await oracle.close();
});

type Scroller = {
  scrollTop: number;
  scrollTo: (options: { top: number; behavior?: ScrollBehavior }) => void;
  scrollBy: (options: { top: number; behavior?: ScrollBehavior }) => void;
  addEventListener: (type: string, listener: () => void) => void;
};

type Mark = { scrollIntoView: (options: { behavior: ScrollBehavior }) => void };

type Run = {
  immediate: Array<number>;
  final: Array<number>;
  order: Array<string>;
  landed: Array<boolean>;
  ends: Array<number>;
};

type Recorder = { run: Run; scrolls: Array<number>; settled: () => boolean };

function start(scrollers: Array<Scroller>, mark: Mark): Recorder {
  const logs = scrollers.map(() => ({
    events: [] as Array<string>,
    positions: [] as Array<number>,
  }));
  for (const [index, scroller] of scrollers.entries()) {
    const log = logs[index]!;
    for (const type of ["scroll", "scrollend"])
      scroller.addEventListener(type, () => {
        log.events.push(type);
        if (type === "scroll") log.positions.push(scroller.scrollTop);
      });
  }
  const [, second, third, fourth, fifth, sixth] = scrollers;
  mark.scrollIntoView({ behavior: "smooth" });
  second!.scrollTop = 400;
  third!.scrollTo({ top: 50, behavior: "instant" });
  fourth!.scrollBy({ top: 300 });
  fifth!.scrollTo({ top: 400, behavior: "smooth" });
  fifth!.scrollBy({ top: 100, behavior: "smooth" });
  sixth!.scrollTop = 12;
  const run: Run = {
    immediate: scrollers.map((scroller) => scroller.scrollTop),
    final: [],
    order: [],
    landed: [],
    ends: [],
  };
  const scrolls: Array<number> = [];
  return {
    run,
    scrolls,
    settled: () => {
      if (logs.some(({ events }) => !events.includes("scrollend")))
        return false;
      run.final = scrollers.map((scroller) => scroller.scrollTop);
      run.order = logs.map(({ events }) =>
        events.filter((type, index) => type !== events[index - 1]).join(" "),
      );
      run.landed = logs.map(
        ({ positions }, index) => positions.at(-1) === run.final[index],
      );
      run.ends = logs.map(
        ({ events }) => events.filter((type) => type === "scrollend").length,
      );
      scrolls.splice(
        0,
        scrolls.length,
        ...logs.map(
          ({ events }) => events.filter((type) => type === "scroll").length,
        ),
      );
      return true;
    },
  };
}

async function chromium(): Promise<{ run: Run; scrolls: Array<number> }> {
  await oracle.open(FIXTURE);
  return page.evaluate(`(async () => {
    const recorder = (${start.toString()})([...document.querySelectorAll("[data-scroll]")], document.getElementById("mark"));
    const until = performance.now() + ${WAIT};
    while (!recorder.settled() && performance.now() < until)
      await new Promise((resolve) => requestAnimationFrame(resolve));
    return { run: recorder.run, scrolls: recorder.scrolls };
  })()`);
}

async function headless(
  stall = 0,
): Promise<{ run: Run; scrolls: Array<number> }> {
  const app = await renderFixture(FIXTURE, { viewport: oracle.viewport });
  app.settle();
  const all = [...app.elements()];
  const scrollers = all.filter((element) =>
    Object.hasOwn(element.dataset, "scroll"),
  );
  const mark = all.find((element) => element.id === "mark");
  if (mark == null) throw new Error("no mark");
  const recorder = start(scrollers, mark);
  for (let frame = 0; frame < WAIT / FRAME && !recorder.settled(); frame++) {
    await new Promise((resolve) => setTimeout(resolve, stall));
    app.advance(FRAME);
  }
  await app.destroy();
  return { run: recorder.run, scrolls: recorder.scrolls };
}

describe("scroll-behavior", () => {
  it(
    "smooth scrolls end where Chromium's do, with the same events",
    async () => {
      const expected = await chromium();
      expect(expected.run.immediate).toEqual([0, 0, 50, 0, 0, 0]);
      expect(expected.run.final.slice(1)).toEqual([400, 50, 300, 100, 12]);
      expect(expected.scrolls[LONG]).toBeGreaterThan(1);
      const actual = await headless();
      expect(actual.run).toEqual(expected.run);
      expect(actual.scrolls.map((count) => count > 1)).toEqual([
        true,
        true,
        false,
        true,
        true,
        true,
      ]);
    },
    ORACLE_TIMEOUT,
  );

  it(
    "animates a 12 px smooth scroll over more than one frame however long the host takes between frames",
    async () => {
      const steady = await headless();
      const stalled = await headless(200);
      expect(stalled.scrolls[SHORT]).toBeGreaterThan(1);
      expect(stalled).toEqual(steady);
    },
    ORACLE_TIMEOUT,
  );
});
