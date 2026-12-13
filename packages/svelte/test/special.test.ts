import { expect, it } from "vitest";
import { render } from "@nativium/svelte/headless";
import Special from "./fixtures/Special.svelte";

function byClass(app: ReturnType<typeof render>, name: string): HTMLElement {
  return app.find((element) =>
    (element.getAttribute("class") ?? "").split(" ").includes(name),
  );
}

it("routes window, document, and body handlers, size bindings, and on: directives, sets the title from head, and runs transitions", async () => {
  const app = render(Special);
  expect(document.title).toBe("0 keys");
  app.press(byClass(app, "field"), "a");
  expect(app.text(byClass(app, "keys"))).toBe("document:a,body:a,window:a");
  app.settle();
  expect(document.title).toBe("3 keys");
  expect(Number(app.text(byClass(app, "width")))).toBeGreaterThan(0);
  await Promise.resolve();
  app.settle();
  expect(app.text(byClass(app, "height"))).toBe("37");
  app.tap(byClass(app, "grow"));
  await Promise.resolve();
  app.settle();
  expect(app.text(byClass(app, "height"))).toBe("50");
  expect(app.text(byClass(app, "probe"))).toBe("true");
  app.tap(byClass(app, "emit"));
  expect(app.text(byClass(app, "counts"))).toBe("7");
  expect(app.text(byClass(app, "emitted"))).toBe("1");
  const full = app.rect(byClass(app, "panel")).height;
  app.tap(byClass(app, "toggle"));
  app.advance(100);
  expect(app.text(byClass(app, "panel"))).toBe("open");
  expect(app.rect(byClass(app, "panel")).height).toBeGreaterThan(0);
  expect(app.rect(byClass(app, "panel")).height).toBeLessThan(full);
  app.advance(400);
  expect(app.text()).not.toContain("open");
  app.tap(byClass(app, "toggle"));
  app.advance(100);
  const shown = app.byText("shown");
  expect(Number(app.style(shown, "opacity"))).toBeGreaterThan(0);
  expect(Number(app.style(shown, "opacity"))).toBeLessThan(1);
  app.advance(400);
  expect(app.style(shown, "opacity")).toBe("1");
  expect(app.text(byClass(app, "panel"))).toBe("open");
  await app.destroy();
});
