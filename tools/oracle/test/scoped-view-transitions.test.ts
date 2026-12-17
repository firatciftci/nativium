import { afterAll, describe, expect, it } from "vitest";
import { ORACLE_TIMEOUT, renderFixture, startOracle } from "./harness.ts";

const FIXTURE = "ScopedViewTransitions";

type Probe = {
  listed: Array<Array<unknown>>;
  styles: Record<string, Array<string>>;
  scope: Array<unknown>;
};

async function probe(at: number): Promise<Probe> {
  const PSEUDOS = [
    ["first", ""],
    ["first", "group(root)"],
    ["first", "group-children(root)"],
    ["first", "image-pair(root)"],
    ["first", "old(root)"],
    ["first", "new(root)"],
    ["first", "group(a)"],
    ["first", "new(a)"],
    ["first", "group(d)"],
    ["first", "group(b)"],
    ["second", ""],
    ["second", "group(root)"],
    ["second", "group-children(root)"],
    ["second", "group(c)"],
    ["second", "group(a)"],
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
    "border-top-width",
    "border-top-left-radius",
    "animation-name",
    "animation-duration",
  ];
  type Scope = HTMLElement & {
    startViewTransition: Document["startViewTransition"];
    activeViewTransition: ViewTransition | null;
  };
  const first = document.querySelector<Scope>("#first")!;
  const second = document.querySelector<Scope>("#second")!;
  const spot = document.querySelector("#d")!.getBoundingClientRect();
  const hit = (): string | undefined =>
    document.elementFromPoint(spot.x + 2, spot.y + 2)?.id;
  const one = first.startViewTransition(() => {
    document.querySelector("#a")!.classList.add("moved");
  });
  const two = second.startViewTransition({
    update: () => {
      document.querySelector("#c")!.classList.add("moved");
    },
    types: ["slide"],
  });
  await Promise.all([one.ready, two.ready]);
  const animations = document.getAnimations();
  for (const animation of animations) {
    animation.pause();
    animation.currentTime = at;
  }
  const listed = animations
    .map((animation) => [
      (animation.effect as KeyframeEffect).target!.id,
      (animation as CSSAnimation).animationName,
      (animation.effect as KeyframeEffect).pseudoElement,
    ])
    .toSorted((a, b) => a.join(" ").localeCompare(b.join(" ")));
  const styles: Record<string, Array<string>> = {};
  for (const [id, pseudo] of PSEUDOS) {
    const host = id === "first" ? first : second;
    const name = pseudo === "" ? "" : `-${pseudo}`;
    const style = getComputedStyle(host, `::view-transition${name}`);
    styles[`${id} ${pseudo}`] = PROPERTIES.map((property) =>
      style.getPropertyValue(property),
    );
  }
  const computed = getComputedStyle(first);
  const scope = [
    computed.getPropertyValue("view-transition-name"),
    computed.getPropertyValue("view-transition-group"),
    computed.getPropertyValue("view-transition-scope"),
    computed.getPropertyValue("position"),
    first.matches(":active-view-transition"),
    second.matches(":active-view-transition-type(slide)"),
    first.matches(":active-view-transition-type(slide)"),
    document.documentElement.matches(":active-view-transition"),
    document.activeViewTransition == null,
    first.activeViewTransition === one,
    second.activeViewTransition === two,
    getComputedStyle(document.querySelector("#a")!).visibility,
    hit(),
  ];
  for (const animation of animations) animation.finish();
  await Promise.all([one.finished, two.finished]);
  scope.push(
    first.activeViewTransition == null,
    first.matches(":active-view-transition"),
    getComputedStyle(first).getPropertyValue("view-transition-name"),
    hit(),
  );
  return { listed, styles, scope };
}

type Oracle = Awaited<ReturnType<typeof startOracle>>;

const ROOT_GROUPS_DIFFERENT = ["(root)"];

function withoutRootGroups(result: Probe): Probe {
  const styles = Object.entries(result.styles).filter(([key]) =>
    ROOT_GROUPS_DIFFERENT.every((suffix) => !key.endsWith(suffix)),
  );
  return { ...result, styles: Object.fromEntries(styles) };
}

async function chromium(oracle: Oracle, at: number): Promise<Probe> {
  await oracle.open(FIXTURE);
  return oracle.page.evaluate<Probe>(`(${probe.toString()})(${at})`);
}

async function headless(oracle: Oracle, at: number): Promise<Probe> {
  const app = await renderFixture(FIXTURE, { viewport: oracle.viewport });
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

describe.each([1, 2.625])("at %sx", (scale) => {
  const started = startOracle({ scale });

  afterAll(async () => {
    const oracle = await started;
    await oracle.close();
  });

  for (const at of [0, 120]) {
    it(
      `scoped view transitions at ${at} ms match Chromium`,
      async () => {
        const oracle = await started;
        const compared =
          scale === 1 ? (result: Probe) => result : withoutRootGroups;
        expect(compared(await headless(oracle, at))).toEqual(
          compared(await chromium(oracle, at)),
        );
      },
      ORACLE_TIMEOUT,
    );
  }
});
