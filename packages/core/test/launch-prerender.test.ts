import { expect, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const ORIGIN = "http://localhost:5173";

it("leaves a launch to the page on the screen until a prerendered page is shown", async () => {
  const app = launch(Counter, { url: `${ORIGIN}/`, prerendering: true });
  try {
    const seen: Array<string | null> = [];
    const queue = Reflect.get(globalThis, "launchQueue") as {
      setConsumer: (
        consumer: (params: { targetURL: string | null }) => void,
      ) => void;
    };
    queue.setConsumer(({ targetURL }) => {
      seen.push(targetURL);
    });
    app.launches.pending.push(app.launches.record(`${ORIGIN}/taken`));
    app.launches.focus(app.launches.record(`${ORIGIN}/focused`));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(app.launches.pending).toHaveLength(1);
    expect(seen).toEqual([]);
    app.activate();
    await expect.poll(() => seen).toEqual([`${ORIGIN}/taken`]);
    app.launches.focus(app.launches.record(`${ORIGIN}/later`));
    await expect
      .poll(() => seen)
      .toEqual([`${ORIGIN}/taken`, `${ORIGIN}/later`]);
  } finally {
    await app.destroy();
  }
});
