import "./app.css";
import { launch } from "@nativium/core/headless";
import { expect, it } from "vitest";
import start from "./app.ts";

it("counts, and resets only when there is something to reset", async () => {
  const app = launch(start);
  const count = app.find(
    (element) =>
      element.getAttribute("class")?.split(" ").includes("count") ?? false,
  );
  const minus = app.byText("−");
  const plus = app.byText("+");
  const reset = app.byText("Reset");

  expect(app.text(count)).toBe("0");
  app.tap(reset);
  expect(app.text(count)).toBe("0");

  app.tap(plus);
  app.tap(plus);
  expect(app.text(count)).toBe("2");
  app.tap(reset);
  expect(app.text(count)).toBe("0");

  app.tap(minus);
  expect(app.text(count)).toBe("-1");
  await app.destroy();
});
