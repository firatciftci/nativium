import { render } from "@nativium/svelte/headless";
import { describe, expect, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

describe("counter", () => {
  it("lays out with its scoped styles and updates on click", async () => {
    const app = render(Counter, { viewport: { width: 390, height: 844 } });
    const button = app.byTag("button");
    const heading = app.byTag("h1");

    expect(app.text(button)).toBe("Count: 0");
    expect(app.style(heading, "font-size")).toBe("32px");
    expect(app.style(button, "padding-left")).toBe("16px");
    expect(app.rect(heading)).toEqual({
      x: 8 + 24 + (390 - 16 - 48 - 7 * 32) / 2,
      y: 8 + 24,
      width: 7 * 32,
      height: 32,
    });

    const before = app.rect(button);
    app.tap(button);
    expect(app.text(button)).toBe("Count: 1");
    expect(app.rect(button)).toEqual(before);

    for (let i = 0; i < 9; i++) app.tap(button);
    expect(app.text(button)).toBe("Count: 10");
    expect(app.rect(button).width).toBe(before.width + 16);
    await app.destroy();
    expect(app.text()).toBe("");
  });
});
