import { expect, it } from "vitest";
import { installScheduler } from "#web/scheduling";

const delays: Array<unknown> = [];
const real = setTimeout;
Reflect.set(
  globalThis,
  "setTimeout",
  (handler: () => void, delay?: unknown): unknown => {
    delays.push(delay);
    return real(handler, 0);
  },
);
installScheduler(true);

async function chain(
  start: (shouldContinue: () => boolean) => void,
): Promise<Array<unknown>> {
  delays.length = 0;
  await new Promise<void>((resolve) => {
    let count = 0;
    start(() => {
      count += 1;
      if (count < 8) return true;
      resolve();
      return false;
    });
  });
  return [...delays];
}

it("clamps nested zero-delay timeouts to 4 ms from nesting level 6, as HTML and Chromium do", async () => {
  expect(
    await chain((shouldContinue) => {
      const next = (): void => {
        if (shouldContinue()) setTimeout(next, 0);
      };
      setTimeout(next, 0);
    }),
  ).toEqual([0, 0, 0, 0, 0, 0, 4, 4]);
  expect(
    await chain((shouldContinue) => {
      const next = (): void => {
        if (shouldContinue()) setTimeout(next, 10);
      };
      setTimeout(next, undefined);
    }),
  ).toEqual([undefined, 10, 10, 10, 10, 10, 10, 10]);
});

it("clamps an interval from its seventh run and clears it through either clear function", async () => {
  expect(
    await chain((shouldContinue) => {
      const id = setInterval(() => {
        if (!shouldContinue()) clearTimeout(id);
      }, 1);
    }),
  ).toEqual([1, 1, 1, 1, 1, 1, 4, 4]);
  delays.length = 0;
  let runs = 0;
  const id = setInterval(() => {
    runs += 1;
  }, 0);
  clearInterval(id);
  await new Promise((resolve) => real(resolve, 20));
  expect(runs).toBe(0);
});
