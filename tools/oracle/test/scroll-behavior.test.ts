import { render } from "@nativium/svelte/headless";
import { afterAll, describe, expect, it } from "vitest";
import { isolatedFixture, ORACLE_TIMEOUT, startOracle } from "./harness.ts";

const FIXTURE = "ScrollBehavior";
const WAIT = 2000;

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
  scrolls: Array<boolean>;
  ends: Array<number>;
};

type Recorder = { run: Run; settled: () => boolean };

function start(scrollers: Array<Scroller>, mark: Mark): Recorder {
  const counts = scrollers.map(() => ({ scrolls: 0, ends: 0 }));
  for (const [index, scroller] of scrollers.entries()) {
    scroller.addEventListener("scroll", () => {
      counts[index]!.scrolls += 1;
    });
    scroller.addEventListener("scrollend", () => {
      counts[index]!.ends += 1;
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
    scrolls: [],
    ends: [],
  };
  return {
    run,
    settled: () => {
      if (counts.some(({ ends }) => ends === 0)) return false;
      run.final = scrollers.map((scroller) => scroller.scrollTop);
      run.scrolls = counts.map(({ scrolls }) => scrolls > 1);
      run.ends = counts.map(({ ends }) => ends);
      return true;
    },
  };
}

async function chromium(): Promise<Run> {
  await oracle.open(FIXTURE);
  return page.evaluate(`(async () => {
    const recorder = (${start.toString()})([...document.querySelectorAll("[data-scroll]")], document.getElementById("mark"));
    const until = performance.now() + ${WAIT};
    while (!recorder.settled() && performance.now() < until)
      await new Promise((resolve) => requestAnimationFrame(resolve));
    return recorder.run;
  })()`);
}

async function headless(): Promise<Run> {
  const component = await isolatedFixture(FIXTURE);
  const app = render(component, { viewport: oracle.viewport });
  app.settle();
  const all = [...app.elements()];
  const scrollers = all.filter((element) =>
    Object.hasOwn(element.dataset, "scroll"),
  );
  const mark = all.find((element) => element.id === "mark");
  if (mark == null) throw new Error("no mark");
  const recorder = start(scrollers, mark);
  const until = performance.now() + WAIT;
  while (!recorder.settled() && performance.now() < until) {
    app.settle();
    await new Promise((resolve) => setTimeout(resolve, 16));
  }
  await app.destroy();
  return recorder.run;
}

describe("scroll-behavior", () => {
  it(
    "smooth scrolls animate to the same end as Chromium",
    async () => {
      const expected = await chromium();
      expect(expected.immediate).toEqual([0, 0, 50, 0, 0, 0]);
      expect(expected.final.slice(1)).toEqual([400, 50, 300, 100, 12]);
      expect(await headless()).toEqual(expected);
    },
    ORACLE_TIMEOUT,
  );
});
