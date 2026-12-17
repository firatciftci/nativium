import { expect, it } from "vitest";
import { MutationObserver } from "#dom/mutation";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

it("reports a text update in a microtask, after the update", async () => {
  const app = launch(Counter);
  const button = app.byTag("button");
  const seen: Array<unknown> = [];
  const observer = new MutationObserver((records) => {
    for (const record of records)
      seen.push([record.type, record.oldValue, app.text(button)]);
  });
  observer.observe(app.byTag("main"), {
    subtree: true,
    characterData: true,
    characterDataOldValue: true,
  });
  app.tap(button);
  expect(seen).toEqual([]);
  await Promise.resolve();
  expect(seen).toEqual([["characterData", "Count: 0", "Count: 1"]]);
  observer.disconnect();
  await app.destroy();
});
