import { afterAll, beforeEach, expect, it } from "vitest";
import { webPage } from "./web.ts";

const { browser, page } = await webPage("menu.ts");

beforeEach(async () => {
  await page.evaluate(() => {
    document.body.innerHTML = `
<button id="options">Options</button>
<nv-menu for="options">
  <nv-menuitem id="profile">Profile</nv-menuitem>
  <nv-menuitem id="billing" disabled>Billing</nv-menuitem>
  <nv-menuitemcheckbox id="bold" keepopen>Bold</nv-menuitemcheckbox>
  <fieldset>
    <nv-menuitemradio id="small" checked>Small</nv-menuitemradio>
    <nv-menuitemradio id="large">Large</nv-menuitemradio>
  </fieldset>
  <nv-submenu>
    <nv-menuitem id="share">Share</nv-menuitem>
    <nv-menu><nv-menuitem id="mail">Mail</nv-menuitem></nv-menu>
  </nv-submenu>
</nv-menu>`;
  });
});

afterAll(async () => {
  await browser.close();
});

async function state(): Promise<Record<string, string | boolean>> {
  return page.evaluate(() => {
    const [menu, submenu] = document.querySelectorAll("nv-menu");
    return {
      open: menu?.open ?? false,
      submenu: submenu?.open ?? false,
      active: document.activeElement?.id ?? "",
      bold: document.querySelector("#bold")?.getAttribute("aria-checked") ?? "",
      large: document.querySelector("#large")?.hasAttribute("checked") ?? false,
      small: document.querySelector("#small")?.hasAttribute("checked") ?? false,
      expanded:
        document.querySelector("#options")?.getAttribute("aria-expanded") ?? "",
    };
  });
}

it("opens from its button, moves with the arrow keys, and skips disabled items", async () => {
  await page.locator("#options").click();
  expect(await state()).toMatchObject({
    open: true,
    active: "profile",
    expanded: "true",
  });
  await page.keyboard.press("ArrowDown");
  expect(await state()).toMatchObject({ active: "bold" });
  await page.keyboard.press("Enter");
  expect(await state()).toMatchObject({ open: true, bold: "true" });
  await page.keyboard.press("End");
  expect(await state()).toMatchObject({ active: "share" });
  await page.keyboard.press("ArrowRight");
  expect(await state()).toMatchObject({ submenu: true, active: "mail" });
  await page.keyboard.press("ArrowLeft");
  expect(await state()).toMatchObject({ submenu: false, active: "share" });
});

it("checks a radio item, closes, and returns focus to its button", async () => {
  await page.locator("#options").click();
  await page.locator("#large").click();
  expect(await state()).toMatchObject({
    open: false,
    large: true,
    small: false,
    active: "options",
    expanded: "false",
  });
});

it("keeps the menu open and the item as it was when the click is canceled, wherever that happens", async () => {
  for (const target of ["#large", "body", "html"]) {
    await page.evaluate((selector) => {
      document.querySelector("nv-menu")?.show();
      document.querySelector(selector)?.addEventListener(
        "click",
        (event) => {
          event.preventDefault();
        },
        { once: true },
      );
    }, target);
    await page.locator("#large").click();
    expect(await state()).toMatchObject({ open: true, large: false });
  }
  await page.locator("#large").click();
  expect(await state()).toMatchObject({ open: false, large: true });
});

it("doesn't call a disabled item's click handler", async () => {
  const count = await page.evaluate(() => {
    let clicks = 0;
    const item = document.querySelector<HTMLElement>("#billing");
    item?.addEventListener("click", () => {
      clicks += 1;
    });
    item?.click();
    return clicks;
  });
  expect(count).toBe(0);
});

it("starts an item as its checked attribute says, and a form reset leaves it alone", async () => {
  const checked = await page.evaluate(() => {
    document.body.innerHTML = `<form><nv-menu>
  <nv-menuitemcheckbox id="bold" checked keepopen>Bold</nv-menuitemcheckbox>
</nv-menu></form>`;
    const item = document.querySelector("nv-menuitemcheckbox");
    const seen = [item?.checked];
    item?.addEventListener("change", () => {
      seen.push(item.checked);
    });
    item?.click();
    document.querySelector("form")?.reset();
    seen.push(item?.checked);
    item?.click();
    return seen;
  });
  expect(checked).toEqual([true, false, false, true]);
});
