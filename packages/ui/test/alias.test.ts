import "./setup.ts";
import { render } from "@nativium/svelte/headless";
import { expect, it } from "vitest";
import Aliased from "./fixtures/Aliased.svelte";

it("resolves bits-ui and vaul-svelte to the native components on native and keeps the rest", async () => {
  const app = render(Aliased);
  const content = app.find(
    (element) => element.getAttribute("class") === "aliased",
  );
  expect(content.dataset.nativiumSurface).toBe("fill");
  expect(app.surfaces()[0]?.name).toBe("dialog");
  expect(
    app.find((element) => element.getAttribute("class") === "drawer").localName,
  ).toBe("button");
  expect(
    app.find((element) => element.getAttribute("class") === "select").dataset
      .selectTrigger,
  ).toBe("");
  await app.destroy();
});
