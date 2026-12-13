import "#dom/html-element";
import { render } from "@nativium/svelte/headless";
import { flushSync } from "svelte";
import { describe, expect, it } from "vitest";
import { installWindow } from "#dom/window";

installWindow();
const { default: Libraries } =
  await import("./fixtures/libraries/Libraries.svelte");

const settle = async (): Promise<void> => {
  for (let round = 0; round < 5; round++) {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  flushSync();
};

function byName(app: ReturnType<typeof render>, name: string): HTMLElement {
  return app.find((element) => element.localName === name);
}

function inside(host: HTMLElement, selector: string): HTMLElement {
  const found = host.shadowRoot?.querySelector<HTMLElement>(selector);
  if (found == null) throw new Error(`no ${selector} in ${host.localName}`);
  return found;
}

describe("web component libraries", () => {
  it("renders a Lit element with shadow styles, slots, parts, and events", async () => {
    const app = render(Libraries, { viewport: { width: 390, height: 844 } });
    await settle();
    const counter = byName(app, "lit-counter");
    const button = inside(counter, "button");
    expect(app.text(button).trim()).toBe("Count 0");
    expect(app.rect(button)).toMatchObject({ width: 120, height: 30 });
    expect(app.style(counter, "padding-top")).toBe("4px");
    expect(
      app.style(
        app.find((element) => element.className === "label"),
        "color",
      ),
    ).toBe("rgb(0, 128, 0)");
    app.tap(button);
    await settle();
    expect(app.text(button).trim()).toBe("Count 1");
    expect(counter.getAttribute("count")).toBe("1");
    expect(
      app.text(app.find((element) => element.className === "counted")),
    ).toBe("1");
    await app.destroy();
  });

  it("runs Web Awesome's button, input, and dialog", async () => {
    const app = render(Libraries, { viewport: { width: 390, height: 844 } });
    await settle();
    const open = byName(app, "wa-button");
    const base = inside(open, "button");
    expect(app.text(open).trim()).toBe("Open");
    expect(app.rect(base).height).toBeGreaterThan(20);
    expect(open.matches(":defined")).toBe(true);
    app.tap(base);
    await settle();
    expect(
      app.text(app.find((element) => element.className === "clicks")),
    ).toBe("1");

    const field = byName(app, "wa-input");
    const input = inside(field, "input");
    expect(app.text(inside(field, "label")).trim()).toBe("Name");
    app.type(input, "Ada");
    await settle();
    expect(Reflect.get(field, "value")).toBe("Ada");
    expect(app.text(app.find((element) => element.className === "typed"))).toBe(
      "Ada",
    );

    const dialog = byName(app, "wa-dialog");
    const native = inside(dialog, "dialog");
    expect(native.hasAttribute("open")).toBe(false);
    Reflect.set(dialog, "open", true);
    await settle();
    app.advance(1000);
    await settle();
    expect(native.hasAttribute("open")).toBe(true);
    expect(native.matches(":modal")).toBe(true);
    expect(
      app.rect(app.find((element) => element.className === "body")).height,
    ).toBeGreaterThan(0);
    expect(app.press(input, "Escape")).toBe(false);
    for (let frame = 0; frame < 3; frame++) {
      await settle();
      app.advance(500);
    }
    await settle();
    expect(native.hasAttribute("open")).toBe(false);
    expect(Reflect.get(dialog, "open")).toBe(false);
    await app.destroy();
  });
});
