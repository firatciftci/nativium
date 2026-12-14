import { render } from "@nativium/svelte/headless";
import { afterAll, expect, it } from "vitest";
import { isolatedFixture, ORACLE_TIMEOUT, startOracle } from "./harness.ts";

const FIXTURE = "AutoViewTransitionNames";

const oracle = await startOracle();
const { page } = oracle;

afterAll(async () => {
  await oracle.close();
});

type Probe = {
  listed: Array<Array<unknown>>;
  styles: Array<Array<string>>;
  computed: Array<string>;
  shapes: Array<string>;
};

async function probe(): Promise<Probe> {
  const root = document.documentElement;
  const items = [...document.querySelectorAll<HTMLElement>(".item")];
  const transition = document.startViewTransition(() => {
    document.querySelector("#row")!.classList.add("flipped");
  });
  await transition.ready;
  const animations = document.getAnimations();
  for (const animation of animations) animation.pause();
  const pattern = /-ua-auto-[\w-]+/u;
  const group = (name: string): CSSStyleDeclaration =>
    getComputedStyle(root, `::view-transition-group(${name})`);
  const left = (name: string): number =>
    Number(/, (-?[\d.]+), -?[\d.]+\)$/u.exec(group(name).transform)?.[1]);
  const names = [
    ...new Set(
      animations.map(
        (animation) =>
          pattern.exec((animation as CSSAnimation).animationName)?.[0] ?? "",
      ),
    ),
  ]
    .filter((name) => name !== "")
    .toSorted((a, b) => left(a) - left(b));
  const listed = animations
    .map((animation) => [
      (animation as CSSAnimation).animationName.replace(
        pattern,
        (name) => `auto${names.indexOf(name)}`,
      ),
      (animation.effect as KeyframeEffect).pseudoElement,
      (animation.effect as KeyframeEffect).getTiming().duration,
    ])
    .toSorted((a, b) => a.join(" ").localeCompare(b.join(" ")));
  const styles = names.map((name) => {
    const style = group(name);
    return ["transform", "width", "animation-duration"].map((property) =>
      style.getPropertyValue(property),
    );
  });
  const computed = items.map(
    (item) => getComputedStyle(item).viewTransitionName,
  );
  const shapes = names.map((name) =>
    name.replace(/^-ua-auto-[0-9A-F]{32}-\d+$/u, "valid"),
  );
  for (const animation of animations) animation.finish();
  await transition.finished;
  return { listed, styles, computed, shapes };
}

async function chromium(): Promise<Probe> {
  await oracle.open(FIXTURE);
  return page.evaluate<Probe>(`(${probe.toString()})()`);
}

async function headless(): Promise<Probe> {
  const component = await isolatedFixture(FIXTURE);
  const app = render(component, { viewport: oracle.viewport });
  app.settle();
  const state = { isDone: false };
  const result = probe();
  const done = (): void => {
    state.isDone = true;
  };
  void result.then(done).catch(done);
  for (let frame = 0; frame < 200; frame++) {
    if (state.isDone) break;
    app.advance(16);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const out = await result;
  await app.destroy();
  return out;
}

it(
  "auto and match-element view transition names pair elements as in Chromium",
  async () => {
    expect(await headless()).toEqual(await chromium());
  },
  ORACLE_TIMEOUT,
);
