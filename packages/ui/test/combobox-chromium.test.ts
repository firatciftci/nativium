import { afterAll, expect, it } from "vitest";
import { webPage } from "./web.ts";

const { browser, page } = await webPage("combobox.ts");

afterAll(async () => {
  await browser.close();
});

await page.evaluate(() => {
  document.body.innerHTML = `<input id="country"><nv-combobox for="country"><option>Australia</option><option>Austria</option><option>Brazil</option></nv-combobox>`;
});

async function state(): Promise<Record<string, string | boolean>> {
  return page.evaluate(() => {
    const combobox = document.querySelector("nv-combobox");
    const input = document.querySelector("input");
    return {
      open: combobox?.open ?? false,
      value: combobox?.value ?? "",
      input: input?.value ?? "",
      focused: document.activeElement === input,
      expanded: input?.getAttribute("aria-expanded") ?? "",
    };
  });
}

it("opens on typing, picks with a click, and keeps the input focused", async () => {
  await page.locator("#country").click();
  await page.keyboard.type("au");
  expect(await state()).toMatchObject({ open: true, expanded: "true" });
  await page.locator("option", { hasText: "Austria" }).click();
  expect(await state()).toMatchObject({
    open: false,
    value: "Austria",
    input: "Austria",
    focused: true,
    expanded: "false",
  });
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  expect(await state()).toMatchObject({ open: false, value: "Australia" });
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Escape");
  expect(await state()).toMatchObject({ open: false, value: "Australia" });
});
