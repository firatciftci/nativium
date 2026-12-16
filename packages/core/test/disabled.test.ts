import { expect, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Disabled from "./fixtures/Disabled.ts";

it("ignores clicks on a disabled control and accepts them once it is enabled again", async () => {
  const app = launch(Disabled);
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
