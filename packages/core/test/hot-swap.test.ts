import { render } from "@nativium/svelte/headless";
import { expect, it } from "vitest";
import { internals } from "#headless-internals";
import Fresh from "./fixtures/hot/Fresh.svelte";
import Swap from "./fixtures/hot/Swap.svelte";

const viewport = { width: 390, height: 300, scale: 3 };

function snapshot(app: ReturnType<typeof render>): {
  pixels: Array<number>;
  tree: Array<string>;
} {
  const { core } = internals(app);
  const painted = core.paint(0, [0, 0, 390, 300], 3);
  const tree = core.render().map(({ text }) => text ?? "");
  return { pixels: [...(painted?.pixels ?? [])], tree };
}

it("draws a swapped component exactly like a fresh render", async () => {
  const fresh = render(Fresh, { viewport });
  const expected = snapshot(fresh);
  await fresh.destroy();

  const app = render(Swap, { viewport });
  const before = snapshot(app);
  app.tap(app.byText("Swap"));
  const actual = snapshot(app);
  await app.destroy();

  expect(before.pixels).not.toEqual(expected.pixels);
  expect(actual.tree).toEqual(expected.tree);
  let differing = 0;
  for (const [index, value] of expected.pixels.entries())
    if (actual.pixels[index] !== value) differing++;
  expect(differing).toBe(0);
}, 30_000);
