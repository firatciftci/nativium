import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { installScheduler } from "#web/scheduling";
import Counter from "./fixtures/Counter.svelte";

type Scenario = () => Promise<unknown>;

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
await page.setContent("<!doctype html><html><body></body></html>");
Reflect.set(globalThis, "scheduler", installScheduler(false));

afterAll(async () => {
  await browser.close();
});

async function compare(scenario: Scenario): Promise<void> {
  const expected = await page.evaluate(scenario);
  const app = render(Counter);
  try {
    expect(await scenario()).toEqual(expected);
  } finally {
    await app.destroy();
  }
}

it("keeps a task's priority for yield() across await and then", async () => {
  await compare(async () => {
    type Post = (
      callback: () => unknown,
      options?: { priority?: string },
    ) => Promise<unknown>;
    const scheduler = Reflect.get(globalThis, "scheduler") as {
      postTask: Post;
      yield: () => Promise<void>;
    };
    const log: Array<string> = [];
    await scheduler.postTask(
      async () => {
        void scheduler.postTask(() => log.push("visible"));
        await Promise.resolve();
        await scheduler.yield();
        log.push("after await");
        const then = Reflect.get(Promise.prototype, "then") as (
          this: Promise<void>,
          onFulfilled: () => Promise<void>,
        ) => Promise<void>;
        await Reflect.apply(then, Promise.resolve(), [
          async () => scheduler.yield(),
        ]);
        log.push("after then");
        void scheduler.postTask(() => log.push("visible again"));
        const microtask = Promise.withResolvers<void>();
        queueMicrotask(() => {
          microtask.resolve(scheduler.yield());
        });
        await microtask.promise;
        log.push("after microtask");
      },
      { priority: "background" },
    );
    await scheduler.postTask(() => null, { priority: "background" });
    return log;
  });
});
