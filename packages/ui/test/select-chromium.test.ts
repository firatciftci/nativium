import { afterAll, expect, it } from "vitest";
import { webPage } from "./web.ts";

const { browser, page } = await webPage("select.ts");

afterAll(async () => {
  await browser.close();
});

await page.evaluate(() => {
  document.body.innerHTML = `<form>
<button type="button" id="city">City</button>
<nv-select for="city" name="city">
  <option value="paris">Paris</option>
  <option value="rome" selected>Rome</option>
  <option value="oslo">Oslo</option>
</nv-select>
</form>`;
  const select = document.querySelector("nv-select");
  select?.addEventListener("change", () => {
    document.body.dataset.changed = select.value;
  });
});

async function state(): Promise<Record<string, string | boolean>> {
  return page.evaluate(() => {
    const select = document.querySelector("nv-select");
    const form = document.querySelector("form");
    return {
      open: select?.open ?? false,
      value: select?.value ?? "",
      active: document.activeElement?.textContent ?? "",
      form: String(form == null ? "" : new FormData(form).get("city")),
      changed: document.body.dataset.changed ?? "",
      selected:
        document.querySelector('[aria-selected="true"]')?.textContent ?? "",
    };
  });
}

it("opens on its selected option and picks another with the keyboard", async () => {
  await page.locator("#city").click();
  expect(await state()).toMatchObject({
    open: true,
    active: "Rome",
    selected: "Rome",
  });
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  expect(await state()).toMatchObject({
    open: false,
    value: "oslo",
    form: "oslo",
    changed: "oslo",
    active: "City",
    selected: "Oslo",
  });
});

it("stays closed when its button is clicked while it's disabled", async () => {
  for (const isDisabled of [true, false]) {
    await page.evaluate((value) => {
      const select = document.querySelector("nv-select");
      if (select != null) select.disabled = value;
    }, isDisabled);
    await page.locator("#city").click();
    expect(await state()).toMatchObject({ open: !isDisabled });
  }
  await page.keyboard.press("Escape");
});

it("is missing a value until someone chooses one, when it's required", async () => {
  const states = await page.evaluate(() => {
    document.body.innerHTML = `<form><nv-select name="size" required>
  <option value="small">Small</option>
</nv-select></form>`;
    const select = document.querySelector("nv-select");
    const form = document.querySelector("form");
    const read = (): Array<boolean | undefined> => [
      select?.validity.valueMissing,
      form?.checkValidity(),
    ];
    const seen = [read()];
    if (select != null) select.required = false;
    seen.push(read());
    if (select != null) select.required = true;
    select?.querySelector("option")?.click();
    seen.push(read());
    return seen;
  });
  expect(states).toEqual([
    [true, false],
    [false, true],
    [false, true],
  ]);
});
