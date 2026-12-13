import { launch } from "@nativium/core/headless";
import { afterAll, expect, it } from "vitest";
import { webPage } from "./web.ts";
import "@nativium/ui/combobox";

async function scenario(
  isNearBottom: boolean,
): Promise<{
  input: number;
  surface: number;
  bottom: number;
  option: number;
  scroll: number;
}> {
  document.body.innerHTML = `<div style="height: 1500px"></div><input id="country" style="display: block; height: 40px"><nv-combobox for="country" style="max-height: 200px"><option>Australia</option><option>Austria</option></nv-combobox><div style="height: 1500px"></div>`;
  const input = document.querySelector("input");
  const combobox = document.querySelector("nv-combobox");
  scrollTo(0, isNearBottom ? 1550 - innerHeight : 1300);
  input?.focus();
  if (input != null) input.value = "au";
  input?.dispatchEvent(new Event("input", { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  const field = input?.getBoundingClientRect() ?? new DOMRect();
  const surface =
    combobox?.shadowRoot?.querySelector("[popover]")?.getBoundingClientRect() ??
    new DOMRect();
  const option =
    combobox?.querySelector("option")?.getBoundingClientRect() ?? new DOMRect();
  return {
    input: Math.round(field.bottom),
    surface: Math.round(surface.top),
    bottom: Math.round(surface.bottom),
    option: Math.round(option.top),
    scroll: Math.round(scrollY),
  };
}

const { browser, page } = await webPage("combobox.ts");
const app = launch(() => null);

afterAll(async () => {
  await browser.close();
  await app.destroy();
});

it.each([false, true])(
  "places the listbox by its input as in Chromium (near the bottom: %s)",
  async (isNearBottom) => {
    const chromium = await page.evaluate(scenario, isNearBottom);
    app.settle();
    const native = await scenario(isNearBottom);
    expect(native).toEqual(chromium);
    expect(native.surface >= native.input).toBe(!isNearBottom);
  },
);
