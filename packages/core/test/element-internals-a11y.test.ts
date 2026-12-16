import { expect, it } from "vitest";
import type { AXNode } from "#a11y";
import { walk } from "#a11y";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

function find(root: AXNode, role: string): AXNode | undefined {
  for (const node of walk(root)) if (node.role === role) return node;
  return undefined;
}

async function settle(): Promise<void> {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

it("exposes ARIA defaults from ElementInternals to the accessibility tree", async () => {
  const app = launch(Counter);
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
