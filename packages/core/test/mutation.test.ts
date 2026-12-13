import { render } from "@nativium/svelte/headless";
import { expect, it } from "vitest";
import { MutationObserver } from "#dom/mutation";
import Counter from "./fixtures/Counter.svelte";

it("reports Svelte's updates in a microtask, after the update", async () => {
  const app = render(Counter);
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
