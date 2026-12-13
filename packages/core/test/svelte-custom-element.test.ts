import "#dom/html-element";
import { render } from "@nativium/svelte/headless";
import { flushSync } from "svelte";
import { describe, expect, it } from "vitest";
import type { AXNode } from "#a11y";
import { walk } from "#a11y";
import { installWindow } from "#dom/window";

installWindow();
const { default: GreetingUser } =
  await import("./fixtures/GreetingUser.svelte");
const { default: Counter } = await import("./fixtures/Counter.svelte");

function find(root: AXNode, role: string): AXNode | undefined {
  for (const node of walk(root)) if (node.role === role) return node;
  return undefined;
}

const settle = async (): Promise<void> => {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  flushSync();
};

describe("svelte custom element output", () => {
  it("defines the element, passes props, slots children, and injects its styles", async () => {
    const app = render(GreetingUser, { viewport: { width: 390, height: 844 } });
    await settle();
    const host = app.find((element) => element.localName === "sn-greeting");
    const root = host.shadowRoot;
    const line = root?.querySelector("p");
    expect(customElements.get("sn-greeting")).toBeTypeOf("function");
    expect(line?.textContent).toBe("Hello Ada 3 2");
    expect(line == null ? null : app.style(line, "padding-top")).toBe("7px");
    expect(
      root
        ?.querySelector<HTMLSlotElement>("slot[name=extra]")
        ?.assignedElements()
        .map((element) => element.localName),
    ).toEqual(["span"]);
    expect(app.rect(app.byTag("b")).height).toBeGreaterThan(0);
    app.tap(app.byTag("button"));
    await settle();
    expect(line?.textContent).toBe("Hello Ada 4 3");
    host.setAttribute("count", "9");
    await settle();
    expect(line?.textContent).toBe("Hello Ada 9 3");
    await app.destroy();
  });

  it("exposes ARIA defaults from ElementInternals to the accessibility tree", async () => {
    const app = render(Counter);
    class Switch extends HTMLElement {
      internals: ElementInternals;

      constructor() {
        super();
        this.internals = this.attachInternals();
        this.internals.role = "switch";
        this.internals.ariaLabel = "Wi-Fi";
        this.internals.ariaChecked = "true";
      }
    }
    customElements.define("x-switch", Switch);
    const element = document.createElement("x-switch");
    element.textContent = "on";
    document.body.append(element);
    await settle();
    const node = find(app.a11y(), "switch");
    expect([node?.name, node?.checked]).toEqual(["Wi-Fi", "true"]);
    element.setAttribute("role", "checkbox");
    element.setAttribute("aria-label", "Bluetooth");
    await settle();
    expect(find(app.a11y(), "checkbox")?.name).toBe("Bluetooth");
    element.remove();
    await app.destroy();
  });
});
