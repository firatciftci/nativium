import { render } from "@nativium/svelte/headless";
import { afterAll, expect, it } from "vitest";
import { isolatedFixture, ORACLE_TIMEOUT, startOracle } from "./harness.ts";

const FIXTURE = "ViewTransitionGroups";

const oracle = await startOracle();
const { page } = oracle;

afterAll(async () => {
  await oracle.close();
});

type Probe = {
  listed: Array<Array<unknown>>;
  styles: Record<string, Array<string>>;
};

async function probe(at: number): Promise<Probe> {
  const PSEUDOS = [
    "group(outer)",
    "group-children(outer)",
    "image-pair(outer)",
    "old(outer)",
    "new(outer)",
    "group(inner)",
    "new(inner)",
    "group(leaving)",
    "old(leaving)",
    "group(box)",
    "group-children(box)",
    "group(near)",
    "group(named)",
  ];
  const PROPERTIES = [
    "display",
    "position",
    "top",
    "left",
    "width",
    "height",
    "transform",
    "opacity",
    "overflow",
    "border-top-width",
    "border-left-width",
    "border-top-style",
    "border-top-color",
    "border-top-left-radius",
    "animation-name",
    "animation-duration",
    "animation-fill-mode",
  ];
  const root = document.documentElement;
  const transition = document.startViewTransition(() => {
    for (const id of ["outer", "inner", "leaving"])
      document.querySelector(`#${id}`)!.classList.add("moved");
  });
  await transition.ready;
  const animations = document.getAnimations();
  for (const animation of animations) {
    animation.pause();
    animation.currentTime = at;
  }
  const listed = animations
    .map((animation) => [
      (animation as CSSAnimation).animationName,
      (animation.effect as KeyframeEffect).pseudoElement,
    ])
    .toSorted((a, b) =>
      `${String(a[1])} ${String(a[0])}`.localeCompare(
        `${String(b[1])} ${String(b[0])}`,
      ),
    );
  const styles: Record<string, Array<string>> = {};
  for (const pseudo of PSEUDOS) {
    const style = getComputedStyle(root, `::view-transition-${pseudo}`);
    styles[pseudo] = PROPERTIES.map((property) =>
      style.getPropertyValue(property),
    );
  }
  for (const animation of animations) animation.finish();
  await transition.finished;
  return { listed, styles };
}

async function chromium(at: number): Promise<Probe> {
  await oracle.open(FIXTURE);
  return page.evaluate<Probe>(`(${probe.toString()})(${at})`);
}

async function headless(at: number): Promise<Probe> {
  const component = await isolatedFixture(FIXTURE);
  const app = render(component, { viewport: oracle.viewport });
  app.settle();
  const state = { isDone: false };
  const result = probe(at);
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

for (const at of [0, 120]) {
  it(
    `nested view transition groups at ${at} ms match Chromium`,
    async () => {
      expect(await headless(at)).toEqual(await chromium(at));
    },
    ORACLE_TIMEOUT,
  );
}
