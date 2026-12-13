import { render } from "@nativium/svelte/headless";
import { expect, it } from "vitest";
import Disabled from "./fixtures/Disabled.svelte";

it("ignores clicks on a disabled control and accepts them once it is enabled again", async () => {
  const app = render(Disabled);
  const target = app.find(
    (element) => element.getAttribute("class") === "target",
  );
  const toggle = app.byText("toggle");

  app.tap(target);
  expect(app.text(target)).toBe("0");
  app.tap(toggle);
  app.tap(target);
  expect(app.text(target)).toBe("1");
  app.tap(toggle);
  app.tap(target);
  expect(app.text(target)).toBe("1");
  await app.destroy();
});
