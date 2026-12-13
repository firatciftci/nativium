import { installWindow, render } from "@nativium/svelte/headless";
import { afterAll, describe, expect, it } from "vitest";
import { isolatedFixture, ORACLE_TIMEOUT, startOracle } from "./harness.ts";

installWindow();

const FIXTURE = "ScriptTimelines";
const OFFSETS = [0, 150, 300, 500];

const oracle = await startOracle();
const { page } = oracle;

afterAll(async () => {
  await oracle.close();
});

type Probe = {
  animations: Array<Animation>;
  timelines: Array<AnimationTimeline>;
};

function setup(elements: Array<object>): void {
  const [scroller, bar, , card] = elements as Array<HTMLElement>;
  if (scroller == null || bar == null || card == null) return;
  const scroll = new ScrollTimeline({ source: scroller });
  const view = new ViewTimeline({ subject: card, inset: "20px auto" });
  const auto: unknown = "auto";
  const listed = new ViewTimeline({
    subject: card,
    inset: [CSS.px(10), auto as CSSKeywordValue],
  });
  const probe: Probe = {
    timelines: [
      scroll,
      view,
      listed,
      new ScrollTimeline({ source: null }),
      new ScrollTimeline({ source: scroller, axis: "inline" }),
    ],
    animations: [
      bar.animate(
        { width: ["10px", "110px"] },
        { timeline: scroll, fill: "both" },
      ),
      card.animate(
        { opacity: [0, 1] },
        {
          timeline: view,
          fill: "both",
          rangeStart: "entry 25%",
          rangeEnd: "cover 50%",
        },
      ),
      bar.animate(
        { opacity: [0, 1] },
        { timeline: scroll, duration: 1000, delay: 1000, iterations: 2 },
      ),
    ],
  };
  Reflect.set(globalThis, "__timelines", probe);
}

function read(elements: Array<object>): unknown {
  const probe = Reflect.get(globalThis, "__timelines") as Probe;
  const show = (value: unknown): unknown => {
    if (value instanceof CSSUnitValue)
      return `${value.constructor.name} ${Math.round(value.value * 100) / 100}${value.unit}`;
    if (typeof value === "number") return Math.round(value * 100) / 100;
    return value;
  };
  const errors: Array<string> = [];
  const attempt = (body: () => void): void => {
    try {
      body();
      errors.push("none");
    } catch (error) {
      errors.push(`${(error as Error).name}: ${(error as Error).message}`);
    }
  };
  const [first] = probe.animations;
  attempt(() => {
    if (first != null) first.currentTime = 50;
  });
  attempt(() => new ScrollTimeline({ axis: "z" as ScrollAxis }));
  attempt(() => new ViewTimeline({ inset: "10%x" }));
  attempt(() => new CSSUnitValue(1, "bogus"));
  return {
    timelines: probe.timelines.map((timeline) => ({
      currentTime: show(timeline.currentTime),
      duration: show(timeline.duration),
      source:
        timeline instanceof ScrollTimeline
          ? elements.indexOf(timeline.source ?? {})
          : null,
      axis: timeline instanceof ScrollTimeline ? timeline.axis : null,
      offsets:
        timeline instanceof ViewTimeline
          ? [show(timeline.startOffset), show(timeline.endOffset)]
          : null,
    })),
    animations: probe.animations.map((animation) => ({
      currentTime: show(animation.currentTime),
      startTime: show(animation.startTime),
      playState: animation.playState,
      specified: animation.effect?.getTiming().duration,
      computed: Object.fromEntries(
        Object.entries(animation.effect?.getComputedTiming() ?? {}).map(
          ([key, value]) => [key, show(value)],
        ),
      ),
    })),
    styles: elements.map((element) => {
      const style = getComputedStyle(element as Element);
      return [style.width, style.opacity];
    }),
    typed: [
      String(CSS.percent(50)),
      String(CSS.px(1.5)),
      String(new CSSUnitValue(3, "number")),
      show(CSS.px(96).to("in")),
      CSS.percent(5) instanceof CSSNumericValue,
      CSS.px(3).equals(CSS.px(3)),
      JSON.stringify(CSS.px(1).type()),
      String(CSSNumericValue.parse("12.5deg")),
      CSS.supports("display", "grid"),
      CSS.supports("display: grid"),
      CSS.supports("(display: nonsense)"),
      CSS.escape("1a b"),
    ],
    errors,
  };
}

async function chromium(offset: number): Promise<unknown> {
  await oracle.open(FIXTURE);
  await page.evaluate(
    `(${setup.toString()})([...document.body.querySelectorAll("*")])`,
  );
  return page.evaluate(`(async () => {
    const elements = [...document.body.querySelectorAll("*")];
    elements[0].scrollTop = ${offset};
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return (${read.toString()})(elements);
  })()`);
}

async function headless(offset: number): Promise<unknown> {
  const component = await isolatedFixture(FIXTURE);
  const app = render(component, { viewport: oracle.viewport });
  app.settle();
  const elements = [...app.elements()];
  setup(elements);
  app.settle();
  const [scroller] = elements;
  if (scroller != null) scroller.scrollTop = offset;
  app.settle();
  const out = read(elements);
  await app.destroy();
  return out;
}

describe("timelines from script", () => {
  for (const offset of OFFSETS)
    it(
      `match Chromium at ${offset}px`,
      async () => {
        expect(await headless(offset)).toEqual(await chromium(offset));
      },
      ORACLE_TIMEOUT,
    );
});
