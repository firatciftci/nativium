import { render } from "@nativium/svelte/headless";
import { afterAll, expect, it } from "vitest";
import { isolatedFixture, ORACLE_TIMEOUT, startOracle } from "./harness.ts";

const FIXTURE = "ViewTransitions";

const oracle = await startOracle();
const { page } = oracle;

afterAll(async () => {
  await oracle.close();
});

type Probe = {
  log: Array<string>;
  listed: Array<Array<unknown>>;
  styles: Record<string, Array<string>>;
  during: Record<string, unknown>;
  after: Record<string, unknown>;
};

async function probe(at: number): Promise<Probe> {
  const PSEUDOS = [
    "::view-transition",
    "::view-transition-group(root)",
    "::view-transition-image-pair(root)",
    "::view-transition-old(root)",
    "::view-transition-new(root)",
    "::view-transition-group(card)",
    "::view-transition-image-pair(card)",
    "::view-transition-old(card)",
    "::view-transition-new(card)",
    "::view-transition-group(other)",
    "::view-transition-old(other)",
    "::view-transition-group(fresh)",
    "::view-transition-new(fresh)",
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
    "mix-blend-mode",
    "isolation",
    "writing-mode",
    "animation-name",
    "animation-duration",
    "animation-delay",
    "animation-timing-function",
    "animation-fill-mode",
  ];
  const root = document.documentElement;
  const byId = (id: string): HTMLElement => document.querySelector(`#${id}`)!;
  const log: Array<string> = [];
  const read = (): Record<string, Array<string>> => {
    const out: Record<string, Array<string>> = {};
    for (const pseudo of PSEUDOS) {
      const style = getComputedStyle(root, pseudo);
      out[pseudo] = PROPERTIES.map((name) => style.getPropertyValue(name));
    }
    return out;
  };
  const before = getComputedStyle(root, "::view-transition-group(card)").width;
  const transition = document.startViewTransition({
    update: () => {
      log.push(`update ${String(document.activeViewTransition != null)}`);
      byId("card").classList.add("moved");
      byId("other").classList.add("gone");
      byId("fresh").classList.add("shown");
    },
    types: ["slide"],
  });
  log.push(`started ${String(root.matches(":active-view-transition"))}`);
  void transition.updateCallbackDone.then(() => {
    log.push("updateCallbackDone");
  });
  void transition.ready.then(() => {
    log.push("ready");
  });
  void transition.finished.then(() => {
    log.push("finished");
  });
  await transition.ready;
  const animations = document.getAnimations();
  for (const animation of animations) {
    animation.pause();
    animation.currentTime = at;
  }
  const listed = animations
    .map((animation) => {
      const effect = animation.effect as KeyframeEffect;
      return [
        (animation as CSSAnimation).animationName,
        effect.pseudoElement,
        effect.target === root,
        effect.getTiming().duration,
        animation.playState,
      ];
    })
    .toSorted((a, b) =>
      `${String(a[1])} ${String(a[0])}`.localeCompare(
        `${String(b[1])} ${String(b[0])}`,
      ),
    );
  const styles = read();
  const during = {
    before,
    hit: document.elementFromPoint(60, 55)?.tagName,
    active: root.matches(":active-view-transition"),
    typed: root.matches(":active-view-transition-type(slide)"),
    untyped: root.matches(":active-view-transition-type(fade)"),
    plain: byId("plain").getBoundingClientRect().width,
    types: [...transition.types],
    same: document.activeViewTransition === transition,
  };
  for (const animation of animations) animation.finish();
  await transition.finished;
  const after = {
    group: getComputedStyle(root, "::view-transition-group(card)").width,
    active: root.matches(":active-view-transition"),
    current: document.activeViewTransition,
    animations: document.getAnimations().length,
    plain: byId("plain").getBoundingClientRect().width,
  };
  return { log, listed, styles, during, after };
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

for (const at of [0, 100, 200]) {
  it(
    `view transition at ${at} ms matches Chromium`,
    async () => {
      expect(await headless(at)).toEqual(await chromium(at));
    },
    ORACLE_TIMEOUT,
  );
}
