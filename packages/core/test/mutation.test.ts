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

it("finds an observed ancestor through a form whose named controls shadow parentNode", async () => {
  const app = launch(Counter);
  const box = document.createElement("div");
  const seen: Array<string> = [];
  const observer = new MutationObserver((records) => {
    for (const record of records)
      seen.push(`${record.type} ${(record.target as Element).localName}`);
  });
  observer.observe(box, { subtree: true, childList: true });
  box.innerHTML =
    '<form><input name="parentNode"><input name="parentElement"></form>';
  box.querySelector("form")?.append(document.createElement("span"));
  await Promise.resolve();
  expect(seen).toEqual(["childList div", "childList form"]);
  observer.disconnect();
  await app.destroy();
});
